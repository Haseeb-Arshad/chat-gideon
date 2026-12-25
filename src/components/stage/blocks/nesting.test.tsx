// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CardV2 } from '../../../lib/cards/schema'
import { Stage } from '../Stage'

vi.mock('@posthog/react', () => ({ usePostHog: () => ({ capture: vi.fn() }) }))
afterEach(cleanup)

/**
 * Artifacts nested in one another, as a person sees them: a row keeps its
 * children side by side, and a group inside a group is drawn inside its parent.
 */

function card(blocks: CardV2['blocks']): CardV2 {
  return {
    schema: 2,
    recipe: 'compare',
    size: 'wide',
    query: 'q',
    title: 'Cities',
    blocks: [{ id: 'headline', slot: 'head', type: 'headline', title: 'Cities' }, ...blocks],
    sources: [],
    asOf: null,
    partial: false,
  }
}

function stage(value: CardV2) {
  const entries = [{ id: 'a', query: 'q', hint: 'web' as const, card: value, leaving: false }]
  return render(<Stage entries={entries} frontId="a" tucking={false} spoken="" onFocus={() => undefined} onTuck={() => undefined} />)
}

const stat = (id: string, value: string) => ({ id, slot: 'body', type: 'stat' as const, value, label: `Label ${id}` })
const table = {
  id: 't',
  slot: 'body',
  type: 'table' as const,
  columns: [
    { key: 'city', label: 'City', kind: 'text' as const },
    { key: 'people', label: 'Population', kind: 'number' as const, unit: 'thousands' },
  ],
  rows: [
    { id: 'porto', cells: [{ text: 'Porto' }, { text: '232', value: 232 }] },
    { id: 'faro', cells: [{ text: 'Faro' }, { text: '64', value: 64 }] },
  ],
}

describe('nested artifacts', () => {
  it('draws a row of artifacts side by side, each with its own type', () => {
    const view = stage(card([{ id: 'row', slot: 'body', type: 'group', layout: 'row', children: [stat('one', '12'), table] }]))
    const group = view.container.querySelector('.card-group')
    expect(group?.getAttribute('data-layout')).toBe('row')
    expect(group?.querySelector('table.card-table')).not.toBeNull()
    expect(group?.textContent).toContain('Label one')
    expect(group?.textContent).toContain('Porto')
  })

  it('draws a group inside a group inside its parent', () => {
    const inner = { id: 'inner', slot: 'body', type: 'group' as const, layout: 'column' as const, children: [stat('deep', '7'), table] }
    const view = stage(card([{ id: 'outer', slot: 'body', type: 'group', layout: 'row', children: [stat('shallow', '5'), inner] }]))
    const groups = view.container.querySelectorAll('.card-group')
    expect(groups.length).toBe(2)
    expect(groups[0].contains(groups[1])).toBe(true)
    expect(groups[1].getAttribute('data-layout')).toBe('column')
    expect(groups[1].textContent).toContain('Label deep')
  })
})
