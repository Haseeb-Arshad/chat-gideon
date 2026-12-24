/**
 * Cards composed from a brief, made by the same `composeCard` a live research
 * answer goes through, from a sample brief and the reply a card model gives for
 * it. Sample figures are marked as samples.
 */

import { composeCard } from '../lib/cards/compose'
import type { Fixture } from './fixtures'

const ROSTER_BRIEF = `Sample brief. Y Combinator has funded more than 5,000 companies and worked with over 7,000 founders. It accepts about 1% of applicants, and more than 100 of its companies exceed $1 billion. Notable founders include Sam Altman of OpenAI, worth about $3.2 billion; Brian Chesky of Airbnb, worth $11.6 billion; Patrick and John Collison of Stripe, each worth $17.5 billion; Drew Houston of Dropbox, worth $2.1 billion; and Tony Xu of DoorDash, worth $1.4 billion. Airbnb was founded in 2008, Stripe in 2010, Dropbox in 2007 and DoorDash in 2013.`

const ROSTER_REPLY = {
  show: true,
  layout: 'roster',
  title: "Y Combinator's top founders",
  subtitle: 'Leaders, companies and net worth (sample)',
  summary: 'Y Combinator has funded more than 5,000 companies, and its best-known founders are worth billions.',
  stats: [
    { value: '5,000+', label: 'Companies funded' },
    { value: '7,000', label: 'Founders' },
    { value: '1%', label: 'Acceptance rate' },
    { value: '100+', label: 'Worth $1 billion' },
  ],
  facts: [{ label: 'Oldest here', value: 'Dropbox, founded 2007' }],
  table: {
    caption: 'Founders by net worth',
    columns: ['Founder', 'Company', 'Founded', 'Net worth'],
    rows: [
      ['Patrick Collison', 'Stripe', '2010', '$17.5 billion'],
      ['John Collison', 'Stripe', '2010', '$17.5 billion'],
      ['Brian Chesky', 'Airbnb', '2008', '$11.6 billion'],
      ['Sam Altman', 'OpenAI', '', '$3.2 billion'],
      ['Drew Houston', 'Dropbox', '2007', '$2.1 billion'],
      ['Tony Xu', 'DoorDash', '2013', '$1.4 billion'],
    ],
  },
  followups: ['Which YC company is worth the most?', 'How do I apply to YC?'],
}

const HISTORY_BRIEF = `Sample brief. Y Combinator was founded in March 2005 by Paul Graham, Jessica Livingston, Robert Morris and Trevor Blackwell. Its first batch ran in Cambridge, Massachusetts in summer 2005. It moved to Mountain View in 2009. Sam Altman became president in 2014, and Garry Tan became president and CEO in 2023. It has funded more than 5,000 companies.`

const HISTORY_REPLY = {
  show: true,
  layout: 'timeline',
  title: 'A history of Y Combinator',
  subtitle: 'From one summer batch to 5,000 companies',
  summary: 'Y Combinator began in 2005 and has since funded more than 5,000 companies.',
  stats: [{ value: '5,000+', label: 'Companies funded' }, { value: '2005', label: 'Founded' }],
  events: [
    { date: 'March 2005', label: 'Founded by four partners', detail: 'Paul Graham, Jessica Livingston, Robert Morris and Trevor Blackwell.' },
    { date: 'Summer 2005', label: 'First batch in Cambridge', detail: '' },
    { date: '2009', label: 'Moves to Mountain View', detail: '' },
    { date: '2014', label: 'Sam Altman becomes president', detail: '' },
    { date: '2023', label: 'Garry Tan becomes CEO', detail: '' },
  ],
  facts: [{ label: 'Founders', value: 'Paul Graham and three partners' }],
  followups: ['Who runs Y Combinator now?'],
}

function composed(id: string, name: string, query: string, brief: string, reply: unknown, spoken: string): Fixture[] {
  const result = composeCard(reply, { query, brief, sources: [{ title: 'Sample source', url: 'https://example.org/yc' }] })
  return result ? [{ id, name, card: result.card, spoken }] : []
}

export function composedFixtures(): Fixture[] {
  return [
    ...composed('lab:composed-roster', 'composed: roster (tiles, chart, table)', 'Who are the top YC founders and what are they worth?', ROSTER_BRIEF, ROSTER_REPLY, 'The Collison brothers at Stripe are each worth 17.5 billion.'),
    ...composed('lab:composed-timeline', 'composed: timeline', 'Tell me the history of Y Combinator', HISTORY_BRIEF, HISTORY_REPLY, 'It began in 2005.'),
  ]
}
