import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { streamTurn } from './agent-core'
import { composeCard } from './cards/compose'
import { fieldsAsTheyFinish, growing, patchBetween, withMapWhenFound, type CardDraft } from './cards/grow'
import { applyPatch, readPatch } from './cards/patch'
import { orderBySlot, type CardV2 } from './cards/schema'
import type { ServerFrame } from './protocol'
import { composeLive, forgetCards, type CardDeps } from './tools/card-builder'
import type { ResearchResult } from './tools/research'

/**
 * A card drawn while it is being written: what goes up first, how it grows, and
 * that what is on screen at the end is the card that would have been drawn had
 * it all arrived at once.
 */

const BRIEF =
  'Y Combinator companies by valuation: Stripe, founded 2010, is worth $65 billion. Airbnb, founded 2008, is worth $80 billion. DoorDash, founded 2013, is worth $40 billion.\nSources: YC https://www.ycombinator.com/topcompanies'

/** In the order the card model is asked to write it. */
const ROSTER = {
  show: true,
  layout: 'roster',
  title: 'Top Y Combinator companies',
  subject: null,
  subtitle: 'By valuation',
  summary: 'Airbnb, Stripe and DoorDash are among the most valuable.',
  figure: null,
  kicker: '',
  stats: [],
  facts: [
    { label: 'Backer', value: 'Y Combinator' },
    { label: 'Measure', value: 'Latest reported valuation' },
  ],
  table: {
    caption: 'By valuation',
    columns: ['Company', 'Valuation', 'Founded'],
    rows: [
      ['Stripe', '$65 billion', '2010'],
      ['Airbnb', '$80 billion', '2008'],
      ['DoorDash', '$40 billion', '2013'],
    ],
  },
  events: [],
  steps: [],
  places: [],
  groups: [],
  followups: ['Which was founded first?'],
}

const SOURCES = [{ title: 'YC top companies', url: 'https://www.ycombinator.com/topcompanies' }]
const CONTEXT = { query: 'Which YC companies are worth the most?', brief: BRIEF.split('\nSources:')[0], sources: SOURCES }

function researched(brief = BRIEF): ResearchResult {
  return { ok: true, brief, sources: SOURCES, materials: [], via: 'agent', model: 'test', searches: 1, ms: 1 }
}

/** A streamed completion written by the test, a piece at a time. */
function wire() {
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({ start: (each) => void (controller = each) })
  const send = (event: unknown) => controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`))
  return {
    response: new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }),
    write: (content: string) => send({ choices: [{ delta: { content } }] }),
    end: () => {
      send({ choices: [{ delta: {}, finish_reason: 'stop' }] })
      controller.close()
    },
    cut: () => controller.error(new Error('connection lost')),
  }
}

const REPLY = JSON.stringify(ROSTER)
/** Where a key starts: everything before it is the fields that come earlier, finished. */
const before = (key: string) => REPLY.indexOf(`"${key}":`)

function depsFor(response: () => Response, wiki?: () => Promise<Response>) {
  const fetch = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) =>
    String(input).includes('wikipedia.org') && wiki ? wiki() : response(),
  )
  const deps: CardDeps = { fetch: fetch as unknown as typeof globalThis.fetch, openrouterHeaders: { Authorization: 'Bearer test' }, model: 'test-model' }
  return { fetch, deps }
}

const live = () => new AbortController().signal
const types = (card: CardV2) => orderBySlot(card.blocks).map((block) => block.type)

async function rest<T>(source: AsyncIterable<T>): Promise<T[]> {
  const all: T[] = []
  for await (const item of source) all.push(item)
  return all
}

beforeEach(() => forgetCards())

describe('reading a reply as it arrives', () => {
  it('gives each field once it is finished and never half of one', () => {
    const text = '```json\n{"show":true,"title":"A } tricky, \\"title\\"","count":12,"rows":[["a","b"],{"c":1}],"last":"x"}\n```'
    const finished = fieldsAsTheyFinish()
    const seen: Array<Record<string, unknown>> = []
    for (let end = 1; end <= text.length; end += 1) {
      const fields = finished(text.slice(0, end))
      if (fields) seen.push(fields)
    }
    expect(seen.map((fields) => Object.keys(fields).at(-1))).toEqual(['show', 'title', 'count', 'rows', 'last'])
    expect(seen.every((fields) => !('count' in fields) || fields.count === 12)).toBe(true)
    expect(seen.at(-1)).toEqual({ show: true, title: 'A } tricky, "title"', count: 12, rows: [['a', 'b'], { c: 1 }], last: 'x' })
  })
})

describe('composeLive', () => {
  it('puts the card up with its first sentence and grows it as the rest is written', async () => {
    const stream = wire()
    const { fetch, deps } = depsFor(() => stream.response)
    const drafts = composeLive(CONTEXT.query, researched(), deps, live())

    stream.write(REPLY.slice(0, before('figure')))
    const first = (await drafts.next()).value as CardDraft
    expect(types(first.card)).toEqual(['headline', 'prose'])
    expect(first.card.partial).toBe(true)
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body)).stream).toBe(true)

    stream.write(REPLY.slice(before('figure'), before('table')))
    stream.write(REPLY.slice(before('table'), before('events')))
    const second = (await drafts.next()).value as CardDraft
    // The facts came before the table but wait for it, so none of them is put up and taken down.
    expect(types(second.card)).toEqual(['headline', 'prose', 'chart', 'table', 'facts'])
    expect(second.card.size).toBe('feature')
    expect(second.places).toBeNull()

    stream.write(REPLY.slice(before('events')))
    stream.end()
    const last = (await rest(drafts)).at(-1)!.card
    expect(last.partial).toBe(false)
    expect(last).toEqual(composeCard(ROSTER, CONTEXT)!.card)
  })

  it('keeps what was shown, and says it is finished, when the reply is cut off', async () => {
    const stream = wire()
    const { fetch, deps } = depsFor(() => stream.response)
    const drafts = composeLive(CONTEXT.query, researched(), deps, live())
    stream.write(REPLY.slice(0, before('figure')))
    await drafts.next()

    stream.cut()
    const after = await rest(drafts)
    expect(after).toHaveLength(1)
    expect(types(after[0].card)).toEqual(['headline', 'prose'])
    expect(after[0].card.partial).toBe(false)

    // A drawing that failed is not remembered: the next ask draws again.
    const again = wire()
    fetch.mockImplementation(async () => again.response)
    const retry = composeLive(CONTEXT.query, researched(), deps, live())
    again.write(REPLY)
    again.end()
    expect((await rest(retry)).at(-1)!.card.blocks.length).toBeGreaterThan(2)
  })

  it('draws the brief once for two turns, and the second joins where the first has got to', async () => {
    const stream = wire()
    const { fetch, deps } = depsFor(() => stream.response)
    const guess = composeLive(CONTEXT.query, researched(), deps, live())
    stream.write(REPLY.slice(0, before('figure')))
    await guess.next()

    const real = composeLive(CONTEXT.query, researched(), deps, live())
    expect(types(((await real.next()).value as CardDraft).card)).toEqual(['headline', 'prose'])
    stream.write(REPLY.slice(before('figure')))
    stream.end()
    expect((await rest(real)).at(-1)!.card.partial).toBe(false)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('opens a profile with its portrait already on it', async () => {
    const profile = {
      show: true,
      layout: 'profile',
      title: 'Stripe',
      subject: 'Stripe',
      subtitle: '',
      summary: 'A payments company founded in 2010.',
      figure: null,
      kicker: '',
      stats: [],
    }
    const text = JSON.stringify(profile)
    const stream = wire()
    const { deps } = depsFor(
      () => stream.response,
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 30))
        return Response.json({ query: { pages: [{ title: 'Stripe', thumbnail: { source: 'https://upload.wikimedia.org/stripe.png' } }] } })
      },
    )
    const drafts = composeLive('What is Stripe?', researched(), deps, live())
    stream.write(text.slice(0, -1) + ',')
    const first = (await drafts.next()).value as CardDraft
    expect(first.card.blocks[0]).toMatchObject({ type: 'media', image: { url: 'https://upload.wikimedia.org/stripe.png' } })
    stream.write('"facts":[]}')
    stream.end()
    await rest(drafts)
  })

  it('draws nothing when the model declines, however it arrives', async () => {
    const stream = wire()
    const { deps } = depsFor(() => stream.response)
    const drafts = composeLive(CONTEXT.query, researched(), deps, live())
    stream.write(JSON.stringify({ ...ROSTER, show: false }))
    stream.end()
    expect(await rest(drafts)).toEqual([])
  })
})

const drawing = (partial: boolean, extra: Partial<CardV2> = {}): CardV2 => ({
  schema: 2,
  recipe: 'answer',
  size: 'standard',
  query: 'q',
  title: 'T',
  blocks: [{ id: 'headline', slot: 'head', type: 'headline', title: 'T' }],
  sources: [],
  asOf: null,
  partial,
  ...extra,
})
const summary = { id: 'summary', slot: 'summary', type: 'prose' as const, paragraphs: ['Words.'] }
const map = {
  id: 'map',
  slot: 'data',
  type: 'map' as const,
  view: 'pin' as const,
  center: [0, 0] as [number, number],
  zoom: 4,
  pins: [{ id: 'p0', label: 'Here', at: [0, 0] as [number, number] }],
  token: 'pk.test',
  still: 'https://api.mapbox.com/still',
}

async function* of<T>(...items: T[]) {
  yield* items
}

describe('growing a card on screen', () => {
  it('sends patches that leave the screen with the finished card', async () => {
    const stream = wire()
    const { deps } = depsFor(() => stream.response)
    async function* cards() {
      for await (const draft of composeLive(CONTEXT.query, researched(), deps, live())) yield draft.card
    }
    const sent = growing(cards())
    stream.write(REPLY.slice(0, before('figure')))
    let screen = (await sent.card)!
    const patching = (async () => {
      for await (const patch of sent.patches) screen = applyPatch(screen, readPatch(JSON.parse(JSON.stringify(patch)), screen.sources.length)!)
    })()
    stream.write(REPLY.slice(before('figure'), before('events')))
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(screen.size).toBe('feature')
    stream.write(REPLY.slice(before('events')))
    stream.end()
    await patching

    const whole = composeCard(ROSTER, CONTEXT)!.card
    expect(screen.partial).toBe(false)
    expect(screen.size).toBe(whole.size)
    expect(orderBySlot(screen.blocks).map((block) => block.id)).toEqual(orderBySlot(whole.blocks).map((block) => block.id))
  })

  it('closes a card whose drawings stopped while it was still growing', async () => {
    const sent = growing(of(drawing(true)))
    await sent.card
    expect(await rest(sent.patches)).toEqual([{ blocks: [], drop: [], partial: false }])
  })

  it('sends nothing for a drawing that changed nothing', () => {
    expect(patchBetween(drawing(true), drawing(true))).toBeNull()
  })

  it('puts a block that belongs before one already up in its place', () => {
    const timeline = { id: 'timeline', slot: 'data', type: 'timeline' as const, events: [] }
    const steps = { id: 'steps', slot: 'data', type: 'steps' as const, items: ['One', 'Two'] }
    const head = drawing(true).blocks[0]
    const shown = drawing(true, { blocks: [head, timeline] })
    const next = drawing(true, { blocks: [head, steps, timeline] })

    const patched = applyPatch(shown, patchBetween(shown, next)!)
    expect(patched.blocks.map((block) => block.id)).toEqual(['headline', 'steps', 'timeline'])
  })

  it('looks for no map until the places have been written', async () => {
    const find = vi.fn(async (card: CardV2, _places: string[]) => card)
    await rest(withMapWhenFound(of<CardDraft>({ card: drawing(true), places: null }, { card: drawing(false), places: ['Here'] }), find))
    expect(find.mock.calls.map(([, places]) => places)).toEqual([['Here']])
  })

  it('does not hold the words back for the map, and widens the card when it comes', async () => {
    let found!: (card: CardV2) => void
    const looking = new Promise<CardV2>((resolve) => (found = resolve))
    const words = drawing(false, { blocks: [...drawing(false).blocks, summary] })
    const cards = withMapWhenFound(of({ card: words, places: ['Here'] }), () => looking)

    const first = (await cards.next()).value as CardV2
    expect(first.blocks.map((block) => block.type)).toEqual(['headline', 'prose'])
    expect(first.partial).toBe(true)

    const pending = rest(cards)
    found({ ...words, size: 'wide', blocks: [...words.blocks, map] })
    const last = (await pending).at(-1)!
    expect(last.blocks.map((block) => block.type)).toEqual(['headline', 'prose', 'map'])
    expect(last).toMatchObject({ size: 'wide', partial: false })
  })

  it('finishes the card when there is no map to be had', async () => {
    const cards = await rest(withMapWhenFound(of({ card: drawing(false), places: [] }), async (card) => card))
    expect(cards.at(-1)).toMatchObject({ partial: false })
  })
})

describe('a research turn', () => {
  const original = globalThis.fetch
  beforeEach(() => {
    process.env.OPENROUTER_API_KEY = 'test-key'
    process.env.GIDEON_MEMORY_PATH = 'none'
    process.env.EXA_API_KEY = 'exa-test'
  })
  afterEach(() => {
    globalThis.fetch = original
    delete process.env.OPENROUTER_API_KEY
    delete process.env.EXA_API_KEY
  })

  const sse = (delta: unknown) =>
    new Response(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } })

  it('sends the card early, then its patches, the last saying it is finished', async () => {
    const stream = wire()
    const chat = [
      sse({ tool_calls: [{ index: 0, id: 'call_0', function: { name: 'research', arguments: '{"question":"Which YC companies are worth the most?"}' } }] }),
      sse({ content: 'Airbnb leads, then Stripe.' }),
    ]
    const desk = [
      { choices: [{ message: { content: null, tool_calls: [{ id: 'r0', type: 'function', function: { name: 'search', arguments: '{"query":"yc"}' } }] } }] },
      { choices: [{ message: { content: BRIEF } }] },
    ]
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('api.exa.ai')) {
        return Response.json({ results: [{ title: SOURCES[0].title, url: SOURCES[0].url, highlights: [CONTEXT.brief] }] })
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as { response_format?: unknown; stream?: boolean }
      if (body.response_format) return stream.response
      if (body.stream) return chat.shift()!
      return Response.json(desk.shift() ?? {})
    }) as unknown as typeof fetch

    const frames: ServerFrame[] = []
    let written = 'figure'
    stream.write(REPLY.slice(0, before('figure')))
    for await (const frame of streamTurn('t1', [{ role: 'user', content: 'which yc companies are worth the most' }], live(), { timezone: 'UTC' })) {
      frames.push(frame)
      // The rest is only written once the start of the card has been sent.
      if (frame.t === 'card' && written === 'figure') {
        stream.write(REPLY.slice(before('figure'), before('events')))
        written = 'events'
      } else if (frame.t === 'card_patch' && written === 'events') {
        stream.write(REPLY.slice(before('events')))
        stream.end()
        written = 'all'
      }
    }

    const card = frames.find((frame) => frame.t === 'card')
    const patches = frames.filter((frame) => frame.t === 'card_patch')
    expect(card).toMatchObject({ card: { partial: true }, displayRevision: 1 })
    expect(patches.map((patch) => patch.displayRevision)).toEqual(patches.map((_, index) => index + 2))
    expect(patches.length).toBeGreaterThanOrEqual(2)
    expect(patches.slice(0, -1).every((patch) => patch.partial)).toBe(true)
    expect(patches.at(-1)).toMatchObject({ partial: false })
  })
})
