import { describe, expect, it } from 'vitest'
import { composeCard, readQuantity } from './compose'
import { blockOf, type ChartBlock, type TableBlock } from './schema'

const BRIEF = `Y Combinator has funded more than 5,000 companies and worked with over 7,000 founders. It accepts about 1% of applicants. More than 100 of its companies exceed $1 billion. Notable founders include Sam Altman of OpenAI, worth about $3.2 billion; Brian Chesky of Airbnb, worth $11.6 billion; Patrick Collison of Stripe, worth $17.5 billion; and John Collison of Stripe, worth $17.5 billion. Airbnb was founded in 2008 and Stripe in 2010.`

const context = { query: 'YC leaders and their net worth', brief: BRIEF, sources: [{ title: 'Forbes', url: 'https://www.forbes.com/yc' }] }

const roster = {
  show: true,
  layout: 'roster',
  title: "Y Combinator's top founders",
  subtitle: 'Leaders, companies and net worth',
  summary: 'Y Combinator has funded more than 5,000 companies, and its best-known founders are worth billions.',
  stats: [
    { value: '5,000+', label: 'Companies funded' },
    { value: '7,000', label: 'Founders' },
    { value: '1%', label: 'Acceptance rate' },
  ],
  facts: [{ label: 'Unicorns', value: 'More than 100 exceed $1 billion' }],
  table: {
    caption: 'Founders by net worth',
    columns: ['Founder', 'Company', 'Founded', 'Net worth'],
    rows: [
      ['Sam Altman', 'OpenAI', '', '$3.2 billion'],
      ['Brian Chesky', 'Airbnb', '2008', '$11.6 billion'],
      ['Patrick Collison', 'Stripe', '2010', '$17.5 billion'],
      ['John Collison', 'Stripe', '2010', '$17.5 billion'],
    ],
  },
  followups: ['Which YC company is worth the most?'],
}

describe('reading a cell as a quantity', () => {
  it('reads money, scales and percentages in base units', () => {
    expect(readQuantity('$17.5 billion')).toEqual({ value: 17_500_000_000, kind: 'USD', bound: false })
    expect(readQuantity('3.2B')).toEqual({ value: 3_200_000_000, kind: '', bound: false })
    expect(readQuantity('About 1%')).toEqual({ value: 1, kind: '%', bound: false })
    expect(readQuantity('More than 5,000')).toMatchObject({ value: 5000, bound: true })
    expect(readQuantity('5,000+')).toMatchObject({ value: 5000, bound: true })
  })

  it('leaves text, ranges and spaced single letters alone', () => {
    expect(readQuantity('Stripe (2010)')).toBeNull()
    expect(readQuantity('$10–12 billion')).toBeNull()
    expect(readQuantity('100 m')).toEqual({ value: 100, kind: 'm', bound: false })
  })
})

describe('composing a card for what the answer is', () => {
  it('lays a roster out as tiles, a ranked chart and its table, on the whole stage', () => {
    const composed = composeCard(roster, context)!
    const { card } = composed
    expect(card.recipe).toBe('ranking')
    expect(card.size).toBe('feature')

    const tiles = card.blocks.filter((block) => block.type === 'stat')
    expect(tiles.map((tile) => tile.slot)).toEqual(['kpis', 'kpis', 'kpis'])

    const table = blockOf(card, 'table') as TableBlock
    expect(table.rows).toHaveLength(4)
    expect(table.columns.map((column) => column.kind)).toEqual(['text', 'text', 'number', 'number'])
    expect(table.rows[2].cells[3]).toEqual({ text: '$17.5 billion', value: 17_500_000_000 })

    // The founding year sorts, but is never drawn as a size.
    const chart = blockOf(card, 'chart') as ChartBlock
    expect(chart.form).toBe('bar')
    expect(chart.title).toBe('Net worth')
    expect(chart.unit).toBe('billion USD')
    expect(chart.x[0]).toMatch(/Collison/)
    expect(chart.x[3]).toBe('Sam Altman')
    expect(chart.series[0].values).toEqual([17.5, 17.5, 11.6, 3.2])

    expect(blockOf(card, 'chips')?.items[0].ask).toBe('Which YC company is worth the most?')
  })

  it('drops a whole row that carries a number the brief never stated', () => {
    const invented = { ...roster, table: { ...roster.table, rows: [...roster.table.rows, ['Garry Tan', 'Initialized', '', '$9.9 billion']] } }
    const table = blockOf(composeCard(invented, context)!.card, 'table') as TableBlock
    expect(table.rows.map((row) => row.cells[0].text)).not.toContain('Garry Tan')
  })

  it('keeps a table whose unit is in the column heading rather than in every cell', () => {
    const brief = 'Everest stands 8,849 metres and was first climbed in 1953; K2 stands 8,611 metres, first climbed in 1954; Kangchenjunga stands 8,586 metres, first climbed in 1955.'
    const mountains = {
      show: true,
      layout: 'roster',
      title: 'Highest mountains',
      summary: 'Everest is the highest, then K2 and Kangchenjunga.',
      table: {
        columns: ['Mountain', 'Height (metres)', 'First climbed'],
        rows: [['Everest', '8,849', '1953'], ['K2', '8,611', '1954'], ['Kangchenjunga', '8,586', '1955']],
      },
    }
    const card = composeCard(mountains, { query: 'Highest mountains?', brief, sources: [] })!.card
    expect((blockOf(card, 'table') as TableBlock).rows).toHaveLength(3)
    expect((blockOf(card, 'chart') as ChartBlock).series[0].values).toEqual([8849, 8611, 8586])
  })

  it('draws no chart from bounds, and puts the bars in the table instead', () => {
    const bounded = {
      ...roster,
      table: { columns: ['Measure', 'Count'], rows: [['Companies', 'More than 5,000'], ['Founders', 'Over 7,000'], ['Unicorns', 'More than 100']] },
    }
    const card = composeCard(bounded, context)!.card
    expect(blockOf(card, 'chart')).toBeUndefined()
    expect((blockOf(card, 'table') as TableBlock).columns[1].visual).toBe('bar')
  })

  it('drops headline numbers nobody stated, and keeps a single one as the figure', () => {
    const card = composeCard({ ...roster, table: null, stats: [{ value: '$600 billion', label: 'Combined value' }, { value: '7,000', label: 'Founders' }] }, context)!.card
    const stats = card.blocks.filter((block) => block.type === 'stat')
    expect(stats).toHaveLength(1)
    expect(stats[0]).toMatchObject({ slot: 'figure', value: '7,000' })
  })

  it('sets a history on a timeline, and hands back places to pin', () => {
    const composed = composeCard(
      {
        show: true,
        layout: 'timeline',
        title: 'Stripe and Airbnb',
        summary: 'Airbnb was founded in 2008 and Stripe in 2010.',
        events: [
          { date: '2008', label: 'Airbnb founded', detail: '' },
          { date: '2010', label: 'Stripe founded', detail: '' },
          { date: '1999', label: 'Invented event', detail: '' },
        ],
        places: ['San Francisco', 'San Francisco', 'Dublin'],
        facts: [],
      },
      context,
    )!
    const timeline = blockOf(composed.card, 'timeline')!
    expect(timeline.slot).toBe('data')
    expect(timeline.events.map((event) => event.date)).toEqual(['2008', '2010'])
    expect(composed.places).toEqual(['San Francisco', 'Dublin'])
  })

  it('still reads a reply in the first card shape', () => {
    const card = composeCard({ show: true, kind: 'entity', title: 'Sam Altman', summary: 'Sam Altman leads OpenAI.', facts: [{ label: 'Company', value: 'OpenAI' }, { label: 'Worth', value: '$3.2 billion' }] }, context)!.card
    expect(card.recipe).toBe('profile')
    expect(card.size).toBe('standard')
  })

  it('declines when the model does', () => {
    expect(composeCard({ show: false }, context)).toBeNull()
  })
})
