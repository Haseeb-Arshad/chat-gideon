import { describe, expect, it } from 'vitest'
import { applyPatch } from './patch'
import { readCard } from './read'
import type { Block, CardV2, GroupBlock } from './schema'

/**
 * Artifacts nested in artifacts, read off the wire. A group keeps its children's
 * types, leaves out pictures, refuses to nest past two levels, and collapses to
 * its only child. A chart with nothing to draw is fitted before it is shown.
 */

const headline = { id: 'h', type: 'headline', title: 'Title' }
const stat = (id: string, value = '3') => ({ id, type: 'stat', value, label: `Label ${id}` })

function blocksOf(...blocks: unknown[]): Block[] {
  return (
    readCard({
      schema: 2,
      recipe: 'compare',
      size: 'wide',
      query: 'q',
      title: 'Title',
      blocks: [headline, ...blocks],
      sources: [{ title: 'Source', url: 'https://a.example' }],
      asOf: null,
      partial: false,
    })?.blocks.slice(1) ?? []
  )
}

/** The deepest run of groups inside a block, the block itself counting as one. */
function groupDepth(block: Block): number {
  if (block.type !== 'group') return 0
  return 1 + Math.max(0, ...block.children.map(groupDepth))
}

describe('nesting artifacts', () => {
  it('keeps a row of artifacts with their own types, in order', () => {
    const tableBlock = {
      id: 'table',
      type: 'table',
      columns: [{ key: 'c0', label: 'Name', kind: 'text' }, { key: 'c1', label: 'Value', kind: 'number' }],
      rows: [
        { id: 'r0', cells: [{ text: 'A' }, { text: '1', value: 1 }] },
        { id: 'r1', cells: [{ text: 'B' }, { text: '2', value: 2 }] },
      ],
    }
    const [group] = blocksOf({ id: 'row', type: 'group', layout: 'row', children: [stat('a'), tableBlock] }) as GroupBlock[]
    expect(group).toMatchObject({ type: 'group', id: 'row', layout: 'row' })
    expect(group.children.map((child) => child.type)).toEqual(['stat', 'table'])
  })

  it('reads a group that is not told its layout as a column', () => {
    const [group] = blocksOf({ id: 'g', type: 'group', layout: 'sideways', children: [stat('a'), stat('b')] }) as GroupBlock[]
    expect(group.layout).toBe('column')
  })

  it('refuses a group nested past two levels, and keeps everything above it', () => {
    const deep = { id: 'a', type: 'group', layout: 'row', children: [stat('s1'), { id: 'b', type: 'group', layout: 'row', children: [stat('s2'), { id: 'c', type: 'group', layout: 'row', children: [stat('s3')] }] }] }
    const [outer] = blocksOf(deep) as GroupBlock[]
    expect(groupDepth(outer)).toBeLessThanOrEqual(2)
    const ids = JSON.stringify(outer)
    expect(ids).toContain('"s1"')
    expect(ids).toContain('"s2"')
    expect(ids).not.toContain('"s3"')
  })

  it('collapses a group that holds one artifact into that artifact, in the group\'s slot', () => {
    const [only] = blocksOf({ id: 'g', slot: 'aside', type: 'group', layout: 'row', children: [stat('lone')] })
    expect(only).toMatchObject({ type: 'stat', id: 'lone', slot: 'aside' })
  })

  it('drops a group with nothing readable in it', () => {
    expect(blocksOf({ id: 'g', type: 'group', layout: 'row', children: [{ type: 'stat', value: '' }] })).toEqual([])
  })

  it('leaves pictures out of a group, since the card lays its own picture out', () => {
    const [group] = blocksOf({ id: 'g', type: 'group', layout: 'row', children: [stat('a'), { id: 'pic', type: 'media', image: { url: 'https://a.example/x.jpg', alt: 'x', credit: 'x' } }, stat('b')] }) as GroupBlock[]
    expect(group.children.map((child) => child.id)).toEqual(['a', 'b'])
  })

  it('refuses a block whose id is already used anywhere on the card, nested or not', () => {
    // The second 'dup' is refused, so the group is left with one child and collapses into it.
    const blocks = blocksOf(stat('dup'), { id: 'g', type: 'group', layout: 'row', children: [stat('dup'), stat('other')] })
    expect(blocks.map((block) => block.id)).toEqual(['dup', 'other'])
    expect(blocks[1]).toMatchObject({ type: 'stat', slot: 'body' })
  })

  it('degrades a chart with nothing to draw inside a group, and drops the group if that leaves nothing', () => {
    const empty = { id: 'chart', type: 'chart', form: 'column', title: 'Things', x: ['A', 'B'], series: [{ key: 'v', label: 'Value', values: [null, null] }] }
    const blocks = blocksOf({ id: 'g', type: 'group', layout: 'row', children: [empty, stat('kept')] })
    expect(blocks).toMatchObject([{ type: 'stat', id: 'kept' }])
    expect(blocksOf({ id: 'g2', type: 'group', layout: 'row', children: [empty] })).toEqual([])
  })
})

describe('patching a card', () => {
  it('takes away the old block when its replacement has nothing left to show', () => {
    const card: CardV2 = {
      schema: 2,
      recipe: 'compare',
      size: 'wide',
      query: 'q',
      title: 'T',
      blocks: [{ id: 'h', slot: 'head', type: 'headline', title: 'T' }, { id: 'c', slot: 'data', type: 'stat', value: '1', label: 'Old' }],
      sources: [],
      asOf: null,
      partial: true,
    }
    const empty = { id: 'c', slot: 'data', type: 'chart' as const, form: 'column' as const, title: 'New', x: ['A', 'B'], series: [{ key: 'v', label: 'V', values: [null, null] }] }
    const next = applyPatch(card, { blocks: [empty], drop: [], partial: false })
    expect(next.blocks.map((block) => block.id)).toEqual(['h'])
  })
})
