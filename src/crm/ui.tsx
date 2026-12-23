import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { count } from '../shared/format.ts'
import type { ClientRow, Kind } from '../shared/types.ts'
import { ApiError, newKey, refresh, type useData } from './api.ts'

export const KIND: Record<Kind, string> = { group: 'Групповая', solo: 'Индивидуальная' }
export const go = (hash: string) => void (location.hash = hash)

/* Toast: one line at the bottom that says what was saved */

let showToast = (_: string) => {}
export const toast = (text: string) => showToast(text)
export function Toaster() {
  const [text, setText] = useState('')
  useEffect(() => {
    showToast = setText
  }, [])
  useEffect(() => {
    if (!text) return
    const t = setTimeout(() => setText(''), 3500)
    return () => clearTimeout(t)
  }, [text])
  return (
    <div className="toast" role="status">
      {text && <span>{text}</span>}
    </div>
  )
}

/* Data that is loading, broken, or here */

export function Load<T>({
  from,
  rows = 6,
  children,
}: {
  from: ReturnType<typeof useData<T>>
  rows?: number
  children: (data: T) => ReactNode
}) {
  if (from.data !== undefined)
    return (
      <>
        {from.error && <Broken error={from.error} retry={from.reload} />}
        {children(from.data)}
      </>
    )
  if (from.error) return <Broken error={from.error} retry={from.reload} />
  return (
    <div className="bones" aria-label="Загружается">
      {Array.from({ length: rows }, (_, i) => (
        <i key={i} />
      ))}
    </div>
  )
}

const Broken = ({ error, retry }: { error: ApiError; retry: () => void }) => (
  <p className="notice bad" role="alert">
    {error.message}{' '}
    <button className="link" onClick={retry}>
      Повторить
    </button>
  </p>
)

export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="empty">
    <h3>{title}</h3>
    {children}
  </div>
)

/* Dialog: a panel on desktop, a sheet on a phone */

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onPointerDown={(e) => e.target === ref.current && onClose()}
    >
      <div className="dialog">
        <header>
          <h2 id={id}>{title}</h2>
          <button className="icon" onClick={onClose} aria-label="Закрыть">
            <Icon name="close" />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}

/* Form: one place for pending state, errors, double taps and "save anyway" */

export type Send = { key: string; force: boolean }
export function Form({
  save,
  done,
  submit,
  children,
  danger,
}: {
  save: (form: FormData, send: Send) => Promise<unknown>
  done: (result: unknown) => void
  submit: string
  children: ReactNode
  danger?: boolean
}) {
  const key = useRef(newKey())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  const form = useRef<HTMLFormElement>(null)
  async function run(force: boolean) {
    if (busy || !form.current!.reportValidity()) return
    setBusy(true)
    setError(null)
    try {
      const result = await save(new FormData(form.current!), { key: key.current, force })
      key.current = newKey()
      refresh()
      done(result)
    } catch (e) {
      if (!(e instanceof ApiError)) throw e
      setError(e)
    } finally {
      setBusy(false)
    }
  }
  const canForce = error?.code === 'full' || error?.code === 'duplicate'
  return (
    <form
      ref={form}
      onSubmit={(e) => {
        e.preventDefault()
        void run(false)
      }}
    >
      {children}
      {error && (
        <p className="notice bad" role="alert">
          {error.message}
        </p>
      )}
      <div className="actions">
        {canForce ? (
          <button type="button" className="btn" disabled={busy} onClick={() => run(true)}>
            Всё равно сохранить
          </button>
        ) : (
          <button className={danger ? 'btn danger' : 'btn'} disabled={busy}>
            {submit}
          </button>
        )}
      </div>
    </form>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  )
}

export function Choice<T extends string>({
  name,
  label,
  options,
  value,
  onChange,
}: {
  name: string
  label: string
  options: [T, string][]
  value?: T
  onChange?: (v: T) => void
}) {
  return (
    <fieldset className="field">
      <legend>{label}</legend>
      <div className="choice">
        {options.map(([v, text], i) => (
          <label key={v}>
            <input
              type="radio"
              name={name}
              value={v}
              {...(onChange
                ? { checked: value === v, onChange: () => onChange(v) }
                : { defaultChecked: value ? value === v : i === 0 })}
            />
            <span>{text}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

export const text = (f: FormData, name: string) => String(f.get(name) ?? '').trim()
export const whole = (f: FormData, name: string) => Number(text(f, name).replace(/\s/g, '') || 0)

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase()

/**
 * A pass drawn as a weight plate: one notch for each training, bright once it is spent.
 * Red notches were trained but not paid for, so a debt is visible before anyone reads a number.
 */
export function Ring({
  pass,
  size,
  children,
}: {
  pass: ClientRow['pass'] | undefined
  size: number
  children: ReactNode
}) {
  const { sessions = 0, used = 0, price, paid } = pass ?? {}
  const covered = price && paid !== undefined ? Math.floor((paid / price) * sessions) : sessions
  const label = pass
    ? `Прошло ${used} из ${sessions}${covered < sessions ? `, оплачено ${count(covered, 'тренировка', 'тренировки', 'тренировок')}` : ''}`
    : 'Нет абонемента'
  const arc = (from: number, length: number, name: string) => (
    <circle
      key={`${from}`}
      className={name}
      cx="32"
      cy="32"
      r="29"
      pathLength="100"
      strokeDasharray={`${length} ${100 - length}`}
      strokeDashoffset={-from}
    />
  )
  const step = 100 / sessions
  const gap = Math.min(2.6, step * 0.3)
  return (
    <span className="ring" role="img" aria-label={label} title={label} style={{ width: size, height: size }}>
      <svg viewBox="0 0 64 64" aria-hidden="true">
        {!pass
          ? arc(0, 100, 'none')
          : sessions > 24
            ? [arc(0, 100, ''), arc(0.01, Math.min(100, used * step), 'used')]
            : Array.from({ length: sessions }, (_, i) =>
                arc(
                  i * step + gap / 2,
                  step - gap,
                  i < used ? (i >= covered ? 'used owed' : 'used') : i >= covered ? 'owed' : '',
                ),
              )}
      </svg>
      {children}
    </span>
  )
}

export const wa = (phone: string, message: string) => `https://wa.me/${phone}?text=${encodeURIComponent(message)}`
export const firstName = (name: string) => name.split(' ')[0]

const PATHS = {
  close: 'M5 5l14 14M19 5L5 19',
  left: 'M15 5l-7 7 7 7',
  right: 'M9 5l7 7-7 7',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  day: 'M4 6h16v14H4zM4 10h16M8 3.5V6M16 3.5V6',
  people:
    'M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM2.5 20c.4-3.8 3-6 6.5-6s6.1 2.2 6.5 6M16 4.4a3.3 3.3 0 010 6.3M18 14.5c2 .8 3.200 2.700 3.500 5.500',
  money: 'M3 6.500h18v11H3zM12 14.500a2.500 2.500 0 100-5 2.500 2.500 0 000 5zM6.500 9.500v5M17.500 9.500v5',
  leads: 'M4 5h16v11H9.500L4 20z',
  more: 'M5.500 12h.01M12 12h.01M18.500 12h.01',
  plus: 'M12 5v14M5 12h14',
  sun: 'M12 16a4 4 0 100-8 4 4 0 000 8zM12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M18.700 5.300l-1.400 1.400M6.700 17.300l-1.400 1.400',
  moon: 'M20 14.500A8.500 8.500 0 019.500 4a8.500 8.500 0 1010.500 10.500z',
  settings:
    'M4 7h9M17 7h3M4 17h3M11 17h9M15 9.200a2.200 2.200 0 100-4.400 2.200 2.200 0 000 4.400zM9 19.200a2.200 2.200 0 100-4.400 2.200 2.200 0 000 4.400z',
}
export const Icon = ({ name }: { name: keyof typeof PATHS }) => (
  <svg
    viewBox="0 0 24 24"
    width="22"
    height="22"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d={PATHS[name]} />
  </svg>
)
