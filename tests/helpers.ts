import { mock } from 'node:test'
import { createApp } from '../server/app.ts'
import { hashPassword } from '../server/auth.ts'
import * as crm from '../server/crm.ts'
import { openDb } from '../server/db.ts'
import type { Role } from '../src/shared/types.ts'

/** Wednesday 14 October 2026, 15:00 in Astana. */
export const NOW = Date.parse('2026-10-14T10:00:00Z')
export const freeze = (now = NOW) => mock.timers.enable({ apis: ['Date'], now })

export const PASSWORD = 'проверочная фраза 42'
const hash = await hashPassword(PASSWORD)

export function studio() {
  const db = openDb(':memory:')
  const addUser = (role: Role, login: string = role) =>
    db.run('INSERT INTO users (login, name, role, pass_hash) VALUES (?, ?, ?, ?)', login, login, role, hash).id
  const owner = addUser('owner')
  return {
    db,
    owner,
    addUser,
    client: (name = 'Анна', phone: string | null = null) =>
      crm.addClient(db, { name, phone, goal: '', note: '' }, true),
    sell: (clientId: number, more: Partial<crm.Sale> = {}) =>
      crm.sellPass(db, owner, {
        clientId,
        planId: 1,
        price: 25000,
        usedBefore: 0,
        soldOn: '2026-10-01',
        dueOn: null,
        saleNote: '',
        ...more,
      }),
    pay: (passId: number, amount: number, paidOn = '2026-10-01') =>
      crm.pay(db, owner, { passId, amount, method: 'kaspi', paidOn }),
    came(clientId: number, day: string, time = '10:00', kind: 'group' | 'solo' = 'group') {
      const id = crm.book(db, { clientId, day, slotId: null, time, kind })
      crm.mark(db, owner, id, 'came')
      return id
    },
    row: (id: number) => crm.listClients(db).find((c) => c.id === id)!,
  }
}

export function api(options = {}) {
  const s = studio()
  const app = createApp(s.db, { https: true, trustProxy: false, setupCode: 'setup-code', ...options })
  const env = (ip: string) => ({ incoming: { socket: { remoteAddress: ip, remotePort: 1, remoteFamily: 'IPv4' } } })
  type Call = { cookie?: string; origin?: string | null; ip?: string; headers?: Record<string, string> }
  async function call(
    method: string,
    path: string,
    body?: unknown,
    { cookie, origin = 'https://fit.test', ip = '1.1.1.1', headers = {} }: Call = {},
  ) {
    const res = await app.request(
      `https://fit.test/api${path}`,
      {
        method,
        headers: {
          host: 'fit.test',
          'content-type': 'application/json',
          ...(origin && { origin }),
          ...(cookie && { cookie }),
          ...headers,
        },
        body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
      },
      env(ip),
    )
    const text = await res.text()
    return {
      status: res.status,
      headers: res.headers,
      text,
      json: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : null,
    }
  }
  async function signIn(login: string) {
    const res = await call('POST', '/login', { login, password: PASSWORD }, { ip: `9.9.9.${login.length}` })
    return res.headers.get('set-cookie')!.split(';')[0]
  }
  return { ...s, call, signIn }
}
