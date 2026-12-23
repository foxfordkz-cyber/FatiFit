import { isDay } from './dates.ts'
import type { PublicInfo } from './types.ts'

const int = (v: unknown, min: number, max: number) =>
  Number.isInteger(v) && (v as number) >= min && (v as number) <= max
const kind = (v: unknown) => v === 'group' || v === 'solo'
const phone = (v: unknown) => v === null || (typeof v === 'string' && /^\d{11}$/.test(v))
const list = (v: unknown, max: number): v is Record<string, unknown>[] =>
  Array.isArray(v) && v.length <= max && v.every((x) => x !== null && typeof x === 'object')

/**
 * What the CRM may put on the public site: only the known fields, checked one by one. Anything else, above all
 * something about a client, is left out here even if the sender adds it by mistake.
 */
export function cleanInfo(value: unknown): PublicInfo | null {
  if (value === null || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  if (!list(v.plans, 20) || !list(v.slots, 200) || !isDay(v.day) || !phone(v.phone) || !phone(v.whatsapp)) return null
  if (v.mapUrl !== null && !(typeof v.mapUrl === 'string' && v.mapUrl.length <= 500 && /^https:\/\//.test(v.mapUrl)))
    return null
  const plans = v.plans.every(
    (p) =>
      kind(p.kind) &&
      typeof p.name === 'string' &&
      p.name.length <= 60 &&
      int(p.price, 0, 1e7) &&
      int(p.sessions, 1, 1000),
  )
  const slots = v.slots.every(
    (s) =>
      kind(s.kind) &&
      int(s.weekday, 0, 6) &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(String(s.time)) &&
      int(s.capacity, 1, 1000) &&
      int(s.left, 0, s.capacity as number),
  )
  if (!plans || !slots) return null
  return {
    plans: v.plans.map(({ kind, name, price, sessions }) => ({ kind, name, price, sessions })),
    slots: v.slots.map(({ weekday, time, kind, left, capacity }) => ({ weekday, time, kind, left, capacity })),
    day: v.day,
    phone: v.phone,
    whatsapp: v.whatsapp,
    mapUrl: v.mapUrl,
    demo: false,
  } as PublicInfo
}
