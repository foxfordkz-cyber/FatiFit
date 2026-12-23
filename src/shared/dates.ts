/** Days are plain YYYY-MM-DD strings in Astana time. Kazakhstan has one offset, UTC+5, since March 2024. */
const DAY = 86_400_000

export const today = (now = Date.now()) => new Date(now + 5 * 3_600_000).toISOString().slice(0, 10)
export const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10)
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY)
/** Monday is 0. */
export const weekday = (day: string) => (new Date(day).getUTCDay() + 6) % 7
export const monthOf = (day: string) => day.slice(0, 7)
export function addMonths(month: string, n: number) {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7)
}
export const monthEnd = (month: string) => addDays(`${addMonths(month, 1)}-01`, -1)
export const isDay = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && addDays(v, 0) === v

const show = (options: Intl.DateTimeFormatOptions) => (day: string) =>
  new Date(day).toLocaleDateString('ru-RU', { timeZone: 'UTC', ...options })
export const dayMonth = show({ day: 'numeric', month: 'long' })
export const dayShort = show({ day: 'numeric', month: 'short' })
export const dayFull = show({ weekday: 'long', day: 'numeric', month: 'long' })
export const monthName = (month: string) =>
  new Date(`${month}-01`).toLocaleDateString('ru-RU', { timeZone: 'UTC', month: 'long' })
