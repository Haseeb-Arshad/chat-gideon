import { describe, expect, it } from 'vitest'
import { grounded, groundedUnder, knownNumbers } from './ground'

describe('quantity grounding', () => {
  it.each([
    ['-5°C', '5°C'], ['5°C', '-5°C'], ['−5°C', '+5°C'],
    ['$5 million', '$5 billion'], ['$5 million', '$5'],
    ['5 kg', '5 mg'], ['17°C', '17°F'], ['5%', '5'],
    ['$5', '€5'], ['700K vectors per second', '700K tokens per second'],
    ['700K vectors per second', '700K vectors per minute'],
  ])('rejects a changed quantity: %s -> %s', (source, candidate) => {
    expect(grounded(candidate, knownNumbers(source))).toBe(false)
  })

  it.each([
    ['−5°C', '-5°C'], ['$67,420.50', '$67,420'],
    ['700K vectors per second', '700 thousand vectors/s'],
    ['1\u202f879 people', '1,879 people'], ['1879–1955', '1879–1955'],
    ['2026-09-17', '2026-09-17'], ['5 percent', '5%'],
  ])('retains supported formatting and rounding: %s -> %s', (source, candidate) => {
    expect(grounded(candidate, knownNumbers(source))).toBe(true)
  })
})

describe('a number under a column heading', () => {
  it.each([
    ['8,849 metres', 'Height (metres)', '8,849'],
    ['8,849 metres', 'Height (m)', '8,849'],
    ['worth $65 billion', 'Valuation ($ billion)', '65'],
    ['worth $65 billion', 'Valuation (USD billions)', '65'],
    ['worth $65 billion', 'Valuation (US$bn)', '65'],
    ['worth $65 billion', 'Valuation (billions)', '$65'],
    ['worth 65 billion USD', 'Valuation (USD billions)', '65'],
    ['a population of 1.4 million', 'Population (m)', '1.4'],
    ['a rate of 12%', 'Share (%)', '12'],
    ['8,849 metres', 'First climbed', '8,849 metres'],
  ])('counts the unit the heading gives it: %s, under "%s", %s', (source, heading, cell) => {
    expect(groundedUnder(cell, heading, knownNumbers(source))).toBe(true)
  })

  it.each([
    ['8,849 metres', 'Height (feet)', '8,849'],
    ['8,849 metres', 'Distance (km)', '8,849'],
    ['8,849 metres', 'Height', '8,849'],
    ['8,849 metres', 'Height (metres)', '9,000'],
    ['8,849 metres', 'Height (metres)', '8,849 km'],
    ['worth $65 billion', 'Valuation ($ million)', '65'],
    ['worth $65 billion', 'Valuation (EUR billions)', '65'],
    ['worth $65 billion', 'Valuation (billions)', '€65'],
    ['worth $65 million', 'Valuation (USD billions)', '65'],
  ])('still rejects what the source did not say: %s, under "%s", %s', (source, heading, cell) => {
    expect(groundedUnder(cell, heading, knownNumbers(source))).toBe(false)
  })
})
