export const money = (n: number) => `${Math.round(n).toLocaleString('ru-RU').replace(/\s/g, '\u00a0')}\u00a0₸`

/** plural(3, 'занятие', 'занятия', 'занятий') → «занятия» */
export function plural(n: number, one: string, few: string, many: string) {
  const d = Math.abs(n) % 100
  if (d > 10 && d < 20) return many
  const u = d % 10
  return u === 1 ? one : u > 1 && u < 5 ? few : many
}

export const count = (n: number, one: string, few: string, many: string) => `${n}\u00a0${plural(n, one, few, many)}`

/** Digits only, in the 7XXXXXXXXXX form used in Kazakhstan. Null when it is not a phone number. */
export function normalizePhone(value: string) {
  const digits = value.replace(/\D/g, '')
  const full = digits.length === 10 ? '7' + digits : digits.replace(/^8(?=\d{10}$)/, '7')
  return /^7\d{10}$/.test(full) ? full : null
}

export const showPhone = (p: string) => p.replace(/^7(\d{3})(\d{3})(\d{2})(\d{2})$/, '+7 $1 $2 $3 $4')

export const WEEKDAYS = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье']
export const WEEKDAYS_SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']
