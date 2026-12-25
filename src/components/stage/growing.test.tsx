// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Block, CardSize, CardV2 } from '../../lib/cards/schema'
import { Stage } from './Stage'

vi.mock('@posthog/react', () => ({ usePostHog: () => ({ capture: vi.fn() }) }))
afterEach(cleanup)

/**
 * A card that is still being written, as a person watches it: what has risen
 * stays up, and what arrives later does not wait behind it.
 */

const headline: Block = { id: 'headline', slot: 'head', type: 'headline', title: 'Einstein' }
const figure: Block = { id: 'stat', slot: 'figure', type: 'stat', value: '1921', label: 'Nobel Prize' }
const summary: Block = { id: 'summary', slot: 'summary', type: 'prose', paragraphs: ['A physicist.'] }
const steps: Block = { id: 'steps', slot: 'data', type: 'steps', items: ['Born', 'Moved', 'Died'] }
const timeline: Block = { id: 'timeline', slot: 'data', type: 'timeline', events: [{ id: 'e0', date: '1879', label: 'Born' }, { id: 'e1', date: '1955', label: 'Died' }] }

function card(size: CardSize, blocks: Block[]): CardV2 {
  return { schema: 2, recipe: 'profile', size, query: 'q', title: 'Einstein', blocks, sources: [], asOf: null, partial: true }
}

function stage(value: CardV2) {
  const entries = [{ id: 'a', query: 'q', hint: 'web' as const, card: value, leaving: false }]
  return <Stage entries={entries} frontId="a" tucking={false} spoken="" onFocus={() => undefined} onTuck={() => undefined} />
}

const delayOf = (element: Element | null) => (element as HTMLElement | null)?.style.getPropertyValue('--i')

describe('a card growing on the stage', () => {
  it('does not raise again what a wider layout wraps, nor what a second view moves into a panel', () => {
    const view = render(stage(card('standard', [headline, figure, summary, steps])))
    expect(view.container.querySelector('.card-lead')).toBeNull()

    view.rerender(stage(card('wide', [headline, figure, summary, steps, timeline])))
    expect(view.container.querySelector('.card-lead')?.getAttribute('data-risen')).toBe('true')
    const [held, arrived] = view.container.querySelectorAll('.card-panel')
    expect(held.getAttribute('data-risen')).toBe('true')
    expect(arrived.getAttribute('data-risen')).toBeNull()
  })

  it('raises a late piece at once rather than behind everything above it', () => {
    const view = render(stage(card('standard', [headline, figure, summary])))
    view.rerender(stage(card('standard', [headline, figure, summary, steps])))
    expect(delayOf(view.container.querySelector('.card-steps'))).toBe('0')
  })

  it('raises the whole of a card that arrives at once in its order', () => {
    const view = render(stage(card('standard', [headline, summary, steps])))
    expect(delayOf(view.container.querySelector('.card-summary'))).toBe('1')
    expect(delayOf(view.container.querySelector('.card-steps'))).toBe('2')
  })
})
