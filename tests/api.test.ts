import assert from 'node:assert/strict'
import { test } from 'node:test'
import { today } from '../src/shared/dates.ts'
import { knowsDevice, network } from '../server/auth.ts'
import { api, PASSWORD } from './helpers.ts'

const lead = { name: 'Анна', phone: '8 700 123 45 67', kind: 'group', message: 'вечером', agree: true, website: '' }

test('nothing about clients is reachable without signing in', async () => {
  const { call } = api()
  for (const path of [
    '/clients',
    '/clients/1',
    '/day/2026-10-14',
    '/money',
    '/leads',
    '/users',
    '/settings',
    '/log',
    '/plans',
    '/slots',
    '/export/clients',
    '/export/payments',
    '/nope',
  ])
    assert.equal((await call('GET', path)).status, 401, path)
  for (const path of ['/clients', '/passes', '/payments', '/visits', '/users', '/plans', '/slots', '/clients/1/erase'])
    assert.equal((await call('POST', path, {})).status, 401, path)
})

test('the session cookie is locked down and dies on sign-out', async () => {
  const { call, db } = api()
  const res = await call('POST', '/login', { login: 'OWNER', password: PASSWORD })
  const cookie = res.headers.get('set-cookie')!
  assert.match(cookie, /^__Host-session=[\w-]{43};/)
  for (const flag of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/']) assert.ok(cookie.includes(flag), flag)
  const token = cookie.split(/[=;]/)[1]
  assert.equal(
    db.get('SELECT 1 FROM sessions WHERE token_hash = ?', token),
    undefined,
    'the raw token must not be stored',
  )
  const session = { cookie: cookie.split(';')[0] }
  assert.equal((await call('GET', '/clients', undefined, session)).status, 200)
  await call('POST', '/logout', {}, session)
  assert.equal((await call('GET', '/clients', undefined, session)).status, 401)
})

test('passwords cannot be guessed at speed, and errors do not say which part was wrong', async () => {
  const { call } = api()
  const wrong = await call('POST', '/login', { login: 'owner', password: 'nope' })
  const nobody = await call('POST', '/login', { login: 'ghost', password: 'nope' })
  assert.equal(wrong.status, 401)
  assert.equal(wrong.json.error, nobody.json.error)
  for (let i = 0; i < 5; i++) await call('POST', '/login', { login: 'owner', password: 'nope' })
  assert.equal((await call('POST', '/login', { login: 'owner', password: PASSWORD })).status, 429)
  assert.equal(
    (await call('POST', '/login', { login: 'owner', password: PASSWORD }, { ip: '2.2.2.2' })).status,
    200,
    'the owner is not locked out elsewhere',
  )
})

test('a forged X-Forwarded-For does not reset the limit', async () => {
  const { call } = api()
  let status = 0
  for (let i = 0; i < 8; i++)
    ({ status } = await call(
      'POST',
      '/login',
      { login: 'owner', password: 'x' },
      { headers: { 'x-forwarded-for': `5.5.5.${i}` } },
    ))
  assert.equal(status, 429)
})

test('other sites cannot write on behalf of a signed-in person', async () => {
  const { call, signIn } = api()
  const cookie = await signIn('owner')
  for (const origin of ['https://evil.test', 'null', null])
    assert.equal((await call('POST', '/clients', { name: 'Анна' }, { cookie, origin })).status, 403)
  const plain = await call('POST', '/clients', '{"name":"Анна"}', { cookie, headers: { 'content-type': 'text/plain' } })
  assert.equal(plain.status, 415)
})

test('a coach sees neither money nor phone numbers', async () => {
  const s = api()
  s.addUser('coach')
  const anna = s.client('Анна', '77001234567')
  s.pay(s.sell(anna, { soldOn: today(), saleNote: 'скидка тысяча' }), 10000, today())
  s.came(anna, today())
  const cookie = await s.signIn('coach')
  for (const path of ['/clients', `/clients/${anna}`, `/day/${today()}`, '/plans']) {
    const { status, text } = await s.call('GET', path, undefined, { cookie })
    assert.equal(status, 200, path)
    assert.doesNotMatch(text, /77001234567|25000|15000|10000|скидка|price|paid|debt|phone/, path)
  }
  for (const path of ['/money', '/leads', '/settings', '/users', '/log', '/export/payments', '/export/clients'])
    assert.equal((await s.call('GET', path, undefined, { cookie })).status, 403, path)
  const writes: [string, string][] = [
    ['POST', '/clients'],
    ['PATCH', `/clients/${anna}`],
    ['POST', '/passes'],
    ['POST', '/payments'],
    ['DELETE', '/payments/1'],
    ['DELETE', '/passes/1'],
    ['PATCH', '/passes/1'],
    ['POST', '/users'],
    ['PUT', '/settings'],
    ['POST', `/clients/${anna}/erase`],
  ]
  for (const [method, path] of writes)
    assert.equal((await s.call(method, path, {}, { cookie })).status, 403, `${method} ${path}`)
  const booked = await s.call(
    'POST',
    '/visits',
    { clientId: anna, day: today(), time: '20:00', kind: 'group', status: 'came' },
    { cookie },
  )
  assert.equal(booked.status, 200, 'a coach still marks attendance')
})

test('an administrator runs the desk but not access or the client base export', async () => {
  const s = api()
  s.addUser('admin')
  const cookie = await s.signIn('admin')
  assert.equal((await s.call('GET', '/money', undefined, { cookie })).status, 200)
  for (const path of ['/users', '/settings', '/log', '/export/clients'])
    assert.equal((await s.call('GET', path, undefined, { cookie })).status, 403, path)
  const promote = await s.call('PATCH', `/users/${s.owner}`, { role: 'coach' }, { cookie })
  assert.equal(promote.status, 403)
})

test('disabling a person or resetting a password ends their sessions', async () => {
  const s = api()
  const admin = s.addUser('admin')
  const theirs = { cookie: await s.signIn('admin') }
  const cookie = await s.signIn('owner')
  assert.equal((await s.call('PATCH', `/users/${admin}`, { active: false }, { cookie })).status, 200)
  assert.equal((await s.call('GET', '/clients', undefined, theirs)).status, 401)
  assert.equal((await s.call('POST', '/login', { login: 'admin', password: PASSWORD })).status, 401)
  assert.equal(
    (await s.call('PATCH', `/users/${s.owner}`, { active: false }, { cookie })).status,
    409,
    'the owner cannot lock herself out',
  )
})

test('a double tap on a slow phone saves once', async () => {
  const s = api()
  const cookie = await s.signIn('owner')
  const pass = s.sell(s.client(), { soldOn: today() })
  const payment = { passId: pass, amount: 5000, method: 'cash', paidOn: today() }
  const once = { cookie, headers: { 'idempotency-key': 'abcdef123456' } }
  const [first, second] = await Promise.all([
    s.call('POST', '/payments', payment, once),
    s.call('POST', '/payments', payment, once),
  ])
  assert.deepEqual([first.status, second.status].sort(), [200, 409])
  assert.equal(s.db.get<{ n: number }>('SELECT count(*) AS n FROM payments')!.n, 1)
  // A refused form gives its key back, so a corrected one goes through.
  const retry = { cookie, headers: { 'idempotency-key': 'zyxwvu987654' } }
  assert.equal((await s.call('POST', '/payments', { ...payment, amount: 99000 }, retry)).status, 400)
  assert.equal((await s.call('POST', '/payments', payment, retry)).status, 200)
})

test('a sale and its first payment succeed or fail together', async () => {
  const s = api()
  const cookie = await s.signIn('owner')
  const sale = { clientId: s.client(), planId: 1, price: 25000, soldOn: today(), paid: 30000, method: 'kaspi' }
  assert.equal((await s.call('POST', '/passes', sale, { cookie })).status, 400)
  assert.equal(s.db.get<{ n: number }>('SELECT count(*) AS n FROM passes')!.n, 0)
})

test('the public form checks consent, drops bots and copies, and does not flood the desk', async () => {
  const { call, db } = api()
  const leads = () => db.all<{ name: string; phone: string }>('SELECT name, phone FROM leads ORDER BY id')
  assert.equal((await call('POST', '/public/leads', { ...lead, agree: false })).status, 400)
  assert.equal((await call('POST', '/public/leads', { ...lead, website: 'spam' })).status, 200)
  for (let i = 0; i < 10; i++) assert.equal((await call('POST', '/public/leads', { ...lead, phone: '12' })).status, 400)
  assert.equal(leads().length, 0)
  assert.equal((await call('POST', '/public/leads', lead)).status, 200, 'mistakes do not use up the attempts')
  assert.equal((await call('POST', '/public/leads', lead)).status, 200)
  assert.deepEqual({ ...leads()[0] }, { name: 'Анна', phone: '77001234567' })
  assert.equal(leads().length, 1)
  for (let i = 0; i < 3; i++) await call('POST', '/public/leads', { ...lead, message: `ещё ${i}` })
  assert.equal((await call('POST', '/public/leads', { ...lead, message: 'лишняя' })).status, 429)
})

test('a stranger who knows a number cannot rewrite the request behind it', async () => {
  const { call, db } = api()
  await call('POST', '/public/leads', lead)
  await call('POST', '/public/leads', { ...lead, name: 'Чужая', message: 'пишите на другой номер' }, { ip: '6.6.6.6' })
  const names = db.all<{ name: string }>('SELECT name FROM leads ORDER BY id').map((l) => l.name)
  assert.deepEqual(names, ['Анна', 'Чужая'])
})

test('a flood of sign-ins is turned away instead of queueing', async () => {
  const { call } = api()
  const flood = Array.from({ length: 60 }, (_, i) =>
    call('POST', '/login', { login: `u${i}`, password: 'x' }, { ip: `7.7.${i}.1` }),
  )
  const codes = (await Promise.all(flood)).map((r) => r.status)
  assert.ok(codes.filter((c) => c === 429).length >= 45, `turned away: ${codes.filter((c) => c === 429).length}`)
  assert.equal(
    (await call('POST', '/login', { login: 'owner', password: PASSWORD })).status,
    200,
    'and the door works right after',
  )
})

test('nobody can lock a person out of a device she already uses', async () => {
  const s = api()
  const first = await s.call('POST', '/login', { login: 'owner', password: PASSWORD })
  const device = first.headers
    .getSetCookie()
    .find((c) => c.startsWith('__Host-device'))!
    .split(';')[0]
  for (let i = 0; i < 8; i++) await s.call('POST', '/login', { login: 'owner', password: 'x' })
  const attempt = (cookie?: string) => s.call('POST', '/login', { login: 'owner', password: PASSWORD }, { cookie })
  assert.equal((await attempt()).status, 429)
  assert.equal((await attempt('__Host-device=forged')).status, 429)
  assert.equal((await attempt(device)).status, 200)
  // The mark belongs to one login and one password, and is not a way in by itself.
  s.addUser('admin')
  assert.equal((await s.call('GET', '/clients', undefined, { cookie: device })).status, 401)
  const mark = device.split('=')[1]
  assert.ok(knowsDevice(s.db, 'owner', mark))
  assert.equal(knowsDevice(s.db, 'admin', mark), null)
  s.db.run("UPDATE users SET pass_hash = 'new.hash' WHERE login = 'owner'")
  assert.equal(knowsDevice(s.db, 'owner', mark), null)
})

test('an old password cannot slip a session past a reset', async () => {
  const s = api()
  const admin = s.addUser('admin')
  const login = s.call('POST', '/login', { login: 'admin', password: PASSWORD }, { ip: '8.8.4.4' })
  await new Promise((r) => setTimeout(r, 15)) // The old hash is being computed now.
  s.db.run("UPDATE users SET pass_hash = 'new.hash' WHERE id = ?", admin)
  assert.equal((await login).status, 401)
  assert.equal(s.db.get<{ n: number }>('SELECT count(*) AS n FROM sessions')!.n, 0)
})

test('one home or office on IPv6 counts as one caller', () => {
  assert.equal(network('2001:db8::1:2:3:4'), network('2001:db8::2:2:3:4'))
  assert.equal(network('2001:db8:1:1200::1'), network('2001:db8:1:12ff:9:9:9:9'))
  assert.notEqual(network('2001:db8:1:1200::1'), network('2001:db8:1:1300::1'))
  assert.equal(network('::ffff:10.0.0.7'), '10.0.0.7')
  assert.equal(network('10.0.0.7'), '10.0.0.7')
})

test('a corrected form is not mistaken for the first one', async () => {
  const s = api()
  const cookie = await s.signIn('owner')
  const pass = s.sell(s.client(), { soldOn: today() })
  const once = { cookie, headers: { 'idempotency-key': 'lost-answer-1' } }
  const payment = { passId: pass, amount: 5000, method: 'cash', paidOn: today() }
  await s.call('POST', '/payments', payment, once)
  assert.equal((await s.call('POST', '/payments', payment, once)).json.code, 'repeat')
  const corrected = await s.call('POST', '/payments', { ...payment, amount: 6000 }, once)
  assert.equal(corrected.status, 409)
  assert.equal(corrected.json.code, undefined)
})

test('erasing finds every request she ever sent, under old numbers too, and leaves a trace of who did it', async () => {
  const s = api()
  const cookie = await s.signIn('owner')
  const anna = s.client('Анна Секретная', '77001234567')
  await s.call('POST', '/public/leads', { ...lead, name: 'Анна Секретная', message: 'второй раз' })
  await s.call('PATCH', `/clients/${anna}`, { name: 'Анна Секретная', phone: '87009998877' }, { cookie })
  await s.call('POST', `/clients/${anna}/erase`, {}, { cookie })
  const tables = s.db.all<{ name: string }>("SELECT name FROM sqlite_schema WHERE type = 'table'")
  const everything = tables.map((t) => JSON.stringify(s.db.all(`SELECT * FROM ${t.name}`))).join()
  assert.doesNotMatch(everything, /Секретная|77001234567|77009998877|второй раз/)
  const log = (await s.call('GET', '/log', undefined, { cookie })).text
  assert.match(log, /Изменена карточка \(телефон\)/)
  assert.match(log, /Удалены персональные данные/)
})

test('the public page gets prices and free places, never names', async () => {
  const s = api()
  s.client('Анна Секретная', '77001234567')
  const { status, text, headers } = await s.call('GET', '/public')
  assert.equal(status, 200)
  assert.doesNotMatch(text, /Секретная|77001234567/)
  assert.match(headers.get('content-security-policy')!, /default-src 'self'.*frame-ancestors 'none'/)
})

test('first setup needs the console code and works once', async () => {
  const s = api()
  const form = { code: 'setup-code', name: 'Г', login: 'gg.owner', password: PASSWORD }
  assert.equal((await s.call('POST', '/setup', form)).status, 409)
  s.db.run('DELETE FROM users')
  assert.equal((await s.call('POST', '/setup', { ...form, code: 'wrong-code' })).status, 403)
  assert.equal((await s.call('POST', '/setup', { ...form, password: 'коротко' })).status, 400)
  assert.equal((await s.call('POST', '/setup', form)).status, 200)
})

test('broken input gets a clear refusal, not a crash', async () => {
  const s = api()
  const cookie = await s.signIn('owner')
  const bad: [string, string, unknown][] = [
    ['POST', '/clients', 'не json'],
    ['POST', '/clients', []],
    ['POST', '/clients', { name: { $gt: '' } }],
    ['POST', '/clients', { name: 'x'.repeat(81) }],
    ['POST', '/payments', { passId: 1, amount: 1.5 }],
    ['POST', '/payments', { passId: 1, amount: -1 }],
    ['PATCH', '/clients/1e999', { name: 'x' }],
    ['GET', "/day/2026-10-14'--", undefined],
    ['GET', '/money?month=2026-13', undefined],
    ['PUT', '/settings', { mapUrl: 'javascript:alert(1)' }],
  ]
  for (const [method, path, body] of bad) {
    const { status, json } = await s.call(method, path, body, { cookie })
    assert.ok(status >= 400 && status < 500 && json.error, `${method} ${path} → ${status}`)
  }
  assert.equal((await s.call('POST', '/clients', { name: 'x', note: 'я'.repeat(40_000) }, { cookie })).status, 400)
})

test('a login typed with a capital Cyrillic letter opens the door', async () => {
  const s = api()
  const cookie = await s.signIn('owner')
  const person = { name: 'Алия', login: 'Алия', role: 'admin', password: PASSWORD }
  assert.equal((await s.call('POST', '/users', person, { cookie })).status, 200)
  assert.equal((await s.call('POST', '/users', { ...person, login: 'АЛИЯ' }, { cookie })).status, 409)
  for (const login of ['Алия', 'алия'])
    assert.equal((await s.call('POST', '/login', { login, password: PASSWORD })).status, 200)
})

test('wrong guesses on one known device do not stop another', async () => {
  const s = api()
  const mark = async () => {
    const r = await s.call('POST', '/login', { login: 'owner', password: PASSWORD })
    return r.headers
      .getSetCookie()
      .find((c) => c.startsWith('__Host-device'))!
      .split(';')[0]
  }
  const [shared, own] = [await mark(), await mark()]
  const attempt = (cookie: string, password: string) =>
    s.call('POST', '/login', { login: 'owner', password }, { cookie })
  for (let i = 0; i < 20; i++) await attempt(shared, 'x')
  assert.equal((await attempt(shared, PASSWORD)).status, 429)
  assert.equal((await attempt(own, PASSWORD)).status, 200)
})

test('an owner resetting a password wins over a change already on its way', async () => {
  const s = api()
  const admin = s.addUser('admin')
  const cookie = await s.signIn('admin')
  const change = s.call('POST', '/password', { current: PASSWORD, next: 'мой новый пароль' }, { cookie })
  await new Promise((r) => setTimeout(r, 15))
  s.db.run("UPDATE users SET pass_hash = 'new.hash' WHERE id = ?", admin)
  assert.notEqual((await change).status, 200)
  assert.equal(s.db.get<{ h: string }>('SELECT pass_hash AS h FROM users WHERE id = ?', admin)!.h, 'new.hash')
})

test('erasing also finds requests left under the number she first typed', async () => {
  const s = api()
  const cookie = await s.signIn('owner')
  await s.call('POST', '/public/leads', { ...lead, message: 'первая' })
  await s.call('POST', '/public/leads', { ...lead, message: 'вторая' })
  const card = await s.call('POST', '/clients', { name: 'Анна', phone: '87009998877', leadId: 1 }, { cookie })
  await s.call('POST', `/clients/${card.json.id}/erase`, {}, { cookie })
  assert.doesNotMatch(JSON.stringify(s.db.all('SELECT * FROM leads')), /77001234567|вторая/)
})

test('one provider block cannot use up the requests of the whole city', async () => {
  const { call } = api()
  const send = (ip: string, i: number) => call('POST', '/public/leads', { ...lead, message: `${i}` }, { ip })
  const codes = []
  for (let i = 0; i < 45; i++) codes.push((await send(`2001:db8:1:${(i * 256).toString(16)}::1`, i)).status)
  assert.equal(codes.filter((c) => c === 200).length, 40)
  assert.equal((await send('9.9.9.9', 99)).status, 200)
})
