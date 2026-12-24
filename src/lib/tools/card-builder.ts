/**
 * Turns a research brief into a card for the screen.
 *
 * It runs beside the spoken answer, never in front of it. The brief goes back
 * to the speaking model at once and this starts at the same moment, and the
 * card goes up as soon as its first sentence is written, growing as the rest
 * arrives. It is one small model
 * call to decide what the answer *is* — a person, a number, a headline — and
 * pull out the few facts worth reading at a glance, then, for a person or a
 * place, one Wikipedia lookup for a picture.
 *
 * Every failure here is silent. A card is an extra: a GIDEON that cannot draw
 * one still answers, and the searching pane simply dissolves.
 */

import { hostOf, parseCard, type Card, type CardContext, type CardImage } from '../cards'
import { composeCard, type ComposedCard } from '../cards/compose'
import { fieldsAsTheyFinish, type CardDraft } from '../cards/grow'
import { cleanText } from '../cards/ground'
import { fromLegacy } from '../cards/legacy'
import { readStream } from '../openrouter-stream'
import { defaultDeps, type EnvReader, type ResearchResult } from './research'

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions'
const WIKIPEDIA_API = 'https://en.wikipedia.org/w/api.php'
/** Wikimedia asks every API client to say who it is. */
const USER_AGENT = 'GIDEON/1.0 (voice companion; research cards)'

/**
 * The same model as the conversation, because it is already fast and warm and
 * reliably returns JSON when asked. Nothing here needs reasoning: the brief has
 * done the finding out, and this only decides how to lay it out.
 */
export const CARD_MODEL = 'openai/gpt-4.1-mini'

/**
 * Past this the answer it illustrates has usually finished being spoken. A
 * composed card can carry a table, which is more to write than a few facts.
 */
const EXTRACT_TIMEOUT_MS = 15_000
/** A card asked for in full writes more, and needs longer to. */
const EXTRACT_TIMEOUT_DEEP_MS = 22_000
const IMAGE_TIMEOUT_MS = 3_000
/** Wide enough for the card's portrait at twice the pixel density. */
const IMAGE_WIDTH = 800
const CACHE_LIMIT = 32

export interface CardDeps {
  fetch: typeof fetch
  openrouterHeaders: Record<string, string> | null
  model: string
}

export function cardDeps(env: EnvReader): CardDeps {
  const research = defaultDeps(env)
  return {
    fetch: research.fetch,
    openrouterHeaders: research.openrouterHeaders,
    model: env('OPENROUTER_CARD_MODEL') ?? CARD_MODEL,
  }
}

/**
 * What the card model is asked for. It names the kind of answer first, because
 * that decides the layout, then hands over the pieces that kind wants. The
 * first prompt asked only for a title, a sentence and a few facts, and every
 * answer came out as the same small card whatever it was about.
 */
/**
 * The card is drawn in the order these keys are asked for. `subject` sits beside
 * the title so that a portrait can be looked up while the rest is written.
 * Moving `places` above the summary drew a landmark as a map of places rather
 * than as its profile, so it stays where it was.
 */
function cardPrompt(deep: boolean): string {
  return `You lay out one information card for a screen, from a research brief that a voice assistant is about to read aloud. The card sits beside the spoken answer and shows what is better seen than heard: the names, numbers, comparisons and sequences a listener cannot hold in their head.${deep ? ' The user asked to go deep, so the spoken answer stays short and the card is where the rest of it lives: fill it.' : ''}

Use only what the brief states. Never add a fact, name, number or date that is not in it, and copy numbers exactly as the brief writes them.

Reply with one JSON object and nothing else:
{"show": boolean, "layout": "profile" | "roster" | "compare" | "timeline" | "howto" | "places" | "figure" | "news" | "answer", "title": string, "subject": string | null, "subtitle": string, "summary": string, "figure": {"value": string, "label": string} | null, "kicker": string, "stats": [{"value": string, "label": string}], "facts": [{"label": string, "value": string}], "table": {"caption": string, "columns": [string], "rows": [[string]]} | null, "events": [{"date": string, "label": string, "detail": string}], "steps": [string], "places": [string], "groups": [{"layout": "row" | "column", "members": ["chart" | "table" | "timeline" | "steps" | "facts"]}], "followups": [string]}

show is false when the brief says the answer could not be found, when the answer is a bare yes or no, or when there are not at least two real facts to show.

layout says what the answer is, and decides how the card is drawn:
- profile: one person, organisation, creature, work or thing.
- roster: several people, companies, products or items, each with the same kinds of detail (who they are, what they made, what they are worth). The table is the heart of it.
- compare: two to four things set against each other on the same attributes.
- timeline: a history or a sequence of dated events.
- howto: steps to follow in order.
- places: several places, such as destinations, cities or landmarks.
- figure: the answer is one number, such as a price, a score or a count.
- news: a recent event.
- answer: anything else.

title: the name of the thing for a profile, the headline for news, otherwise a short noun phrase for what was asked, such as "Y Combinator's top founders". At most six words.
subtitle: at most eight words. Empty when there is nothing to add.
summary: ${deep ? 'two to four sentences covering what it is, how it works or what led to it, and why it matters' : 'one sentence of at most twenty-five words that answers the question'}.
figure: only for layout figure: the number with its unit exactly as the brief writes it, and a label of at most five words. Otherwise null.
kicker: only for news, the date of the event as the brief gives it. Otherwise empty.
stats: up to four headline numbers the brief states, such as totals, rates or counts, each a short value ("5,000+", "$600 billion", "1%") with a label of at most four words. Empty when the brief has none. Never repeat the figure.
facts: ${deep ? 'five to eight' : 'two to five'} short facts that are not already in stats, the table or the summary. label is one to three words in Title Case; value at most ten words.
table: for roster and compare, and for any answer that lists three or more items sharing details; otherwise null. columns are two to six short headers, the first naming each row (such as "Founder"); rows hold one string per column, at most fifteen rows, in the brief's order or ranked by its main number. Put each number in its own column, written the same way in every row ("$17.5 billion", "$3.2 billion"), so the column can be charted; keep years in their own column too. Leave a cell empty when the brief does not say it, rather than guessing. For compare, each row is one of the things compared.
events: for timeline, and for a profile or news story whose brief gives three or more dated moments: oldest first, date as the brief writes it, label at most eight words, detail at most twenty words or empty. Otherwise empty.
steps: for howto only, each step one short sentence, in order. Otherwise empty.
places: real place names the answer is about that belong on a map, such as "Kyoto" or "Eiffel Tower", with the city or country when the name alone is ambiguous ("Paris, Texas"). Empty unless the answer is about where things are.
groups: usually empty. Only when two or three of the card's own pieces answer one thing together and read better as one panel, such as the chart beside the table it comes from. Each group has a layout, row to set its pieces side by side or column to stack them, and members, the names of pieces from this list: chart (drawn from the table's number column, so only when the table has one), table, timeline, steps, facts. Name only pieces you also supply, use a piece in at most one group, and give at most two groups.
followups: up to three short questions the user might ask next about this, each under ten words, in their voice ("Which YC company is worth the most?").
subject: only for a profile, the exact title of its English Wikipedia article, such as "Albert Einstein". Otherwise null.

Plain text in every field. No markdown, no URLs, no sources.`
}

/** The brief without its closing list of sources, which a card does not need. */
export function briefBody(brief: string): string {
  const at = brief.search(/(^|\n)\s*Sources?:/i)
  return (at >= 0 ? brief.slice(0, at) : brief).trim()
}

function parseJson(text: string): unknown {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    return JSON.parse(text.slice(start, end + 1))
  } catch {
    return null
  }
}

async function extract(
  question: string,
  body: string,
  deps: CardDeps,
  signal: AbortSignal,
  deep: boolean,
  onText: (text: string) => void,
): Promise<unknown> {
  if (!deps.openrouterHeaders) return null
  const response = await deps.fetch(OPENROUTER_URL, {
    method: 'POST',
    headers: deps.openrouterHeaders,
    body: JSON.stringify({
      model: deps.model,
      messages: [
        { role: 'system', content: cardPrompt(deep) },
        { role: 'user', content: `Question: ${question}\n\nBrief:\n${body}` },
      ],
      response_format: { type: 'json_object' },
      // The card is drawn from the reply as it arrives.
      stream: true,
      // Throughput, not latency: the whole card matters more than its first
      // token. Sorting by latency measured 3.6 seconds for one card and past 9
      // for the next.
      provider: { sort: 'throughput', allow_fallbacks: true },
      temperature: 0,
      // A bound on a JSON object, not on anything spoken: a card that runs
      // past this is malformed and is dropped either way. Wider for a card
      // asked for in full, which is asked to write more into it. A fifteen-row
      // table of six columns is most of the room either way.
      max_tokens: deep ? 2_400 : 1_800,
    }),
    signal,
  })
  if (!response.ok) {
    void response.body?.cancel()
    return null
  }
  if (response.headers.get('content-type')?.includes('text/event-stream')) {
    return parseJson((await readStream(response, onText)).content)
  }
  // A provider that answers whole all the same still gets its card, drawn whole.
  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: unknown } }>
  }
  const content = payload.choices?.[0]?.message?.content
  return typeof content === 'string' ? parseJson(content) : null
}

function isWikimediaImage(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url)
    return protocol === 'https:' && (hostname === 'upload.wikimedia.org' || hostname === 'thumb.wikimedia.org')
  } catch {
    return false
  }
}

function significantWords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/\([^)]*\)/g, ' ')
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length > 2 && !['the', 'and', 'of'].includes(word)),
  )
}

/**
 * The lead picture of a Wikipedia article, or nothing.
 *
 * "Nothing" is the answer for a disambiguation page, a missing article, an
 * article without a picture, and an article whose title shares no word with
 * what was asked for, which is what a bad redirect looks like. A wrong face on
 * the card would be worse than no face.
 */
export async function wikipediaImage(
  subject: string,
  deps: Pick<CardDeps, 'fetch'>,
  signal: AbortSignal,
): Promise<CardImage | null> {
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    redirects: '1',
    prop: 'pageimages|pageprops',
    piprop: 'thumbnail',
    pithumbsize: String(IMAGE_WIDTH),
    ppprop: 'disambiguation',
    titles: subject,
    origin: '*',
  })
  const response = await deps.fetch(`${WIKIPEDIA_API}?${params}`, {
    headers: { 'Api-User-Agent': USER_AGENT, 'User-Agent': USER_AGENT },
    signal,
  })
  if (!response.ok) {
    void response.body?.cancel()
    return null
  }
  const payload = (await response.json()) as {
    query?: {
      pages?: Array<{
        title?: string
        missing?: boolean
        invalid?: boolean
        pageprops?: Record<string, unknown>
        thumbnail?: { source?: string; width?: number; height?: number }
      }>
    }
  }
  const page = payload.query?.pages?.[0]
  if (!page?.title || page.missing || page.invalid) return null
  if (page.pageprops && 'disambiguation' in page.pageprops) return null
  // Wikimedia's own image hosts only. Thumbnails moved from `upload.` to
  // `thumb.wikimedia.org` in 2026, so the host is checked, not a prefix.
  const source = page.thumbnail?.source ?? ''
  if (!isWikimediaImage(source)) return null

  const asked = significantWords(subject)
  const found = significantWords(page.title)
  if (![...asked].some((word) => found.has(word))) return null

  return {
    url: source,
    alt: page.title,
    credit: 'Wikipedia',
    width: page.thumbnail?.width,
    height: page.thumbnail?.height,
  }
}

/** One drawing of a brief: the first card's flat shape, and the card composed for its layout. */
interface Drawn {
  card: Card
  composed: ComposedCard | null
}

/** A news story's own picture, from the page that reported it. */
function newsPicture(title: string, result: ResearchResult): CardImage | null {
  const lead = result.sources.find((source) => source.image?.startsWith('https://'))
  return lead?.image ? { url: lead.image, alt: title, credit: hostOf(lead.url) } : null
}

const mediaBlock = (image: CardImage) => ({ id: 'media', slot: 'media', type: 'media' as const, image })

/**
 * The card as far as its finished fields go, or null while there is not yet
 * enough to put up. Each piece passes the same checks as in the finished card,
 * so nothing is shown early that would be taken back later as invented.
 *
 * `face` is a profile's portrait: undefined while it is still being looked up,
 * which holds the card back so that it opens with its picture rather than
 * making room for one under a reader.
 */
function draftOf(
  fields: Record<string, unknown>,
  context: CardContext,
  result: ResearchResult,
  deep: boolean,
  face: CardImage | null | undefined,
): CardDraft | null {
  // Whether there is a card at all, and what kind, are written first; nothing is drawn before them.
  if (fields.show === undefined || typeof fields.layout !== 'string' || face === undefined) return null
  // Some pieces are held for a later one, so that nothing on screen is redrawn smaller: the figure
  // shares a row of tiles with the headline numbers, and a table cuts the facts that repeat it.
  const written = {
    ...fields,
    ...(fields.stats === undefined ? { figure: null } : {}),
    ...(fields.table === undefined ? { facts: [] } : {}),
  }
  const composed = composeCard(written, context, { deep })
  if (!composed) return null
  const image = face ?? (fields.layout === 'news' ? newsPicture(composed.card.title, result) : null)
  const blocks = image ? [mediaBlock(image), ...composed.card.blocks] : composed.card.blocks
  return { card: { ...composed.card, blocks, partial: true }, places: fields.places === undefined ? null : composed.places }
}

async function draw(
  question: string,
  result: ResearchResult,
  deps: CardDeps,
  deep: boolean,
  publish: (draft: CardDraft) => void,
): Promise<Drawn | null> {
  const signal = AbortSignal.timeout(deep ? EXTRACT_TIMEOUT_DEEP_MS : EXTRACT_TIMEOUT_MS)
  try {
    const body = briefBody(result.brief)
    const context = { query: question, brief: body, sources: result.sources }
    const finished = fieldsAsTheyFinish()
    let fields: Record<string, unknown> | null = null
    /** A profile's portrait, looked for as soon as its subject is named. */
    let portrait: Promise<CardImage | null> | null = null
    let face: CardImage | null | undefined
    const lookUp = (subject: string) =>
      (portrait = wikipediaImage(subject, deps, AbortSignal.any([signal, AbortSignal.timeout(IMAGE_TIMEOUT_MS)])).catch(() => null))
    const show = () => {
      const draft = fields && draftOf(fields, context, result, deep, portrait ? face : null)
      if (draft) publish(draft)
    }

    const raw = await extract(question, body, deps, signal, deep, (text) => {
      const next = finished(text)
      if (!next) return
      fields = next
      const subject = next.layout === 'profile' ? cleanText(next.subject, 100) : ''
      if (subject && !portrait) {
        void lookUp(subject).then((image) => {
          face = image
          show()
        })
      }
      show()
    })
    // The composed reply still carries the first card's fields, under its layout's kind.
    const layout = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).layout : undefined
    const kind = layout === 'profile' ? 'entity' : layout === 'figure' || layout === 'news' ? layout : undefined
    const parsed = parseCard(kind && raw && typeof raw === 'object' ? { ...raw, kind } : raw, context, { deep })
    if (!parsed) return null
    const composed = composeCard(raw, context, { deep })

    const { card, subject } = parsed
    if (card.kind === 'entity' && subject) {
      card.image = await (portrait ?? lookUp(subject))
    } else if (card.kind === 'news') {
      card.image = newsPicture(card.title, result)
    }
    if (composed && card.image) composed.card.blocks.unshift(mediaBlock(card.image))
    return { card, composed }
  } catch {
    return null
  }
}

/** A card being drawn from a brief, which any number of turns may watch. */
interface Drawing {
  result: Promise<Drawn | null>
  /** The card as far as it has been written. */
  latest: CardDraft | null
  settled: boolean
  /** Resolves at the next change to either. */
  changed(): Promise<void>
}

/**
 * Cards drawn and being drawn, by the brief they were drawn from.
 *
 * The research desk hands the same brief to every turn that asks the same
 * question, including the real turn that follows a speculative one, so this
 * turns the second request for a card into no work at all.
 */
const drawn = new Map<string, Drawing>()

function abandoned(signal: AbortSignal): Promise<null> {
  return new Promise((resolve) => {
    if (signal.aborted) resolve(null)
    else signal.addEventListener('abort', () => resolve(null), { once: true })
  })
}

function drawingOf(question: string, result: ResearchResult, deps: CardDeps, deep: boolean): Drawing | null {
  if (!result.ok || !result.brief.trim() || !deps.openrouterHeaders) return null
  const key = result.brief
  const existing = drawn.get(key)
  if (existing) return existing

  let waiting: Array<() => void> = []
  const wake = () => {
    const woken = waiting
    waiting = []
    for (const resolve of woken) resolve()
  }
  const drawing: Drawing = {
    latest: null,
    settled: false,
    changed: () => new Promise<void>((resolve) => waiting.push(resolve)),
    result: draw(question, result, deps, deep, (draft) => {
      drawing.latest = draft
      wake()
    }),
  }
  drawn.set(key, drawing)
  if (drawn.size > CACHE_LIMIT) drawn.delete(drawn.keys().next().value as string)
  void drawing.result.then((card) => {
    drawing.settled = true
    // A failed card is not worth remembering; the next ask should try again.
    if (!card) drawn.delete(key)
    wake()
  })
  return drawing
}

/**
 * A card for `result`, or null.
 *
 * The drawing itself is not tied to the caller's signal. A speculative turn
 * that is thrown away is usually followed a moment later by the real one asking
 * for the same card, so the work is left to finish and the caller merely stops
 * waiting for it. Its own timeout still bounds it.
 */
export async function buildCard(
  question: string,
  result: ResearchResult,
  deps: CardDeps,
  signal: AbortSignal,
  deep = false,
): Promise<Card | null> {
  const drawing = drawingOf(question, result, deps, deep)
  if (!drawing) return null
  return (await Promise.race([drawing.result, abandoned(signal)]))?.card ?? null
}

/**
 * The card composed for what the answer is, as it is written: each fuller
 * drawing as it comes, and the finished one last. A roster is a table with its
 * chart, a history a timeline, and so on, with the places to pin on a map.
 *
 * Nothing is yielded when there is no card to draw. A drawing that stops short
 * after some of it is up keeps what was shown, which was checked against the
 * brief piece by piece.
 */
export async function* composeLive(
  question: string,
  result: ResearchResult,
  deps: CardDeps,
  signal: AbortSignal,
  deep = false,
): AsyncGenerator<CardDraft> {
  const drawing = drawingOf(question, result, deps, deep)
  if (!drawing) return
  const gone = abandoned(signal)
  let shown: CardDraft | null = null
  while (!drawing.settled && !signal.aborted) {
    if (drawing.latest && drawing.latest !== shown) {
      shown = drawing.latest
      yield shown
    } else await Promise.race([drawing.changed(), gone])
  }
  const done = await Promise.race([drawing.result, gone])
  if (signal.aborted) return
  if (done) {
    // A reply that did not compose still draws, as the first card's flat shape.
    const card = done.composed?.card ?? fromLegacy(done.card, deep ? 'wide' : undefined)
    yield { card, places: done.composed?.places ?? [] }
  } else if (shown) yield { card: { ...shown.card, partial: false }, places: shown.places ?? [] }
}

/** For tests: forget every card drawn so far. */
export function forgetCards() {
  drawn.clear()
}
