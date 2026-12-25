/**
 * A card composed from a research brief, laid out for what the answer is.
 *
 * The first card a model drew from a brief had one shape: a title, a sentence
 * and a handful of facts. Every answer came out looking the same, so a question
 * about a dozen founders, their companies and what each is worth showed two of
 * those founders as "facts" and left the rest to be heard and forgotten.
 *
 * Here the model first says what kind of answer it is (one person, a roster of
 * several, a comparison, a sequence of events, steps, places, one number, a
 * story) and then hands over the pieces that kind wants: headline numbers, a
 * table, dated events, steps, place names. The layout is ours, not the model's:
 * a numeric column of a table becomes a chart and inline bars only when every
 * value in it reads as one comparable quantity, and the card grows to the room
 * its pieces need.
 *
 * The rules for the first card hold for every piece: text is cleaned and
 * clipped, and a number the brief does not state is treated as invented and
 * removed together with whatever carried it. A table row with an invented
 * number goes, not just the cell, so no row is left half true.
 */

import { parseCard, type CardContext } from '../cards'
import { leaves } from './degrade'
import { cleanText, grounded, groundedUnder, knownNumbers } from './ground'
import type { Block, CardSize, CardV2, ChartBlock, GroupBlock, RecipeId, TableBlock, TableColumn, TableRow } from './schema'
import { CARD_SCHEMA } from './schema'
import { preferredSize } from './recipes'

/** What an answer is, and so how its card is laid out. */
export type CardLayout = 'profile' | 'roster' | 'compare' | 'timeline' | 'howto' | 'places' | 'figure' | 'news' | 'answer'

export const CARD_LAYOUTS: readonly CardLayout[] = ['profile', 'roster', 'compare', 'timeline', 'howto', 'places', 'figure', 'news', 'answer']

const RECIPE_FOR: Record<CardLayout, RecipeId> = {
  profile: 'profile',
  roster: 'ranking',
  compare: 'compare',
  timeline: 'timeline',
  howto: 'steps',
  places: 'place',
  figure: 'figure',
  news: 'news',
  answer: 'answer',
}

/** The first card's kinds, which the shared checks in `parseCard` still speak. */
const LEGACY_KIND: Record<CardLayout, string> = {
  profile: 'entity',
  roster: 'answer',
  compare: 'answer',
  timeline: 'answer',
  howto: 'answer',
  places: 'answer',
  figure: 'figure',
  news: 'news',
  answer: 'answer',
}

const LIMITS = {
  stats: 4,
  statValue: 24,
  statLabel: 36,
  columns: 6,
  rows: 15,
  header: 28,
  cell: 72,
  caption: 100,
  events: 10,
  date: 32,
  eventLabel: 90,
  eventDetail: 160,
  steps: 8,
  step: 180,
  places: 8,
  place: 60,
  followups: 3,
  followup: 80,
  groups: 2,
}

/** The pieces of a card that can be set beside or over one another, by the id each is built with. */
const NESTABLE: ReadonlySet<string> = new Set(['chart', 'table', 'timeline', 'steps', 'facts'])

export interface ComposedCard {
  card: CardV2
  /** For a profile, the Wikipedia article to take a portrait from. */
  subject: string
  /** Place names the card is about, to be found and pinned on a map. */
  places: string[]
}

// -- Quantities --------------------------------------------------------------

const CURRENCY: Record<string, string> = { $: 'USD', '€': 'EUR', '£': 'GBP' }
const SCALE: Record<string, { factor: number; word: string }> = {
  thousand: { factor: 1e3, word: 'thousand' },
  k: { factor: 1e3, word: 'thousand' },
  million: { factor: 1e6, word: 'million' },
  mn: { factor: 1e6, word: 'million' },
  m: { factor: 1e6, word: 'million' },
  billion: { factor: 1e9, word: 'billion' },
  bn: { factor: 1e9, word: 'billion' },
  b: { factor: 1e9, word: 'billion' },
  trillion: { factor: 1e12, word: 'trillion' },
  tn: { factor: 1e12, word: 'trillion' },
  t: { factor: 1e12, word: 'trillion' },
}
/** Words that make a value a bound rather than the value: fine in a table, misleading as a bar. */
const BOUND = /^(over|more than|above|at least|under|less than|below|up to|nearly|almost|fewer than)\b/i
const ROUGHLY = /^(about|around|approximately|approx\.?|roughly|some|~|≈|c\.)\s*/i

export interface Quantity {
  /** In base units: "$17.5 billion" is 17,500,000,000. */
  value: number
  /** What it is a quantity of, so only like is compared with like: "USD", "%", "years". */
  kind: string
  /** "More than 5,000" is a bound, not a value. */
  bound: boolean
}

/**
 * One cell read as one quantity, or null. Strict on purpose: a cell is a number
 * only when the whole of it is a number with at most a currency, a scale word
 * and a short unit, so "Stripe (2010)" or "$10–12 billion" stays text.
 */
export function readQuantity(raw: string): Quantity | null {
  let text = raw.trim().replace(/−/g, '-').replace(/ /g, ' ')
  const bound = BOUND.test(text) || /\+\s*$/.test(text)
  text = text.replace(BOUND, '').replace(ROUGHLY, '').replace(/\+\s*$/, '').trim()
  // A one-letter scale only when it touches the number: "3.2B" is billions, "100 m" is metres.
  const match = text.match(/^([$€£])?\s*(-?\d{1,3}(?:,\d{3})+(?:\.\d+)?|-?\d+(?:\.\d+)?)(?:\s*(thousand|million|billion|trillion|bn|mn|tn)\b|([kmbt])\b)?\.?(?:\s*(%|percent|[a-z°][a-z°/]{0,15}(?:\s[a-z]{1,12})?))?$/i)
  if (!match) return null
  const [, symbol, digits, scaleWord, scaleLetter, unitWord] = match
  const value = Number(digits.replace(/,/g, ''))
  const scale = scaleWord || scaleLetter ? SCALE[(scaleWord || scaleLetter).toLowerCase()] : undefined
  if (!Number.isFinite(value)) return null
  let unit = (unitWord ?? '').toLowerCase()
  if (unit === 'percent') unit = '%'
  if (['usd', 'dollars', 'dollar'].includes(unit)) unit = 'USD'
  if (['eur', 'euros', 'euro'].includes(unit)) unit = 'EUR'
  if (['gbp', 'pounds'].includes(unit)) unit = 'GBP'
  unit = unit.replace(/s$/, '')
  const currency = symbol ? CURRENCY[symbol] : ''
  if (currency && unit && unit !== currency) return null
  return { value: value * (scale?.factor ?? 1), kind: currency || unit, bound }
}

/** A column of quantities said in one unit and magnitude, for a chart's axis: 17.5 "billion USD". */
function axisUnit(values: number[], kind: string): { divisor: number; unit: string } {
  const largest = Math.max(...values.map(Math.abs))
  const scale = [
    { factor: 1e12, word: 'trillion' },
    { factor: 1e9, word: 'billion' },
    { factor: 1e6, word: 'million' },
  ].find((each) => largest >= each.factor)
  // Percentages and small counts are said as they are.
  if (!scale || kind === '%') return { divisor: 1, unit: kind }
  return { divisor: scale.factor, unit: `${scale.word}${kind ? ` ${kind}` : ''}` }
}

const round = (value: number) => Math.round(value * 1000) / 1000

// -- Pieces ------------------------------------------------------------------

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object'

function readStats(value: unknown, known: Set<string>, skip: Set<string>): Array<{ value: string; label: string }> {
  const stats: Array<{ value: string; label: string }> = []
  for (const item of Array.isArray(value) ? value : []) {
    if (!isObject(item)) continue
    const shown = cleanText(item.value, LIMITS.statValue)
    const label = cleanText(item.label, LIMITS.statLabel)
    // A headline number is a number by definition.
    if (!shown || !label || !/\d/.test(shown) || !grounded(shown, known) || !grounded(label, known)) continue
    if (skip.has(shown.toLowerCase()) || stats.some((stat) => stat.value === shown || stat.label === label)) continue
    stats.push({ value: shown, label })
    if (stats.length === LIMITS.stats) break
  }
  return stats
}

interface ReadTable {
  table: TableBlock
  /** The first numeric column every row has a value for, as a chart's values. */
  measure: { column: number; values: number[]; kind: string; exact: boolean } | null
}

function readTableInput(value: unknown, known: Set<string>, layout: CardLayout): ReadTable | null {
  if (!isObject(value) || !Array.isArray(value.columns) || !Array.isArray(value.rows)) return null
  const headers = value.columns.slice(0, LIMITS.columns).map((header) => cleanText(header, LIMITS.header))
  if (headers.length < 2 || headers.some((header) => !header) || new Set(headers.map((h) => h.toLowerCase())).size !== headers.length) return null

  const rows: string[][] = []
  const names = new Set<string>()
  for (const item of value.rows) {
    if (!Array.isArray(item) || item.length !== headers.length) continue
    const cells = item.map((cell) => cleanText(typeof cell === 'number' ? String(cell) : cell, LIMITS.cell))
    if (!cells[0] || cells.every((cell, index) => index === 0 || !cell)) continue
    // A row with one number nobody stated goes whole, so no row is left half true.
    if (!cells.every((cell, column) => groundedUnder(cell, headers[column], known))) continue
    const name = cells[0].toLowerCase()
    if (names.has(name)) continue
    names.add(name)
    rows.push(cells)
    if (rows.length === LIMITS.rows) break
  }
  if (rows.length < 2) return null

  const columns: TableColumn[] = headers.map((label, index) => ({ key: `c${index}`, label, kind: 'text' }))
  const values: Array<Array<number | undefined>> = rows.map((row) => row.map(() => undefined))
  let measure: ReadTable['measure'] = null
  for (let index = 1; index < headers.length; index += 1) {
    const read = rows.map((row) => (row[index] && !/^[—–-]$/.test(row[index]) ? readQuantity(row[index]) : undefined))
    const present = read.filter((quantity): quantity is Quantity => Boolean(quantity))
    // A number column: every filled cell a quantity, all of one kind, at least two of them.
    if (present.length < 2 || read.some((quantity) => quantity === null)) continue
    if (new Set(present.map((quantity) => quantity.kind)).size !== 1) continue
    columns[index] = { ...columns[index], kind: 'number' }
    read.forEach((quantity, row) => {
      if (quantity) values[row][index] = quantity.value
    })
    // Years are numbers to sort by, never a measure to draw: a founding year is not a size.
    const years = /\b(year|founded|born|since|date|established|launched)\b/i.test(headers[index]) || present.every((quantity) => !quantity.kind && Number.isInteger(quantity.value) && quantity.value >= 1000 && quantity.value <= 2100)
    if (!measure && !years && present.length === rows.length) {
      measure = { column: index, values: present.map((quantity) => quantity.value), kind: present[0].kind, exact: !present.some((quantity) => quantity.bound) }
    }
  }

  const tableRows: TableRow[] = rows.map((row, rowIndex) => ({
    id: `r${rowIndex}`,
    cells: row.map((text, column) => {
      const number = values[rowIndex][column]
      return number === undefined ? { text } : { text, value: number }
    }),
  }))
  const caption = cleanText(value.caption, LIMITS.caption)
  return {
    table: {
      id: 'table',
      slot: 'data',
      type: 'table',
      columns,
      rows: tableRows,
      rowHeaders: layout === 'compare' || layout === 'roster' || headers.length > 2,
      ...(caption && grounded(caption, known) ? { caption } : {}),
    },
    measure,
  }
}

/**
 * The chart a table's measure makes, when it makes an honest one: every value
 * exact (a bound drawn as a bar is a claim the source did not make) and of one
 * kind. Years down the side are a trend; anything else is a ranking.
 */
function chartFrom({ table, measure }: ReadTable): ChartBlock | null {
  if (!measure || !measure.exact) return null
  const labels = table.rows.map((row) => cleanText(row.cells[0].text, 40))
  if (labels.some((label) => !label)) return null
  const title = table.columns[measure.column].label
  const years = labels.every((label) => /^\d{4}$/.test(label))
  const { divisor, unit } = axisUnit(measure.values, measure.kind)
  const scaled = measure.values.map((value) => round(value / divisor))

  if (years) {
    const order = labels.map((label, index) => ({ label, value: scaled[index], at: Number(label) })).sort((a, b) => a.at - b.at)
    if (new Set(order.map((point) => point.at)).size !== order.length) return null
    const form = order.length >= 4 ? 'line' : 'column'
    return {
      id: 'chart',
      slot: 'data',
      type: 'chart',
      form,
      title,
      x: order.map((point) => point.label),
      ...(form === 'line' ? { positions: order.map((point) => point.at) } : {}),
      series: [{ key: 'value', label: title, values: order.map((point) => point.value) }],
      ...(unit ? { unit } : {}),
      xLabel: table.columns[0].label,
    }
  }

  if (labels.length < 3 || labels.length > 15) return null
  const ranked = labels.map((label, index) => ({ label, value: scaled[index] })).sort((a, b) => b.value - a.value)
  return {
    id: 'chart',
    slot: 'data',
    type: 'chart',
    form: 'bar',
    title,
    x: ranked.map((point) => point.label),
    series: [{ key: 'value', label: title, values: ranked.map((point) => point.value) }],
    ...(unit ? { unit } : {}),
    xLabel: table.columns[0].label,
  }
}

function readEvents(value: unknown, known: Set<string>): Block | null {
  const events: Array<{ id: string; date: string; label: string; detail?: string }> = []
  for (const item of Array.isArray(value) ? value : []) {
    if (!isObject(item)) continue
    const date = cleanText(item.date, LIMITS.date)
    const label = cleanText(item.label, LIMITS.eventLabel)
    const detail = cleanText(item.detail, LIMITS.eventDetail)
    if (!date || !label || !grounded(date, known) || !grounded(label, known)) continue
    events.push({ id: `e${events.length}`, date, label, ...(detail && grounded(detail, known) ? { detail } : {}) })
    if (events.length === LIMITS.events) break
  }
  return events.length >= 2 ? { id: 'timeline', slot: 'more', type: 'timeline', events } : null
}

function readSteps(value: unknown, known: Set<string>): Block | null {
  const items = (Array.isArray(value) ? value : [])
    .map((step) => cleanText(step, LIMITS.step))
    .filter((step) => step && grounded(step, known))
    .slice(0, LIMITS.steps)
  return items.length >= 2 ? { id: 'steps', slot: 'data', type: 'steps', items } : null
}

function readPlaces(value: unknown): string[] {
  const places: string[] = []
  for (const item of Array.isArray(value) ? value : []) {
    const name = cleanText(item, LIMITS.place)
    if (name && !places.some((place) => place.toLowerCase() === name.toLowerCase())) places.push(name)
    if (places.length === LIMITS.places) break
  }
  return places
}

function readFollowups(value: unknown, known: Set<string>): Block | null {
  const items: Array<{ label: string; ask: string }> = []
  for (const item of Array.isArray(value) ? value : []) {
    const ask = cleanText(item, LIMITS.followup)
    if (!ask || !grounded(ask, known) || items.some((existing) => existing.ask === ask)) continue
    items.push({ label: ask, ask })
    if (items.length === LIMITS.followups) break
  }
  return items.length ? { id: 'chips', slot: 'aside', type: 'chips', items } : null
}

/**
 * Pieces the model says belong together, nested into one artifact. The model
 * only names which pieces sit together and in which direction; the pieces are
 * ours and already checked, so a group can never carry a number the brief did
 * not state. A name with no piece behind it is ignored, a piece goes in one
 * group at most, and a group left with fewer than two pieces is not a group, so
 * a poor answer leaves the flat layout the card would have had. A chart that was
 * not honest enough to draw is such a piece: its group gives way to the table.
 */
function nestPieces(blocks: Block[], value: unknown): Block[] {
  const used = new Set<string>()
  const groups: Array<{ layout: GroupBlock['layout']; members: Block[] }> = []
  for (const item of Array.isArray(value) ? value : []) {
    if (!isObject(item) || !Array.isArray(item.members)) continue
    const members: Block[] = []
    for (const name of item.members) {
      const block = typeof name === 'string' && NESTABLE.has(name) ? blocks.find((candidate) => candidate.id === name) : undefined
      if (block && !used.has(block.id) && !members.includes(block)) members.push(block)
    }
    if (members.length < 2) continue
    members.forEach((member) => used.add(member.id))
    groups.push({ layout: item.layout === 'column' ? 'column' : 'row', members })
    if (groups.length === LIMITS.groups) break
  }
  if (!groups.length) return blocks

  // A group sits where its first piece, in the card's own order, already was.
  const placed = new Set<number>()
  const laidOut: Block[] = []
  for (const block of blocks) {
    const index = groups.findIndex((group) => group.members.includes(block))
    if (index < 0) laidOut.push(block)
    else if (!placed.has(index)) {
      placed.add(index)
      laidOut.push({ id: `group-${index}`, slot: block.slot, type: 'group', layout: groups[index].layout, children: groups[index].members })
    }
  }
  return laidOut
}

/**
 * How much room the pieces need. Two views of data side by side, such as a
 * chart beside its table, take the whole stage; one takes a wide card; words
 * alone keep the recipe's own size, unless the user asked to go deep.
 */
function sizeFor(laidOut: Block[], recipe: RecipeId, deep: boolean, places: number): CardSize {
  // Pieces nested in a group take room all the same.
  const blocks = leaves(laidOut)
  const views = blocks.filter((block) => block.type === 'chart' || block.type === 'table' || block.type === 'timeline' || (block.type === 'steps' && block.items.length > 3)).length + (places >= 2 ? 1 : 0)
  const kpis = blocks.filter((block) => block.type === 'stat').length
  if (views >= 2 || (views >= 1 && kpis >= 3)) return 'feature'
  if (views === 1 || kpis >= 2 || deep) return 'wide'
  return preferredSize(recipe)
}

/**
 * Turns whatever a model produced into a composed card, or into nothing.
 *
 * The headline, sentence, figure and facts go through `parseCard`, the first
 * card's own checks, unchanged; the pieces it never had are checked here by the
 * same rule.
 */
export function composeCard(raw: unknown, context: CardContext, options: { deep?: boolean } = {}): ComposedCard | null {
  if (!isObject(raw) || raw.show === false) return null
  const layout: CardLayout = CARD_LAYOUTS.includes(raw.layout as CardLayout) ? (raw.layout as CardLayout) : layoutFromKind(raw.kind)
  const known = knownNumbers(context.brief)

  const table = readTableInput(raw.table, known, layout)
  const parsed = parseCard({ ...raw, kind: LEGACY_KIND[layout] }, context, options)
  if (!parsed) return null
  const { card: core, subject } = parsed

  const recipe = RECIPE_FOR[layout]
  const blocks: Block[] = []
  blocks.push({
    id: 'headline',
    slot: 'head',
    type: 'headline',
    ...(core.kicker ? { kicker: core.kicker } : {}),
    title: core.title,
    ...(core.subtitle ? { subtitle: core.subtitle } : {}),
  })

  const skip = new Set([core.title.toLowerCase(), core.figure?.value.toLowerCase() ?? ''])
  const stats = readStats(raw.stats, known, skip)
  if (core.figure && !stats.length) {
    blocks.push({ id: 'stat', slot: 'figure', type: 'stat', value: core.figure.value, label: core.figure.label })
  } else {
    // Several headline numbers sit in a row of tiles, the answer's own figure first.
    const tiles = core.figure ? [core.figure, ...stats].slice(0, LIMITS.stats) : stats
    if (tiles.length === 1) blocks.push({ id: 'stat', slot: 'figure', type: 'stat', value: tiles[0].value, label: tiles[0].label })
    else tiles.forEach((tile, index) => blocks.push({ id: `kpi-${index}`, slot: 'kpis', type: 'stat', value: tile.value, label: tile.label }))
  }

  if (core.summary) blocks.push({ id: 'summary', slot: 'summary', type: 'prose', paragraphs: [core.summary] })

  if (table) {
    const chart = chartFrom(table)
    if (chart) blocks.push(chart)
    else if (table.measure && table.measure.values.every((value) => value >= 0)) {
      // With no chart beside it, the table's measure is drawn in its own cells.
      const column = table.table.columns[table.measure.column]
      table.table.columns[table.measure.column] = { ...column, visual: 'bar' }
    }
    blocks.push(table.table)
  }

  const steps = readSteps(raw.steps, known)
  if (steps) blocks.push(steps)

  const timeline = readEvents(raw.events, known)
  // On a timeline card the events are what it is for, and sit with the data.
  if (timeline) blocks.push(layout === 'timeline' ? { ...timeline, slot: 'data' } : timeline)

  // With a table, the facts that repeat its rows are noise; a few still say what it does not.
  const facts = table ? core.facts.slice(0, 4) : core.facts
  if (facts.length) blocks.push({ id: 'facts', slot: 'facts', type: 'facts', items: facts })

  const chips = readFollowups(raw.followups, known)
  if (chips) blocks.push(chips)

  // The model may say which of these pieces belong together; the pieces themselves stay ours.
  const laidOut = nestPieces(blocks, raw.groups)
  const places = readPlaces(raw.places)
  return {
    card: {
      schema: CARD_SCHEMA,
      recipe,
      size: sizeFor(laidOut, recipe, Boolean(options.deep), places.length),
      query: core.query,
      title: core.title,
      blocks: laidOut,
      sources: core.sources,
      asOf: null,
      partial: false,
    },
    subject,
    places,
  }
}

/** A reply in the first card's shape still lays out, as the layout its kind always had. */
function layoutFromKind(kind: unknown): CardLayout {
  if (kind === 'entity') return 'profile'
  if (kind === 'figure' || kind === 'news') return kind
  return 'answer'
}
