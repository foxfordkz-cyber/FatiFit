import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, mock, test } from 'node:test'
import * as crm from '../server/crm.ts'
import { openDb } from '../server/db.ts'
import { addDays, addMonths, isDay, monthEnd, today, weekday } from '../src/shared/dates.ts'
import { pace, renewals } from '../src/shared/forecast.ts'
import { normalizePhone } from '../src/shared/format.ts'
import { cleanInfo } from '../src/shared/public-info.ts'
import type { PublicInfo } from '../src/shared/types.ts'
import { freeze, studio } from './helpers.ts'

beforeEach(() => freeze())
afterEach(() => mock.timers.reset())

test('dates follow Astana, not the server clock', () => {
  mock.timers.setTime(Date.parse('2026-10-14T18:59:00Z'))
  assert.equal(today(), '2026-10-14')
  mock.timers.setTime(Date.parse('2026-10-14T19:00:00Z'))
  assert.equal(today(), '2026-10-15')
  assert.equal(weekday('2026-10-12'), 0)
  assert.equal(weekday('2026-10-18'), 6)
  assert.equal(monthEnd('2028-02'), '2028-02-29')
  assert.equal(addMonths('2026-12', 1), '2027-01')
  assert.equal(isDay('2026-02-30'), false)
})

test('phone numbers are kept in one form', () => {
  for (const raw of ['8 700 123 45 67', '+7 (700) 123-45-67', '7001234567'])
    assert.equal(normalizePhone(raw), '77001234567')
  for (const raw of ['123', '+1 202 555 0100 22', '']) assert.equal(normalizePhone(raw), null)
})

test('coming to a training spends one session, taking the mark back returns it', () => {
  const s = studio()
  const anna = s.client()
  s.sell(anna)
  const visit = s.came(anna, '2026-10-05')
  assert.equal(s.row(anna).left, 9)
  crm.mark(s.db, s.owner, visit, 'came')
  assert.equal(s.row(anna).left, 9, 'a second tap must not spend a second session')
  crm.mark(s.db, s.owner, visit, 'booked')
  assert.equal(s.row(anna).left, 10)
})

test('a missed training is free unless the studio charges for it', () => {
  const s = studio()
  const anna = s.client()
  s.sell(anna)
  const visit = s.came(anna, '2026-10-05')
  crm.mark(s.db, s.owner, visit, 'missed')
  assert.equal(s.row(anna).left, 10)
  crm.saveSettings(s.db, { phone: '', whatsapp: '', mapUrl: '', chargeMissed: true, publish: false, remote: false })
  crm.mark(s.db, s.owner, visit, 'missed')
  assert.equal(s.row(anna).left, 9)
})

test('sessions come off the oldest pass of the same format', () => {
  const s = studio()
  const anna = s.client()
  const old = s.sell(anna, { usedBefore: 9, soldOn: '2026-09-01' })
  const fresh = s.sell(anna, { soldOn: '2026-10-01' })
  s.came(anna, '2026-10-05')
  s.came(anna, '2026-10-06')
  s.came(anna, '2026-10-07', '10:00', 'solo')
  const passes = crm.clientCard(s.db, anna).passes
  assert.equal(passes.find((p) => p.id === old)!.used, 10)
  assert.equal(passes.find((p) => p.id === fresh)!.used, 1)
  assert.equal(s.row(anna).withoutPass, 1, 'a personal training does not come off a group pass')
})

test('trainings without a pass are taken off the next one sold', () => {
  const s = studio()
  const anna = s.client()
  s.came(anna, '2026-10-05')
  s.came(anna, '2026-10-07')
  assert.equal(s.row(anna).withoutPass, 2)
  s.sell(anna, { soldOn: '2026-10-08' })
  assert.equal(s.row(anna).withoutPass, 0)
  assert.equal(s.row(anna).left, 8)
})

test('debt is the price minus what was paid, and a cancelled payment brings it back', () => {
  const s = studio()
  const anna = s.client()
  const pass = s.sell(anna)
  assert.equal(s.row(anna).debt, 25000)
  const payment = s.pay(pass, 10000)
  assert.equal(s.row(anna).debt, 15000)
  assert.throws(() => s.pay(pass, 15001), /Осталось доплатить/)
  crm.voidPayment(s.db, s.owner, payment)
  assert.equal(s.row(anna).debt, 25000)
  assert.throws(() => crm.voidPayment(s.db, s.owner, payment), /уже отменена/)
  s.pay(pass, 25000)
  assert.equal(s.row(anna).debt, 0)
  assert.throws(() => s.pay(pass, 1), /оплачен полностью/)
})

test('changing a plan price does not touch passes already sold', () => {
  const s = studio()
  const anna = s.client()
  s.sell(anna)
  s.db.run('UPDATE plans SET price = 99000 WHERE id = 1')
  assert.equal(s.row(anna).debt, 25000)
})

test('a sale can be cancelled only after its payments, and visits stay', () => {
  const s = studio()
  const anna = s.client()
  const pass = s.sell(anna)
  const payment = s.pay(pass, 5000)
  s.came(anna, '2026-10-05')
  assert.throws(() => crm.cancelPass(s.db, s.owner, pass), /Сначала отмените/)
  crm.voidPayment(s.db, s.owner, payment)
  crm.cancelPass(s.db, s.owner, pass)
  assert.equal(s.row(anna).debt, 0)
  assert.equal(s.row(anna).withoutPass, 1)
})

test('sessions used before the CRM cannot push a pass over its size', () => {
  const s = studio()
  const anna = s.client()
  const pass = s.sell(anna)
  s.came(anna, '2026-10-05')
  crm.editPass(s.db, s.owner, pass, { usedBefore: 9, dueOn: null, saleNote: '' })
  assert.equal(s.row(anna).left, 0)
  assert.throws(() => crm.editPass(s.db, s.owner, pass, { usedBefore: 10, dueOn: null, saleNote: '' }), /не больше 9/)
})

test('a full group refuses one more until the desk insists', () => {
  const s = studio()
  const slot = s.db.run("INSERT INTO slots (weekday, time, kind, capacity) VALUES (2, '19:00', 'group', 1)").id
  const place = (clientId: number, force = false) =>
    crm.book(s.db, { clientId, day: '2026-10-14', slotId: slot, time: '', kind: 'group' }, force)
  const anna = s.client()
  place(anna)
  assert.throws(() => place(anna), /Мест нет/)
  assert.throws(() => place(anna, true), /уже записана/)
  const vera = s.client('Вера')
  assert.throws(() => place(vera), { code: 'full' })
  place(vera, true)
  assert.equal(crm.dayView(s.db, '2026-10-14').groups[0].visits.length, 2)
  assert.throws(
    () => crm.book(s.db, { clientId: vera, day: '2026-10-15', slotId: slot, time: '', kind: 'group' }),
    /нет в расписании/,
  )
})

test('a removed training keeps its history and leaves the timetable', () => {
  const s = studio()
  const slot = s.db.run("INSERT INTO slots (weekday, time, kind, capacity) VALUES (2, '19:00', 'group', 5)").id
  crm.book(s.db, { clientId: s.client(), day: '2026-10-07', slotId: slot, time: '', kind: 'group' })
  s.db.run("UPDATE slots SET archived_at = '2026-10-10' WHERE id = ?", slot)
  assert.equal(crm.dayView(s.db, '2026-10-07').groups[0].visits.length, 1)
  assert.equal(crm.dayView(s.db, '2026-10-14').groups.length, 0)
})

test('the future cannot be marked as attended', () => {
  const s = studio()
  const id = crm.book(s.db, { clientId: s.client(), day: '2026-10-15', slotId: null, time: '10:00', kind: 'group' })
  assert.throws(() => crm.mark(s.db, s.owner, id, 'came'), /ещё не прошла/)
})

test('pace is measured from real visits and guessed when there are too few', () => {
  const now = '2026-10-14'
  assert.deepEqual(pace(['2026-10-12'], now), { perWeek: 2, guess: true })
  const thrice = Array.from({ length: 30 }, (_, i) => addDays(now, -i * 2 - 1))
  assert.equal(pace(thrice, now).perWeek, 3.5)
  const newcomer = ['2026-10-05', '2026-10-07', '2026-10-09', '2026-10-12']
  assert.equal(pace(newcomer, now).perWeek.toFixed(1), '2.8')
})

test('renewals land when sessions run out and repeat after that', () => {
  const member = {
    clientId: 1,
    client: 'Анна',
    phone: null,
    kind: 'group' as const,
    left: 4,
    price: 25000,
    sessions: 10,
    soldOn: '2026-10-01',
    visits: ['2026-10-12'],
  }
  const list = renewals([member], '2026-10-14', '2026-10-14', '2026-12-31')
  assert.deepEqual(
    list.map((r) => r.date),
    ['2026-10-28', '2026-12-02'],
  )
  assert.equal(
    renewals([{ ...member, visits: [], soldOn: '2026-09-01' }], '2026-10-14', '2026-10-14', '2026-12-31').length,
    0,
  )
  assert.equal(renewals([{ ...member, left: 0 }], '2026-10-14', '2026-10-14', '2026-10-31')[0].date, '2026-10-14')
})

test('the month adds up: received, debts falling due, renewals', () => {
  const s = studio()
  const anna = s.client()
  s.pay(s.sell(anna, { dueOn: '2026-10-20' }), 10000) // 15 000 due this month
  const vera = s.client('Вера')
  s.sell(vera, { soldOn: '2026-10-13', dueOn: '2026-11-05' }) // 25 000 due next month
  const olga = s.client('Ольга')
  s.pay(s.sell(olga, { usedBefore: 9, soldOn: '2026-10-10' }), 25000, '2026-10-10') // one session left: renews
  const { forecast, next, byMethod, history } = crm.moneyView(s.db, '2026-10')
  assert.equal(forecast!.received, 35000)
  assert.equal(forecast!.debts, 15000)
  assert.deepEqual(
    forecast!.list.map((r) => r.client),
    ['Ольга'],
  )
  assert.equal(forecast!.total, 35000 + 15000 + 25000)
  assert.equal(next!.debts, 25000)
  assert.equal(byMethod.kaspi, 35000)
  assert.equal(history.at(-1)!.received, 35000)
  assert.equal(crm.moneyView(s.db, '2026-09').forecast, null)
})

test('erasing a client removes the person and keeps the sums', () => {
  const s = studio()
  const anna = s.client('Анна Секретная', '77001234567')
  s.pay(s.sell(anna, { saleNote: 'личное' }), 25000)
  s.db.run("INSERT INTO leads (name, phone, kind, created_at) VALUES ('Анна', '77001234567', 'group', '2026-10-01')")
  crm.eraseClient(s.db, anna)
  const dump = JSON.stringify([
    crm.clientCard(s.db, anna),
    s.db.all('SELECT * FROM leads'),
    s.db.all('SELECT * FROM log'),
  ])
  assert.doesNotMatch(dump, /77001234567|личное|Секретная/)
  assert.equal(crm.moneyView(s.db, '2026-10').forecast!.received, 25000)
})

test('a spreadsheet never runs what a client typed', () => {
  const text = crm.csv([['=HYPERLINK("http://x")', '+7', 'обычное; имя', -5, 'Анна,=1+1', 'строка\n=2+5,x', '2 - 3']])
  assert.equal(text, '\uFEFF"\'=HYPERLINK(""http://x"")";\'+7;"обычное; имя";-5;Анна,\'=1+1;строка =2+5,x;2 - 3\r\n')
})

test('a copy of the database is made once a day, two weeks are kept, and a broken half is thrown away', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fatifit-'))
  const { db } = studio()
  for (let day = 1; day <= 16; day++)
    writeFileSync(join(dir, `fatifit-2026-09-${String(day).padStart(2, '0')}.db`), 'old')
  writeFileSync(join(dir, 'fatifit.part'), 'the drive was pulled out here')
  writeFileSync(join(dir, 'photo.jpg'), 'not ours')
  db.backup(dir)
  db.backup(dir)
  const files = readdirSync(dir)
  assert.equal(files.filter((f) => f.endsWith('.db')).length, 14)
  assert.ok(files.includes(`fatifit-${today()}.db`) && files.includes('photo.jpg') && !files.includes('fatifit.part'))
  const copy = openDb(join(dir, `fatifit-${today()}.db`))
  assert.equal(copy.get<{ n: number }>('SELECT count(*) AS n FROM users')!.n, 1)
  copy.close()
  rmSync(dir, { recursive: true })
})

test('the public site takes prices and times from the CRM and nothing about people', () => {
  const s = studio()
  s.db.run("INSERT INTO slots (weekday, time, kind, capacity) VALUES (2, '19:00', 'group', 8)")
  crm.saveSettings(s.db, {
    phone: '',
    whatsapp: '77001234567',
    mapUrl: '',
    chargeMissed: false,
    publish: true,
    remote: false,
  })
  const slot = s.db.get<{ id: number }>('SELECT id FROM slots')!.id
  crm.book(s.db, { clientId: s.client('Анна'), day: '2026-10-14', slotId: slot, time: '19:00', kind: 'group' })
  const info: PublicInfo = JSON.parse(JSON.stringify(crm.publicInfo(s.db)))
  assert.ok(!JSON.stringify(info).includes('Анна'))
  assert.deepEqual(info.slots, [{ weekday: 2, time: '19:00', kind: 'group', capacity: 8, left: 7 }])
  assert.deepEqual(cleanInfo(info), info)

  const extra = { ...info, clients: ['Анна'], slots: [{ ...info.slots[0], who: 'Анна' }] }
  assert.deepEqual(cleanInfo(extra), info)
  for (const broken of [
    null,
    [],
    {},
    { ...info, mapUrl: 'javascript:alert(1)' },
    { ...info, whatsapp: '7700<b>' },
    { ...info, day: 'вчера' },
    { ...info, slots: [{ ...info.slots[0], time: '25:00' }] },
    { ...info, slots: [{ ...info.slots[0], left: 9 }] },
    { ...info, plans: [{ ...info.plans[0], price: -1 }] },
  ])
    assert.equal(cleanInfo(broken), null)
})
