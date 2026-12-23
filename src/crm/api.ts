import { useCallback, useEffect, useSyncExternalStore } from 'react'

export class ApiError extends Error {
  status: number
  code?: string
  constructor(message: string, status: number, code?: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export async function request<T>(method: string, path: string, body?: unknown, key?: string): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: {
        ...(method !== 'GET' && { 'content-type': 'application/json' }),
        ...(key && { 'idempotency-key': key }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError('Нет связи с сервером. Проверьте интернет и повторите.', 0)
  }
  const data = await res.json().catch(() => ({}))
  if (res.ok) return data as T
  // The first tap already went through, only its answer was lost.
  if (data.code === 'repeat') return {} as T
  if (res.status === 401 && path !== '/login') void load('/me')
  throw new ApiError(data.error ?? 'Сервер не ответил. Попробуйте ещё раз.', res.status, data.code)
}

/* A small cache: a screen opens with what it showed last time and refreshes behind it. */

type Entry = { data?: unknown; error?: ApiError; users: number; seq: number }
const cache = new Map<string, Entry>()
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((l) => l())

function entry(path: string) {
  if (!cache.has(path)) cache.set(path, { users: 0, seq: 0 })
  return cache.get(path)!
}

async function load(path: string) {
  const e = entry(path)
  const seq = ++e.seq
  let next: Pick<Entry, 'data' | 'error'>
  try {
    next = { data: await request('GET', path) }
  } catch (error) {
    next = { data: e.data, error: error as ApiError }
  }
  if (seq !== e.seq || cache.get(path) !== e) return
  cache.set(path, { ...e, ...next, error: next.error })
  notify()
}

/** After anything is saved, everything on screen is read again and the rest is forgotten. */
export function refresh() {
  for (const [path, e] of cache) {
    if (e.users) void load(path)
    else cache.delete(path)
  }
}

export function forget() {
  for (const [path, e] of cache) if (path !== '/me' && !e.users) cache.delete(path)
  void load('/me')
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

export function useData<T>(path: string | null) {
  const e = useSyncExternalStore(subscribe, () => (path ? cache.get(path) : undefined))
  useEffect(() => {
    if (!path) return
    entry(path).users++
    void load(path)
    return () => void (cache.get(path) && cache.get(path)!.users--)
  }, [path])
  const reload = useCallback(() => path && load(path), [path])
  return { data: e?.data as T | undefined, error: e?.error, reload }
}

/** randomUUID needs HTTPS; this also works when the demo is opened from a phone over Wi-Fi. */
export const newKey = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(36)).join('-')
