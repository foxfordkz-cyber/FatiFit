import assert from 'node:assert/strict'
import type { NetworkInterfaceInfo } from 'node:os'
import { test } from 'node:test'
import { setTimeout as nap } from 'node:timers/promises'
import { createApp } from '../server/app.ts'
import * as crm from '../server/crm.ts'
import { openDb } from '../server/db.ts'
import { netbirdAddress, phoneDoor } from '../server/phone.ts'

const at = (address: string, family = 'IPv4') => [{ address, family } as NetworkInterfaceInfo]

test('only the NetBird interface with a NetBird address counts', () => {
  assert.equal(netbirdAddress({ wt0: at('100.92.14.7') }), '100.92.14.7')
  assert.equal(netbirdAddress({ 'Беспроводная сеть': at('192.168.0.5') }), null)
  // A mobile modem: the same range, but the neighbours there are strangers.
  assert.equal(netbirdAddress({ 'Мобильный модем': at('100.92.14.7') }), null)
  for (const other of ['192.168.0.5', '100.63.0.1', '100.128.0.1', '0.0.0.0'])
    assert.equal(netbirdAddress({ wt0: at(other) }), null)
  assert.equal(netbirdAddress({ wt0: at('fd00::1', 'IPv6') }), null)
  assert.equal(netbirdAddress({}), null)
})

test('the door follows the address and closes behind itself', async () => {
  let address: string | null = null
  const port = 4391
  const check = phoneDoor(
    () => new Response('открыто'),
    port,
    () => address,
  )
  const knock = (host: string) =>
    fetch(`http://${host}:${port}/`, { signal: AbortSignal.timeout(1500) }).then(
      (r) => r.text(),
      () => null,
    )
  check()
  assert.equal(await knock('127.0.0.2'), null)
  address = '127.0.0.2'
  check()
  check()
  await nap(100)
  assert.equal(await knock('127.0.0.2'), 'открыто')
  assert.equal(await knock('127.0.0.1'), null)
  address = '127.0.0.3'
  check()
  await nap(100)
  assert.equal(await knock('127.0.0.2'), null)
  assert.equal(await knock('127.0.0.3'), 'открыто')
  address = null
  check()
  await nap(100)
  assert.equal(await knock('127.0.0.3'), null)
})

test('phone access is off until the owner turns it on, and staff cannot see the setting', async () => {
  const db = openDb(':memory:')
  assert.equal(crm.getSettings(db).remote, false)
  const app = createApp(db, {
    https: false,
    trustProxy: false,
    setupCode: 'code',
    entry: () => 'http://100.92.14.7:4310/admin',
  })
  assert.equal((await app.request('/api/settings')).status, 401)
})
