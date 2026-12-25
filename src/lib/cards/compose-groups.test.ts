import { describe, expect, it } from 'vitest'
import { composeCard } from './compose'
import { readCard } from './read'
import type { GroupBlock } from './schema'

/**
 * The model can say which of a card's pieces belong together. It only names
 * them: the pieces are the card's own, already checked, so nesting can change
 * where a number sits but never add one the brief did not state.
 */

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
  ],
  facts: [{ label: 'Unicorns', value: 'More than 100 exceed $1 billion' }],
  table: {
    caption: 'Founders by net worth',
    columns: ['Founder', 'Company', 'Net worth'],
    rows: [
      ['Sam Altman', 'OpenAI', '$3.2 billion'],
      ['Brian Chesky', 'Airbnb', '$11.6 billion'],
      ['Patrick Collison', 'Stripe', '$17.5 billion'],
    ],
  },
  followups: ['Which YC company is worth the most?'],
}

/** The same roster with no number column, so nothing honest can be charted. */
const textOnly = {
  ...roster,
  table: {
    caption: 'Founders and companies',
    columns: ['Founder', 'Company'],
    rows: [
      ['Sam Altman', 'OpenAI'],
      ['Brian Chesky', 'Airbnb'],
    ],
  },
}

const ids = (raw: unknown) => composeCard(raw, context)!.card.blocks.map((block) => block.id)
const groupsIn = (raw: unknown) => composeCard(raw, context)!.card.blocks.filter((block): block is GroupBlock => block.type === 'group')

describe('nesting a composed card\'s pieces', () => {
  it('sets the chart beside its table as one group, where the chart was', () => {
    const composed = composeCard({ ...roster, groups: [{ layout: 'row', members: ['chart', 'table'] }] }, context)!
    const [group] = groupsIn({ ...roster, groups: [{ layout: 'row', members: ['chart', 'table'] }] })
    expect(group).toMatchObject({ type: 'group', layout: 'row' })
    expect(group.children.map((child) => child.type)).toEqual(['chart', 'table'])
    const order = composed.card.blocks.map((block) => block.id)
    expect(order.indexOf(group.id)).toBe(order.indexOf('summary') + 1)
    expect(order).not.toContain('chart')
    expect(order).not.toContain('table')
    // Nested pieces still take their room: a chart and a table are still two views of data.
    expect(composed.card.size).toBe('feature')
  })

  it('keeps the order the model gave inside the group, and the group at the first piece\'s place', () => {
    const [group] = groupsIn({ ...roster, groups: [{ layout: 'column', members: ['table', 'chart'] }] })
    expect(group.layout).toBe('column')
    expect(group.children.map((child) => child.id)).toEqual(['table', 'chart'])
  })

  it('reads any layout but column as a row', () => {
    const [group] = groupsIn({ ...roster, groups: [{ layout: 'diagonal', members: ['chart', 'table'] }] })
    expect(group.layout).toBe('row')
  })

  it('leaves the table alone when the chart could not honestly be drawn', () => {
    const flat = ids(textOnly)
    expect(flat).not.toContain('chart')
    expect(ids({ ...textOnly, groups: [{ layout: 'row', members: ['chart', 'table'] }] })).toEqual(flat)
  })

  it('uses a piece in one group at most, and drops a group that falls below two pieces', () => {
    const groups = groupsIn({
      ...roster,
      groups: [
        { layout: 'row', members: ['chart', 'table'] },
        { layout: 'row', members: ['table', 'steps'] },
      ],
    })
    expect(groups).toHaveLength(1)
    expect(groups[0].children.map((child) => child.id)).toEqual(['chart', 'table'])
  })

  it('nests only the card\'s own data pieces, never its headline or summary', () => {
    expect(groupsIn({ ...roster, groups: [{ layout: 'row', members: ['headline', 'table'] }, { layout: 'row', members: ['summary', 'facts'] }] })).toEqual([])
  })

  it('ignores a groups field that is not a list of named pieces', () => {
    const flat = ids(roster)
    for (const groups of ['row', 5, null, [null, 5, 'x'], [{ members: 'chart' }], [{ layout: 'row', members: [1, 2] }]]) {
      expect(ids({ ...roster, groups })).toEqual(flat)
    }
  })

  it('reaches the screen intact: the reader keeps the group and both artifacts in it', () => {
    const { card } = composeCard({ ...roster, groups: [{ layout: 'row', members: ['chart', 'table'] }] }, context)!
    const read = readCard(JSON.parse(JSON.stringify(card)))!
    const group = read.blocks.find((block): block is GroupBlock => block.type === 'group')
    expect(group?.children.map((child) => child.type)).toEqual(['chart', 'table'])
  })
})
