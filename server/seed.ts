/* Fills data/demo.db with an invented studio: made-up people, unassigned phone numbers, a made-up timetable. */
import { rmSync } from 'node:fs'
import { addDays, today, weekday } from '../src/shared/dates.ts'
import type { Kind } from '../src/shared/types.ts'
import { hashPassword } from './auth.ts'
import * as crm from './crm.ts'
import { openDb } from './db.ts'
import { DEMO } from './demo-user.ts'

const path = process.argv[2] ?? 'data/demo.db'
for (const suffix of ['', '-wal', '-shm']) rmSync(path + suffix, { force: true })
const db = openDb(path)

let state = 7
const random = () => (state = (state * 48271) % 2147483647) / 2147483647
const now = today()

const people: [name: string, days: number[], time: string, kind: Kind, since: number, goal: string][] = [
  ['Айгерим Т.', [0, 2, 4], '10:00', 'group', 150, 'Снизить вес'],
  ['Динара К.', [0, 2, 4], '10:00', 'group', 140, 'Укрепить мышцы'],
  ['Жанна С.', [0, 2, 4], '19:00', 'group', 130, 'Снизить вес'],
  ['Мадина О.', [0, 2, 4], '19:00', 'group', 128, 'Осанка'],
  ['Асель Б.', [1, 3], '18:00', 'group', 120, 'Укрепить мышцы'],
  ['Сауле Н.', [1, 3], '18:00', 'group', 118, 'Самочувствие'],
  ['Камила Р.', [0, 2], '19:00', 'group', 110, 'Снизить вес'],
  ['Алия Ж.', [1, 3], '12:00', 'solo', 105, 'После родов'],
  ['Гульнара М.', [0, 2, 4], '10:00', 'group', 98, 'Самочувствие'],
  ['Томирис А.', [2, 4], '19:00', 'group', 92, 'Укрепить мышцы'],
  ['Лаура Е.', [1, 3, 5], '18:00', 'group', 86, 'Снизить вес'],
  ['Дана И.', [0, 4], '19:00', 'group', 80, 'Осанка'],
  ['Меруерт Ш.', [1, 3], '10:00', 'solo', 74, 'Снизить вес'],
  ['Айнур Г.', [0, 2, 4], '19:00', 'group', 66, 'Снизить вес'],
  ['Салтанат У.', [1, 3], '18:00', 'group', 60, 'Самочувствие'],
  ['Карина Д.', [5], '11:00', 'group', 58, 'Укрепить мышцы'],
  ['Индира В.', [0, 2, 4], '10:00', 'group', 45, 'Снизить вес'],
  ['Зарина Л.', [1, 3], '18:00', 'group', 38, 'Осанка'],
  ['Наргиз Ф.', [0, 2], '10:00', 'group', 30, 'Укрепить мышцы'],
  ['Ботагоз Х.', [2, 5], '19:00', 'group', 24, 'Снизить вес'],
  ['Молдир П.', [1, 4], '18:00', 'group', 16, 'Самочувствие'],
  ['Ляззат Ч.', [0, 2], '19:00', 'group', 9, 'Снизить вес'],
]
/** These stopped coming, so the lists of the lost and of debtors have somebody in them. */
const stopped: Record<string, number> = { 'Гульнара М.': 27, 'Карина Д.': 33 }

const owner = db.run(
  'INSERT INTO users (login, name, role, pass_hash) VALUES (?, ?, ?, ?)',
  DEMO.login,
  'Гаухар',
  'owner',
  await hashPassword(DEMO.password),
).id
const coach = db.run(
  'INSERT INTO users (login, name, role, pass_hash) VALUES (?, ?, ?, ?)',
  DEMO.coach,
  'Тренер',
  'coach',
  await hashPassword(DEMO.password),
).id

db.tx(() => {
  const slots = new Map<string, number>()
  const slot = (day: number, time: string, kind: Kind, capacity: number) =>
    slots.set(
      `${day} ${time}`,
      db.run(
        'INSERT INTO slots (weekday, time, kind, capacity, coach_id) VALUES (?, ?, ?, ?, ?)',
        day,
        time,
        kind,
        capacity,
        kind === 'solo' ? coach : owner,
      ).id,
    )
  for (const day of [0, 2, 4]) {
    slot(day, '10:00', 'group', 8)
    slot(day, '19:00', 'group', 8)
  }
  for (const day of [1, 3]) {
    slot(day, '10:00', 'solo', 1)
    slot(day, '12:00', 'solo', 1)
    slot(day, '18:00', 'group', 8)
  }
  slot(5, '11:00', 'group', 10)

  people.forEach(([name, days, time, kind, since, goal], i) => {
    const phone = `77000000${String(i + 1).padStart(3, '0')}`
    const clientId = crm.addClient(db, { name, phone, goal, note: '' })
    db.run('UPDATE clients SET created_at = ? WHERE id = ?', addDays(now, -since), clientId)
    const end = stopped[name] ? -stopped[name] : 6
    for (let n = -since; n <= end; n++) {
      const day = addDays(now, n)
      if (!days.includes(weekday(day))) continue
      const slotId = slots.get(`${weekday(day)} ${time}`) ?? null
      const passes = crm.clientCard(db, clientId).passes
      const left = passes.reduce((total, p) => total + p.sessions - p.used, 0)
      if (left === 0 && n <= 0 && !(passes.length && n > -5)) {
        const price = kind === 'group' ? 25000 : 35000
        const chance = random()
        const passId = crm.sellPass(db, owner, {
          clientId,
          planId: kind === 'group' ? 1 : 2,
          price,
          usedBefore: 0,
          soldOn: day,
          dueOn: chance > 0.72 ? addDays(day, 14) : null,
          saleNote: '',
        })
        const first = chance > 0.93 ? 0 : chance > 0.72 ? 10000 : price
        const method = random() > 0.3 ? 'kaspi' : 'cash'
        if (first) crm.pay(db, owner, { passId, amount: first, method, paidOn: day })
        // Old debts are mostly settled two weeks later.
        const later = addDays(day, 14)
        if (first < price && later <= addDays(now, -20))
          crm.pay(db, owner, { passId, amount: price - first, method: 'kaspi', paidOn: later })
      }
      const visitId = crm.book(db, { clientId, day, slotId, time, kind }, true)
      const early = n === 0 && time < '13:00' && random() > 0.35
      if (n < 0 || early) crm.mark(db, owner, visitId, random() > 0.1 ? 'came' : 'missed')
    }
  })

  const lead = (name: string, tail: string, kind: string, message: string, status: string, hours: number) =>
    db.run(
      'INSERT INTO leads (name, phone, kind, message, status, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      name,
      `77000000${tail}`,
      kind,
      message,
      status,
      new Date(Date.now() - hours * 3_600_000).toISOString(),
    )
  lead('Акмарал', '101', 'group', 'По вечерам, после 18:00', 'new', 2)
  lead('Перизат', '102', 'unsure', 'Можно прийти посмотреть?', 'new', 20)
  lead('Шолпан', '103', 'solo', '', 'called', 50)

  db.run("INSERT INTO settings VALUES ('demo', ?)", process.env.DEMO_PASSWORD ? 'own password' : 'open password')
  db.run('DELETE FROM log')
  crm.log(db, owner, 'Создана демонстрационная студия')
})
db.close()
console.log(
  `Демо-база готова: ${path}. Логин записан в server/demo-user.ts, пароль ${process.env.DEMO_PASSWORD ? 'в DEMO_PASSWORD' : 'там же'}.`,
)
