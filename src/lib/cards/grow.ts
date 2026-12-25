/**
 * A card that grows while it is being written.
 *
 * The card model writes one JSON object, and nothing used to reach the screen
 * until the last brace of it had arrived. Each of its fields is a piece of the
 * card, so a piece can be drawn as soon as its field is finished. Here is how a
 * finished field is told from one still being written, how one drawing of a
 * card becomes the patch that turns the one before into it, and how a map found
 * along the way is put on every drawing after it.
 */

import type { CardPatch } from './patch'
import { blockOf, CARD_SIZES, orderBySlot, type Block, type CardSize, type CardV2 } from './schema'

/** The card as far as it has been written, with the places to be pinned on it once they are. */
export interface CardDraft {
  card: CardV2
  places: string[] | null
}

/**
 * Reads a JSON object as it arrives. Give it everything received so far, each
 * time there is more: it answers with the top-level fields that are finished,
 * when there is a newly finished one, and null otherwise. A field is finished
 * once the comma or brace after it is in, so a number or a sentence is never
 * read half way through.
 */
export function fieldsAsTheyFinish(): (text: string) => Record<string, unknown> | null {
  let scanned = 0
  let start = -1
  let depth = 0
  let quoted = false
  let closed = false

  return (text) => {
    let end = -1
    for (; scanned < text.length && !closed; scanned += 1) {
      const char = text[scanned]
      if (start < 0) {
        if (char === '{') {
          start = scanned
          depth = 1
        }
      } else if (quoted) {
        if (char === '\\') scanned += 1
        else if (char === '"') quoted = false
      } else if (char === '"') quoted = true
      else if (char === '{' || char === '[') depth += 1
      else if (char === '}' || char === ']') {
        depth -= 1
        if (depth === 0) {
          end = scanned
          closed = true
        }
      } else if (char === ',' && depth === 1) end = scanned
    }
    if (end < 0) return null
    try {
      return JSON.parse(`${text.slice(start, end)}}`) as Record<string, unknown>
    } catch {
      return null
    }
  }
}

/**
 * The blocks a patch has to move. A new block goes on after those already up,
 * so one that belongs before another of its row (steps before a timeline, say)
 * takes everything from there down off and puts it back in order.
 */
function outOfPlace(shown: CardV2, next: CardV2): Set<string> {
  const upcoming = new Map(next.blocks.map((block) => [block.id, block]))
  const already = new Set(shown.blocks.map((block) => block.id))
  const stayed: Block[] = shown.blocks.flatMap((block) => upcoming.get(block.id) ?? [])
  const patched = orderBySlot([...stayed, ...next.blocks.filter((block) => !already.has(block.id))])
  const wanted = orderBySlot(next.blocks)
  const from = wanted.findIndex((block, index) => block.id !== patched[index]?.id)
  return new Set(from < 0 ? [] : wanted.slice(from).map((block) => block.id))
}

/** What turns the card on screen into the next drawing of it, or null when they are the same. */
export function patchBetween(shown: CardV2, next: CardV2): CardPatch | null {
  const before = new Map(shown.blocks.map((block) => [block.id, JSON.stringify(block)]))
  const moved = outOfPlace(shown, next)
  const blocks = next.blocks.filter((block) => moved.has(block.id) || before.get(block.id) !== JSON.stringify(block))
  const kept = new Set(next.blocks.map((block) => block.id))
  const drop = shown.blocks.filter((block) => !kept.has(block.id) || moved.has(block.id)).map((block) => block.id)
  const size = next.size === shown.size ? undefined : next.size
  if (!blocks.length && !drop.length && !size && next.partial === shown.partial) return null
  return { blocks, drop, ...(size ? { size } : {}), partial: next.partial }
}

/**
 * A card's successive drawings as what the agent loop sends: the first as the
 * card, and each change after it as a patch. The last patch always says the
 * card is finished, so nothing on screen is left waiting for more.
 */
export function growing(cards: AsyncIterable<CardV2>): { card: Promise<CardV2 | null>; patches: AsyncIterable<CardPatch> } {
  const drawings = cards[Symbol.asyncIterator]()
  const card = drawings.next().then((step) => (step.done ? null : step.value))

  async function* patches(): AsyncGenerator<CardPatch> {
    let shown = await card
    if (!shown) return
    try {
      for (;;) {
        const step = await drawings.next()
        if (step.done) break
        const patch = patchBetween(shown, step.value)
        shown = step.value
        if (patch) yield patch
      }
    } finally {
      await drawings.return?.()
    }
    if (shown.partial) yield { blocks: [], drop: [], partial: false }
  }

  return { card, patches: patches() }
}

const larger = (one: CardSize, other: CardSize): CardSize => (CARD_SIZES.indexOf(one) >= CARD_SIZES.indexOf(other) ? one : other)

/**
 * Each drawing with the map it will carry, from the moment there is one. The
 * lookup starts once the places have been written and holds no drawing back:
 * the words go up while the map is found, and it follows as one more growth.
 */
export async function* withMapWhenFound(
  drafts: AsyncIterable<CardDraft>,
  find: (card: CardV2, places: string[]) => Promise<CardV2>,
): AsyncGenerator<CardV2> {
  const source = drafts[Symbol.asyncIterator]()
  let upcoming: Promise<IteratorResult<CardDraft>> | null = source.next()
  let looking: Promise<CardV2> | null = null
  let latest: CardDraft | null = null
  /** The drawing a map was found for, which holds that map. */
  let found: CardV2 | null = null
  let asked: string | null = null

  while (upcoming || looking) {
    const event: { step: IteratorResult<CardDraft> } | { looked: CardV2 } = await Promise.race([
      ...(upcoming ? [upcoming.then((step) => ({ step }))] : []),
      ...(looking ? [looking.then((looked) => ({ looked }))] : []),
    ])
    if ('looked' in event) {
      looking = null
      if (blockOf(event.looked, 'map')) found = event.looked
    } else if (event.step.done) {
      upcoming = null
    } else {
      const draft: CardDraft = event.step.value
      latest = draft
      upcoming = source.next()
      const places = draft.places && JSON.stringify(draft.places)
      if (draft.places && !found && places !== asked) {
        asked = places
        looking = find(draft.card, draft.places).catch(() => draft.card)
      }
    }
    if (!latest) continue

    const { card } = latest
    const map = found ? blockOf(found, 'map') : undefined
    yield {
      ...card,
      ...(found && map && !blockOf(card, 'map') ? { blocks: [...card.blocks, map], size: larger(card.size, found.size) } : {}),
      // Still growing while the map is being looked for.
      partial: card.partial || looking !== null,
    }
  }
}
