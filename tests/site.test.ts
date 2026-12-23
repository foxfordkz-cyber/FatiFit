import assert from 'node:assert/strict'
import { test } from 'node:test'
import { onRequestDelete, onRequestGet, onRequestPut } from '../deploy/site/functions/api/public.ts'

const INFO = {
  plans: [{ kind: 'group', name: 'Групповые', price: 25_000, sessions: 10 }],
  slots: [{ weekday: 2, time: '19:00', kind: 'group', left: 7, capacity: 8 }],
  day: '2026-10-14',
  phone: null,
  whatsapp: '77001234567',
  mapUrl: null,
  demo: false,
}

function site(token?: string) {
  const kept = new Map<string, string>()
  const SITE = {
    get: async (key: string) => kept.get(key) ?? null,
    put: async (key: string, value: string) => void kept.set(key, value),
    delete: async (key: string) => void kept.delete(key),
  }
  const call = (method: string, body?: unknown, given?: string) => ({
    env: { SITE, SITE_TOKEN: token },
    request: new Request('https://site.test/api/public', {
      method,
      headers: given === undefined ? {} : { authorization: given },
      body: body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body),
    }),
  })
  return { kept, call }
}

test('the site shows what the CRM sent until the CRM takes it back', async () => {
  const { call } = site('secret')
  assert.equal((await onRequestGet(call('GET'))).status, 404)
  assert.equal((await onRequestPut(call('PUT', { ...INFO, clients: ['Анна'] }, 'Bearer secret'))).status, 204)
  assert.deepEqual(await (await onRequestGet(call('GET'))).json(), INFO)
  assert.equal((await onRequestDelete(call('DELETE', undefined, 'Bearer secret'))).status, 204)
  assert.equal((await onRequestGet(call('GET'))).status, 404)
})

test('nobody else can change the site', async () => {
  const { kept, call } = site('secret')
  await onRequestPut(call('PUT', INFO, 'Bearer secret'))
  for (const given of [undefined, '', 'secret', 'Bearer', 'Bearer ', 'Bearer Secret', 'Bearer secret2']) {
    assert.equal((await onRequestPut(call('PUT', { ...INFO, whatsapp: '77009999999' }, given))).status, 401)
    assert.equal((await onRequestDelete(call('DELETE', undefined, given))).status, 401)
  }
  assert.deepEqual(JSON.parse(kept.get('info')!), INFO)
  // Without a secret on the server every sender is refused, also one who guesses that it is missing.
  const open = site()
  assert.equal((await onRequestPut(open.call('PUT', INFO, 'Bearer undefined'))).status, 401)
})

test('broken or oversized data does not replace the good one', async () => {
  const { kept, call } = site('secret')
  await onRequestPut(call('PUT', INFO, 'Bearer secret'))
  for (const body of ['{{', '', {}, 'x'.repeat(40_000), { ...INFO, plans: 'free' }])
    assert.equal((await onRequestPut(call('PUT', body, 'Bearer secret'))).status, 400)
  assert.deepEqual(JSON.parse(kept.get('info')!), INFO)
})
