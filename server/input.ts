import { isDay } from '../src/shared/dates.ts'
import { normalizePhone } from '../src/shared/format.ts'
import { need } from './errors.ts'

export type Body = Record<string, unknown>

export function text(v: unknown, label: string, max: number, required = true) {
  const s = typeof v === 'string' ? v.trim() : ''
  need(v == null || typeof v === 'string', `Проверьте поле «${label}».`)
  need(s || !required, `Заполните поле «${label}».`)
  need(s.length <= max, `«${label}»: не больше ${max} символов.`)
  need(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u202a-\u202e]/.test(s), `В поле «${label}» есть недопустимые символы.`)
  return s
}

export function int(v: unknown, label: string, min: number, max: number) {
  need(
    typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max,
    `«${label}»: целое число от ${min} до ${max}.`,
  )
  return v
}

export function oneOf<T extends string>(v: unknown, list: readonly T[], label: string): T {
  need(list.includes(v as T), `Проверьте поле «${label}».`)
  return v as T
}

export function day(v: unknown, label = 'Дата') {
  need(isDay(v) && v >= '2015-01-01' && v < '2100-01-01', `«${label}»: выберите дату.`)
  return v
}

export function time(v: unknown) {
  need(typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v), 'Укажите время, например 18:00.')
  return v
}

export function phone(v: unknown, required = true) {
  if (!required && (v == null || v === '')) return null
  const p = typeof v === 'string' ? normalizePhone(v) : null
  need(p, 'Проверьте номер: нужно 11 цифр, например +7 700 123 45 67.')
  return p
}

export const id = (v: unknown) => {
  const n = Number(v)
  need(Number.isSafeInteger(n) && n > 0, 'Запись не найдена.', 404)
  return n
}
