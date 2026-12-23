import { addDays, daysBetween } from './dates.ts'
import type { Kind, Renewal } from './types.ts'

export type Member = {
  clientId: number
  client: string
  phone: string | null
  kind: Kind
  /** Sessions left on all passes of this kind. */
  left: number
  /** What the next pass will cost and how many sessions it holds. */
  price: number
  sessions: number
  soldOn: string
  /** Days she trained, any order. */
  visits: string[]
}

const USUAL_PACE = 2
const LOST_AFTER = 21

/** Trainings a week over the last four weeks. A newcomer is measured from her first visit, one week at least. */
export function pace(visits: string[], today: string) {
  const recent = visits.filter((d) => d <= today && daysBetween(d, today) < 28).sort()
  if (recent.length < 3) return { perWeek: USUAL_PACE, guess: true }
  const earlier = visits.some((d) => daysBetween(d, today) >= 28)
  const weeks = earlier ? 4 : Math.max(1, (daysBetween(recent[0], today) + 1) / 7)
  return { perWeek: Math.min(6, recent.length / weeks), guess: false }
}

/**
 * When will each client run out of sessions and pay for the next pass, between two days?
 * Somebody who has not come for three weeks is not counted: she needs a call, not a line in the budget.
 */
export function renewals(members: Member[], today: string, from: string, to: string): Renewal[] {
  const found: Renewal[] = []
  for (const m of members) {
    const last = [m.soldOn, ...m.visits.filter((d) => d <= today)].sort().at(-1)!
    if (daysBetween(last, today) > LOST_AFTER) continue
    const { perWeek, guess } = pace(m.visits, today)
    let date = addDays(today, Math.ceil((Math.max(0, m.left) / perWeek) * 7))
    while (date <= to) {
      if (date >= from)
        found.push({
          clientId: m.clientId,
          client: m.client,
          phone: m.phone,
          kind: m.kind,
          left: m.left,
          perWeek: Math.round(perWeek * 10) / 10,
          guess,
          date,
          amount: m.price,
        })
      date = addDays(date, Math.max(1, Math.ceil((m.sessions / perWeek) * 7)))
    }
  }
  return found.sort((a, b) => a.date.localeCompare(b.date))
}
