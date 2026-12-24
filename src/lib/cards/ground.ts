/**
 * The rules that keep a card honest, shared by every kind of card.
 *
 * A card is the one place in the interface where words are shown as fact
 * rather than spoken as conversation, so nothing a card carries is trusted as
 * it arrives: text is cleaned and clipped, and a number no source stated is
 * treated as invented. These began inside the first card parser and are used by
 * everything that builds a card now.
 */

/**
 * Plain text, clipped at a word.
 *
 * Only markdown's emphasis and heading marks are removed, not the characters
 * themselves: "C#" and "snake_case" are names, and `**` never is.
 */
export function cleanText(value: unknown, limit: number): string {
  if (typeof value !== 'string') return ''
  const text = value
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/^#+\s*/, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (text.length <= limit) return text
  const cut = text.slice(0, limit - 1)
  const space = cut.lastIndexOf(' ')
  return `${(space > limit * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, '')}…`
}

/** Numeric extraction retained for callers that only need to detect figures. */
export function numbersIn(text: string): string[] {
  return quantities(text).map((quantity) => quantity.number)
}

interface Quantity { number: string; scale: string; unit: string; currency: string }
const UNIT = /^(%|percent\b|percentage points?\b|°\s*[CF]|celsius\b|fahrenheit\b|km\/h\b|mph\b|km\b|kilomet(?:er|re)s?\b|miles?\b|met(?:er|re)s?\b|cm\b|mm\b|kg\b|mg\b|grams?\b|g\b|lbs?\b|pounds?\b|ms\b|milliseconds?\b|seconds?\b|minutes?\b|hours?\b|days?\b|years?\b|watts?\b|kWh\b|MW\b|GB\b|MB\b|bytes?\b|tokens?\b|vectors?\b|people\b|persons?\b|USD\b|EUR\b|GBP\b)/i

function quantities(text: string): Quantity[] {
  const result: Quantity[] = []
  const pattern = /([+\-−]?)\s*([$€£]?)\s*([+\-−]?)((?:\d[\d,\u00a0\u202f]*)(?:\.\d+)?)/g
  for (const match of text.matchAll(pattern)) {
    let sign = match[1] || match[3]
    // A hyphen between digits is a range/date separator, not a negative sign.
    if (sign === '-' && /\d$/.test(text.slice(0, match.index).trimEnd())) sign = ''
    const number = (sign === '−' ? '-' : sign) + match[4].replace(/[,\u00a0\u202f]/g, '')
    let rest = text.slice(match.index! + match[0].length).trimStart()
    const scaleMatch = rest.match(/^(thousand|million|billion|trillion|[kmbt])\b/i)
    const scales: Record<string, string> = { k: 'thousand', m: 'million', b: 'billion', t: 'trillion' }
    const rawScale = scaleMatch?.[0].toLowerCase() ?? ''
    const scale = scales[rawScale] ?? rawScale
    if (scaleMatch) rest = rest.slice(scaleMatch[0].length).trimStart()
    let unit = rest.match(UNIT)?.[0].toLowerCase().replace(/\s+/g, '') ?? ''
    const aliases: Record<string, string> = { percent: '%', celsius: '°c', fahrenheit: '°f', kilometres: 'km', kilometers: 'km', kilometre: 'km', kilometer: 'km', metres: 'm', meters: 'm', metre: 'm', meter: 'm' }
    unit = aliases[unit] ?? unit.replace(/s$/, '')
    if (unit && /^(?:tokens?|vectors?)$/.test(unit)) {
      const rate = rest.match(/^(?:tokens?|vectors?)\s*(?:\/|per\s+)\s*(second|s|minute|hour)\b/i)
      if (rate) unit += '/' + (rate[1].toLowerCase() === 'second' ? 's' : rate[1].toLowerCase())
    }
    result.push({ number, scale, unit, currency: match[2] })
  }
  return result
}

function quantityKey(quantity: Quantity): string {
  return JSON.stringify([quantity.number, quantity.scale, quantity.unit, quantity.currency])
}

/** Rounding may drop a fraction, never a sign, magnitude, currency or unit. */
export function knownNumbers(source: string): Set<string> {
  const known = new Set<string>()
  for (const quantity of quantities(source)) {
    known.add(quantityKey(quantity))
    known.add(quantityKey({ ...quantity, number: quantity.number.split('.')[0] }))
  }
  return known
}

export function grounded(text: string, known: Set<string>): boolean {
  return quantities(text).every((quantity) => known.has(quantityKey(quantity)))
}

type Reading = Omit<Quantity, 'number'>

/**
 * What a column heading says the numbers under it are in: "Height (metres)",
 * "Valuation (USD billions)". There is more than one reading where the source
 * may have written the same thing another way, and none where the heading names
 * nothing in brackets.
 */
function headingReadings(heading: string): Reading[] {
  const said = heading.match(/\(([^()]+)\)\s*$/)?.[1]
  if (!said) return []
  const sign = said.match(/[$€£]/)?.[0] ?? ''
  const code = said.match(/\b(?:usd|eur|gbp)\b/i)?.[0].toLowerCase() ?? ''
  let rest = said.replace(/US(?=\$)|[$€£]|\b(?:usd|eur|gbp)\b/gi, ' ').trim()
  // A lone letter is a magnitude beside money ("$m"). Without it, "m" may be metres or millions.
  const word = rest.match(sign || code ? /\b(thousand|million|billion|trillion|bn|mn|tn|k|m|b|t)s?\b/i : /\b(thousand|million|billion|trillion|bn|mn|tn|k)s?\b/i)
  const scales: Record<string, string> = { k: 'thousand', m: 'million', mn: 'million', b: 'billion', bn: 'billion', t: 'trillion', tn: 'trillion' }
  const scale = word ? (scales[word[1].toLowerCase()] ?? word[1].toLowerCase()) : ''
  if (word) rest = rest.replace(word[0], ' ').trim()

  if (sign) return [{ scale, unit: '', currency: sign }]
  // A currency named by its code may be written by its sign in the source, or the other way about.
  if (code) return [{ scale, unit: code, currency: '' }, { scale, unit: '', currency: { usd: '$', eur: '€', gbp: '£' }[code]! }]
  if (rest.toLowerCase() === 'm') return [{ scale, unit: 'm', currency: '' }, { scale: 'million', unit: '', currency: '' }]
  return [{ scale, unit: quantities(`1 ${rest}`)[0]?.unit ?? '', currency: '' }]
}

/**
 * `grounded`, for a cell under a column heading. A bare "8,849" under "Height
 * (metres)" says 8,849 metres, and is checked as that. The heading only fills
 * in what the cell leaves unsaid: a cell's own unit or currency still has to be
 * the source's.
 */
export function groundedUnder(text: string, heading: string, known: Set<string>): boolean {
  const readings = headingReadings(heading)
  return quantities(text).every(
    (quantity) =>
      known.has(quantityKey(quantity)) ||
      readings.some((reading) =>
        known.has(
          quantityKey({
            number: quantity.number,
            scale: quantity.scale || reading.scale,
            unit: quantity.unit || reading.unit,
            currency: quantity.currency || reading.currency,
          }),
        ),
      ),
  )
}

/** Keeps only the sentences whose numbers all come from what is known. */
export function groundedSentences(text: string, known: Set<string>): string {
  return text
    .split(/(?<=[.!?])\s+/)
    .filter((sentence) => sentence && grounded(sentence, known))
    .join(' ')
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

/** A link a person may be sent to: the web, and nothing that runs. */
export function isWebUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false
  try {
    const { protocol } = new URL(url)
    return protocol === 'https:' || protocol === 'http:'
  } catch {
    return false
  }
}

/** A picture the page may load: https only, so nothing on a card is fetched in the clear. */
export function isImageUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false
  try {
    return new URL(url).protocol === 'https:'
  } catch {
    return false
  }
}
