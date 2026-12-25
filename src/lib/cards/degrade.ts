/**
 * Artifacts that degrade into simpler ones, and artifacts nested in artifacts.
 *
 * A card is a list of blocks, and a block can be more than its card has room
 * for, or more than its data supports. Two rules follow from that.
 *
 * Degrade. A chart with nothing to draw is not a chart, and a chart in a glance
 * card has no room for a plot. When the numbers it was drawn from are still in
 * hand, it becomes one simpler artifact that carries the same numbers: its table,
 * else a single stat, else a sentence about it. A block that has nothing left to
 * say is dropped, rather than shown empty.
 *
 * Nest. A group is a row or a column of blocks that keep their own types, so a
 * chart can sit beside its table inside one panel. Groups nest two levels deep
 * (the reader enforces that). A group with one child is that child, taking the
 * group's place, and a group with none is nothing: an artifact that holds one
 * artifact is the artifact.
 *
 * Everything here is pure and shared by the server, which reads cards, and the
 * browser, which draws them, so both fit a card the same way.
 */

import type { Block, CardSize, ChartBlock, ChartForm, GroupBlock, ProseBlock, StatBlock, TableBlock, TableCell, TableColumn, TableRow } from './schema'

/** How many groups may be nested, one inside another, before a group is refused. */
export const MAX_NEST_DEPTH = 2
export const MAX_GROUP_CHILDREN = 6
/** The reader's own table limits, so a degraded table is one the reader would have accepted. */
export const MAX_TABLE_ROWS = 400
export const MAX_TABLE_COLUMNS = 16

/**
 * Forms plotted one value per position, so their numbers can be read back out
 * as a table. The advanced forms carry their own analysis and do not degrade to
 * a table: they degrade to a sentence, or are dropped.
 */
const TABULAR: readonly ChartForm[] = ['line', 'area', 'column', 'bar', 'range', 'scatter', 'histogram', 'heatmap']

const plain = (value: number): string => String(Number(value.toFixed(3)))
const present = (value: number | null): value is number => value !== null && Number.isFinite(value)

/** Every value a chart holds that is a number. A gap is not a value. */
function valuesOf(chart: ChartBlock): Array<{ value: number; series: string; at: string }> {
  return chart.series.flatMap((series) =>
    series.values.flatMap((value, index) => (present(value) ? [{ value, series: series.label, at: chart.x[index] ?? '' }] : [])),
  )
}

/** Whether a chart has at least one number to draw. */
export function drawable(chart: ChartBlock): boolean {
  return valuesOf(chart).length > 0
}

/**
 * The chart as one table, every number in it: a row per position and a column
 * per series, or, for a heatmap, a row per series and a column per position.
 * Two numbers at least are needed, since one is a stat rather than a table.
 */
export function chartAsTable(chart: ChartBlock): TableBlock | null {
  if (!TABULAR.includes(chart.form) || valuesOf(chart).length < 2) return null
  const unit = chart.unit ? { unit: chart.unit } : {}
  const cell = (value: number | null): TableCell => (present(value) ? { text: plain(value), value } : { text: '—' })
  const seriesName = (label: string) => label || chart.title

  let columns: TableColumn[]
  let rows: TableRow[]
  if (chart.form === 'heatmap') {
    columns = [
      { key: 'c0', label: chart.yLabel || 'Item', kind: 'text' },
      ...chart.x.map((label, index): TableColumn => ({ key: `c${index + 1}`, label, kind: 'number', ...unit })),
    ]
    rows = chart.series.map((series, index) => ({ id: `r${index}`, cells: [{ text: seriesName(series.label) }, ...series.values.map(cell)] }))
  } else {
    columns = [
      { key: 'c0', label: chart.xLabel || 'Item', kind: 'text' },
      ...chart.series.map((series, index): TableColumn => ({ key: `c${index + 1}`, label: seriesName(series.label), kind: 'number', ...unit })),
    ]
    rows = chart.x.map((label, index) => ({ id: `r${index}`, cells: [{ text: label }, ...chart.series.map((series) => cell(series.values[index] ?? null))] }))
  }
  if (columns.length > MAX_TABLE_COLUMNS || rows.length > MAX_TABLE_ROWS) return null
  return {
    id: chart.id,
    slot: chart.slot,
    type: 'table',
    columns,
    rows,
    caption: chart.title,
    ...(chart.cite ? { cite: chart.cite } : {}),
  }
}

/** The chart's one number, when it has exactly one: a single value is a stat, not a plot. */
export function chartAsStat(chart: ChartBlock): StatBlock | null {
  const points = valuesOf(chart)
  if (points.length !== 1) return null
  const [point] = points
  const shown = chart.unit ? `${plain(point.value)} ${chart.unit}` : plain(point.value)
  return {
    id: chart.id,
    slot: chart.slot,
    type: 'stat',
    value: shown,
    label: point.at ? `${chart.title}, ${point.at}` : chart.title,
    ...(chart.cite ? { cite: chart.cite } : {}),
  }
}

/**
 * The chart in words: its summary when it has one, else the first, last and
 * highest value of each series, said plainly. Only tabular forms are worked out
 * from their numbers; an advanced form without a summary has nothing safe to say.
 */
export function chartAsProse(chart: ChartBlock): ProseBlock | null {
  const summary = chart.summary?.trim()
  let paragraph = summary ?? ''
  if (!paragraph && TABULAR.includes(chart.form)) {
    const say = (value: number) => (chart.unit ? `${plain(value)} ${chart.unit}` : plain(value))
    const lines = chart.series.flatMap((series) => {
      const points = valuesOf({ ...chart, series: [series] })
      if (!points.length) return []
      const first = points[0]
      const last = points[points.length - 1]
      const high = points.reduce((best, point) => (point.value > best.value ? point : best))
      return [`${series.label || chart.title} ${say(first.value)} at ${first.at}, ${say(last.value)} at ${last.at}, highest ${say(high.value)} at ${high.at}`]
    })
    paragraph = lines.length ? `${chart.title}: ${lines.join('; ')}.` : ''
  }
  if (!paragraph) return null
  return { id: chart.id, slot: chart.slot, type: 'prose', paragraphs: [paragraph], ...(chart.cite ? { cite: chart.cite } : {}) }
}

/**
 * The richest honest form a chart takes in the room its card has: a table, else
 * a stat, else a sentence. A glance card has no room for a table, so it goes
 * straight to the number or the sentence. Null when nothing is left to show.
 */
export function degradeChart(chart: ChartBlock, room: CardSize): Block | null {
  const rungs = room === 'glance' ? [chartAsStat, chartAsProse] : [chartAsTable, chartAsStat, chartAsProse]
  for (const rung of rungs) {
    const block = rung(chart)
    if (block) return block
  }
  return null
}

/**
 * A group with one child becomes that child, in the group's slot. With none, it
 * is nothing. Anything else stays a group.
 */
export function collapseGroup(group: GroupBlock): Block | null {
  if (group.children.length === 0) return null
  if (group.children.length === 1) return { ...group.children[0], slot: group.slot }
  return group
}

/**
 * Fits one block to the room its card has. A chart with nothing to draw, or one
 * in a glance card, degrades; a group fits its children and collapses if that
 * leaves one or none. Everything else is already what it should be.
 */
export function fitBlock(block: Block, room: CardSize): Block | null {
  if (block.type === 'chart') return drawable(block) && room !== 'glance' ? block : degradeChart(block, room)
  if (block.type === 'group') return collapseGroup({ ...block, children: fitBlocks(block.children, room) })
  return block
}

/** Every block in a list with its groups opened out, however deep they nest. */
export function leaves(blocks: Block[]): Block[] {
  return blocks.flatMap((block) => (block.type === 'group' ? leaves(block.children) : [block]))
}

/** Fits every block in a card, dropping whatever has nothing left to show. */
export function fitBlocks(blocks: Block[], room: CardSize): Block[] {
  return blocks.flatMap((block) => {
    const fitted = fitBlock(block, room)
    return fitted ? [fitted] : []
  })
}
