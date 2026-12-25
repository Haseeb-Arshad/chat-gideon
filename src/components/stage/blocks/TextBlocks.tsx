import { useEffect, useState } from 'react'
import type { FactsBlock, HeadlineBlock, ProseBlock, StatBlock } from '../../../lib/cards/schema'
import { factSpoken } from '../../../lib/cards/spoken'
import { rise, useFirst } from '../stagger'

/**
 * The blocks made of words: a headline, the one number an answer is, a short
 * paragraph, and the facts worth reading at a glance. Each is told where in
 * the card's rising order its first piece comes.
 */

export function Headline({ block, start }: { block: HeadlineBlock; start: number }) {
  let order = start
  return (
    <>
      {block.kicker ? (
        <p className="card-kicker" style={rise(order++)}>
          {block.kicker}
        </p>
      ) : null}
      <h2 className="card-title" style={rise(order++)}>
        {block.title}
      </h2>
      {block.subtitle ? (
        <p className="card-subtitle" style={rise(order++)}>
          {block.subtitle}
        </p>
      ) : null}
    </>
  )
}

const DIRECTION_MARK = { up: '▲', down: '▼', flat: '▬' } as const

/** How long a headline number takes to count up to itself. */
const COUNT_MS = 1100

function stillMotion(): boolean {
  return typeof window === 'undefined' || typeof window.matchMedia !== 'function' || window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * A number as it is written, counting up to itself: "$600 billion" runs from
 * "$0 billion", keeping its own currency, words, separators and decimals, so the
 * last frame is exactly the text the source gave. Only the first number in it
 * moves; text without one, and anyone who asked for less motion, sees it still.
 */
export function CountUp({ text, delay = 0 }: { text: string; delay?: number }) {
  // A year is a date, not an amount: it does not count up from 0000.
  const match = /^\s*\d{4}\s*$/.test(text) ? null : text.match(/\d[\d,]*(?:\.\d+)?/)
  const [shown, setShown] = useState(() => (match && !stillMotion() ? text.replace(match[0], match[0].replace(/\d/g, '0')) : text))
  useEffect(() => {
    if (!match || stillMotion()) {
      setShown(text)
      return
    }
    const target = Number(match[0].replace(/,/g, ''))
    const decimals = match[0].split('.')[1]?.length ?? 0
    const grouped = match[0].includes(',')
    let frame = 0
    let begun = 0
    const tick = (now: number) => {
      if (!begun) begun = now
      const t = Math.min(1, Math.max(0, (now - begun - delay) / COUNT_MS))
      const eased = 1 - Math.pow(1 - t, 3)
      const value = (target * eased).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: grouped })
      setShown(t >= 1 ? text : text.replace(match[0], value))
      if (t < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
    // The text is the whole input; the match is derived from it.
  }, [text, delay])
  return (
    <>
      <span aria-hidden="true">{shown}</span>
      <span className="sr-only">{text}</span>
    </>
  )
}

/**
 * Several headline numbers, side by side as tiles: each counts up to its value
 * as it rises, over a hairline that fills beneath it.
 */
export function StatTiles({ blocks, starts }: { blocks: StatBlock[]; starts: number[] }) {
  return (
    <div className="card-kpis" data-count={blocks.length}>
      {blocks.map((block, index) => (
        <StatTile key={block.id} block={block} start={starts[index]} />
      ))}
    </div>
  )
}

/** A tile keeps the place it rose in, so a piece arriving above it does not start its count again. */
function StatTile({ block, start }: { block: StatBlock; start: number }) {
  const first = useFirst(start)
  return (
    <div className="card-kpi card-well" style={rise(first)}>
      <strong>
        <CountUp text={block.value} delay={140 + first * 80} />
      </strong>
      {block.label ? <span>{block.label}</span> : null}
      <i aria-hidden="true" />
    </div>
  )
}

export function Stat({ block, start }: { block: StatBlock; start: number }) {
  // The first card's figure, exactly, when there is nothing more to it.
  if (!block.change && !block.spark) {
    return (
      <p className="card-figure" style={rise(start)}>
        <strong>{block.value}</strong>
        {block.label ? <span>{block.label}</span> : null}
      </p>
    )
  }
  const { change, spark } = block
  return (
    <div className="card-figure" style={rise(start)}>
      <strong>{block.value}</strong>
      {block.label ? <span>{block.label}</span> : null}
      {change ? (
        <p className="card-change" data-direction={change.direction}>
          <b aria-hidden="true">{DIRECTION_MARK[change.direction]}</b>
          {change.value}
          {change.period ? <small>{change.period}</small> : null}
          {change.formula ? (
            <abbr className="card-derived" title={`Worked out: ${change.formula}`}>
              computed
            </abbr>
          ) : null}
        </p>
      ) : null}
      {spark ? <Sparkline values={spark} /> : null}
    </div>
  )
}

/**
 * The shape of a number's recent past, in one line, with its latest point
 * marked. Drawn to its own scale: it shows the shape, and the number beside it
 * says the size.
 */
function Sparkline({ values }: { values: number[] }) {
  const width = 132
  const height = 32
  const pad = 3
  const low = Math.min(...values)
  const high = Math.max(...values)
  const span = high - low || 1
  const x = (index: number) => pad + (index / (values.length - 1)) * (width - pad * 2)
  const y = (value: number) => pad + (1 - (value - low) / span) * (height - pad * 2)
  const points = values.map((value, index) => `${x(index).toFixed(1)},${y(value).toFixed(1)}`).join(' ')
  const last = values.length - 1
  return (
    <svg className="card-spark" viewBox={`0 0 ${width} ${height}`} width={width} height={height} aria-hidden="true">
      <polyline points={points} fill="none" />
      <circle cx={x(last)} cy={y(values[last])} r={3} />
    </svg>
  )
}

export function Prose({ block, start }: { block: ProseBlock; start: number }) {
  return (
    <>
      {block.paragraphs.map((paragraph, index) => (
        <p className="card-summary" key={index} style={rise(start + index)}>
          {paragraph}
        </p>
      ))}
    </>
  )
}

/** Facts brighten as GIDEON says them. */
export function Facts({ block, start, spoken }: { block: FactsBlock; start: number; spoken: string }) {
  return (
    <dl className="card-facts">
      {block.items.map((fact, index) => (
        <div
          className="card-fact"
          key={fact.label}
          data-said={factSpoken(fact, spoken)}
          style={rise(start + index)}
        >
          <dt>{fact.label}</dt>
          <dd>{fact.value}</dd>
        </div>
      ))}
    </dl>
  )
}
