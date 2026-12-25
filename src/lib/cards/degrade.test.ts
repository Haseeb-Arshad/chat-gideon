import { describe, expect, it } from 'vitest'
import { chartAsProse, chartAsStat, chartAsTable, collapseGroup, degradeChart, fitBlock, fitBlocks, leaves } from './degrade'
import type { ChartBlock, ChartForm, GroupBlock, StatBlock, TableBlock, Block } from './schema'

/** A small line chart with a gap in the middle year. */
function chart(over: Partial<ChartBlock> = {}): ChartBlock {
  return {
    id: 'chart',
    slot: 'data',
    type: 'chart',
    form: 'line',
    title: 'Passengers a year',
    unit: 'millions',
    xLabel: 'Year',
    x: ['2019', '2020', '2021'],
    positions: [2019, 2020, 2021],
    series: [{ key: 'pax', label: 'Passengers', values: [4.6, null, 2.1] }],
    ...over,
  }
}

describe('degrading a chart', () => {
  it('turns a chart into one table that keeps every number and marks the gap', () => {
    const table = chartAsTable(chart()) as TableBlock
    expect(table).toMatchObject({ type: 'table', id: 'chart', slot: 'data', caption: 'Passengers a year' })
    expect(table.columns.map((column) => column.label)).toEqual(['Year', 'Passengers'])
    expect(table.columns[1]).toMatchObject({ kind: 'number', unit: 'millions' })
    expect(table.rows.map((row) => row.cells.map((cell) => cell.text))).toEqual([
      ['2019', '4.6'],
      ['2020', '—'],
      ['2021', '2.1'],
    ])
    expect(table.rows[2].cells[1].value).toBe(2.1)
    expect(table.rows[1].cells[1].value).toBeUndefined()
  })

  it('turns a heatmap on its side, one row per series', () => {
    const table = chartAsTable(
      chart({
        form: 'heatmap',
        xLabel: undefined,
        yLabel: 'Route',
        x: ['Mon', 'Tue'],
        series: [
          { key: 'n', label: 'North', values: [1, 2] },
          { key: 's', label: 'South', values: [3, null] },
        ],
      }),
    ) as TableBlock
    expect(table.columns.map((column) => column.label)).toEqual(['Route', 'Mon', 'Tue'])
    expect(table.rows.map((row) => row.cells.map((cell) => cell.text))).toEqual([
      ['North', '1', '2'],
      ['South', '3', '—'],
    ])
  })

  it('keeps a single number as a stat, with its unit and where it was', () => {
    const only = chart({ series: [{ key: 'pax', label: 'Passengers', values: [null, null, 2.1] }] })
    expect(chartAsTable(only)).toBeNull()
    expect(chartAsStat(only) as StatBlock).toMatchObject({ type: 'stat', value: '2.1 millions', label: 'Passengers a year, 2021' })
  })

  it('says a chart in words from its values when it has no summary', () => {
    const block = chartAsProse(chart())
    expect(block?.paragraphs).toEqual(['Passengers a year: Passengers 4.6 millions at 2019, 2.1 millions at 2021, highest 4.6 millions at 2019.'])
  })

  it('uses the chart summary when one is given', () => {
    expect(chartAsProse(chart({ summary: 'Traffic fell after 2019.' }))?.paragraphs).toEqual(['Traffic fell after 2019.'])
  })

  it('keeps an advanced form out of a table, and says it only when it has a summary', () => {
    const treemap = chart({ form: 'treemap' as ChartForm })
    expect(chartAsTable(treemap)).toBeNull()
    expect(chartAsProse(treemap)).toBeNull()
    expect(chartAsProse({ ...treemap, summary: 'Spending by sector.' })?.paragraphs).toEqual(['Spending by sector.'])
  })

  it('walks down the ladder by room: a table when there is room, a sentence in a glance card', () => {
    expect(degradeChart(chart(), 'standard')?.type).toBe('table')
    expect(degradeChart(chart(), 'glance')?.type).toBe('prose')
    expect(degradeChart(chart({ series: [{ key: 'pax', label: 'P', values: [null, null, 2.1] }] }), 'glance')?.type).toBe('stat')
  })

  it('drops a chart that has nothing left to say', () => {
    const empty = chart({ series: [{ key: 'pax', label: 'Passengers', values: [null, null, null] }] })
    expect(degradeChart(empty, 'wide')).toBeNull()
  })
})

describe('fitting blocks to a card', () => {
  it('leaves a drawable chart alone where there is room for it', () => {
    const block = chart()
    expect(fitBlock(block, 'wide')).toBe(block)
  })

  it('degrades a chart with nothing to draw, and a chart in a glance card', () => {
    const empty = chart({ series: [{ key: 'pax', label: 'Passengers', values: [null, null, null] }] })
    expect(fitBlock(empty, 'wide')).toBeNull()
    expect(fitBlock(chart(), 'glance')?.type).toBe('prose')
  })

  it('fits the children of a group and collapses it when one is left', () => {
    const empty = chart({ id: 'gone', series: [{ key: 'pax', label: 'Passengers', values: [null, null, null] }] })
    const table = chartAsTable(chart({ id: 'kept' })) as TableBlock
    const group: GroupBlock = { id: 'panel', slot: 'aside', type: 'group', layout: 'row', children: [empty, table] }
    const fitted = fitBlock(group, 'wide')
    expect(fitted).toMatchObject({ type: 'table', id: 'kept', slot: 'aside' })
  })

  it('fits every block in a card and drops what cannot be shown', () => {
    const empty = chart({ id: 'gone', series: [{ key: 'pax', label: 'Passengers', values: [null, null, null] }] })
    const blocks: Block[] = [{ id: 'h', slot: 'head', type: 'headline', title: 'T' }, empty]
    expect(fitBlocks(blocks, 'wide').map((block) => block.id)).toEqual(['h'])
  })
})

describe('opening groups out', () => {
  it('lists every block, however deep it is nested', () => {
    const stat = (id: string): Block => ({ id, slot: 'body', type: 'stat', value: '1', label: id })
    const inner: GroupBlock = { id: 'inner', slot: 'body', type: 'group', layout: 'column', children: [stat('c'), stat('d')] }
    const outer: GroupBlock = { id: 'outer', slot: 'body', type: 'group', layout: 'row', children: [stat('b'), inner] }
    expect(leaves([stat('a'), outer]).map((block) => block.id)).toEqual(['a', 'b', 'c', 'd'])
  })
})

describe('collapsing a group', () => {
  const child: Block = { id: 'stat', slot: 'figure', type: 'stat', value: '3', label: 'Things' }

  it('is its only child, in its own slot, when it holds one', () => {
    expect(collapseGroup({ id: 'g', slot: 'aside', type: 'group', layout: 'column', children: [child] })).toEqual({ ...child, slot: 'aside' })
  })

  it('is nothing when it holds no child', () => {
    expect(collapseGroup({ id: 'g', slot: 'aside', type: 'group', layout: 'column', children: [] })).toBeNull()
  })

  it('stays a group when it holds two', () => {
    const group: GroupBlock = { id: 'g', slot: 'aside', type: 'group', layout: 'row', children: [child, { ...child, id: 'other' }] }
    expect(collapseGroup(group)).toBe(group)
  })
})
