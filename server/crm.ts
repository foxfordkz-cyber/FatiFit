import { addDays, addMonths, monthEnd, monthOf, today, weekday } from '../src/shared/dates.ts'
import { renewals, type Member } from '../src/shared/forecast.ts'
import { money, showPhone } from '../src/shared/format.ts'
import type {
  Copies,
  Client,
  ClientCard,
  ClientRow,
  Day,
  DayGroup,
  Debt,
  Forecast,
  Kind,
  Method,
  Money,
  Pass,
  Payment,
  PublicInfo,
  Settings,
  Slot,
  Visit,
  VisitStatus,
} from '../src/shared/types.ts'
import type { DB } from './db.ts'
import { need } from './errors.ts'

/* The studio's rules. Every writing function expects to run inside a transaction opened by the caller. */

const PASS = `id, client_id AS clientId, name, kind, sessions, used, used_before AS usedBefore,
  sold_on AS soldOn, due_on AS dueOn, note AS saleNote, price, paid`
type FullPass = Required<Pass>

const leftOf = (p: Pass) => p.sessions - p.used
const debtOf = (p: FullPass) => Math.max(0, p.price - p.paid)
const sum = <T>(list: T[], value: (item: T) => number) => list.reduce((total, item) => total + value(item), 0)

export function log(db: DB, userId: number, what: string, clientId: number | null = null) {
  db.run(
    'INSERT INTO log (at, user_id, what, client_id) VALUES (?, ?, ?, ?)',
    new Date().toISOString(),
    userId,
    what,
    clientId,
  )
}

/* Settings */

export function getSettings(db: DB): Settings {
  const all = Object.fromEntries(
    db.all<{ key: string; value: string }>('SELECT key, value FROM settings').map((r) => [r.key, r.value]),
  )
  return {
    phone: all.phone ?? '',
    whatsapp: all.whatsapp ?? '',
    mapUrl: all.mapUrl ?? '',
    chargeMissed: all.chargeMissed === '1',
    publish: all.publish === '1',
    remote: all.remote === '1',
  }
}

export function saveSettings(db: DB, next: Settings) {
  for (const [key, value] of Object.entries(next))
    db.run(
      'INSERT INTO settings VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      key,
      typeof value === 'boolean' ? String(Number(value)) : value,
    )
}

/** When the database was last copied to its own disk and to a flash drive. */
export function getCopies(db: DB): Copies {
  const day = (key: string) => db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key)?.value ?? null
  return { copy: day('copy'), flashCopy: day('flashCopy') }
}

export function setCopy(db: DB, key: keyof Copies) {
  const day = today()
  if (getCopies(db)[key] !== day)
    db.run('INSERT INTO settings VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, day)
}

/* Clients */

const CLIENT = 'id, name, phone, goal, note, created_at AS createdAt, archived_at AS archivedAt'

export function getClient(db: DB, id: number) {
  const client = db.get<Client>(`SELECT ${CLIENT} FROM clients WHERE id = ?`, id)
  need(client, 'Клиентка не найдена.', 404)
  return client
}

export type ClientInput = { name: string; phone: string | null; goal: string; note: string }

function freePhone(db: DB, phone: string | null, exceptId: number) {
  const other = phone && db.get<Client>('SELECT id, name FROM clients WHERE phone = ? AND id <> ?', phone, exceptId)
  need(!other, `Этот номер уже записан: ${other ? other.name : ''}. Сохранить ещё одну карточку?`, 409, 'duplicate')
}

/** Requests from the site belong to the person behind the number, so erasing her later finds all of them. */
const claimLeads = (db: DB, clientId: number, phone: string | null) =>
  phone && db.run('UPDATE leads SET client_id = ? WHERE phone = ? AND client_id IS NULL', clientId, phone)

export function addClient(db: DB, input: ClientInput, force = false) {
  if (!force) freePhone(db, input.phone, 0)
  const { id } = db.run(
    'INSERT INTO clients (name, phone, goal, note, created_at) VALUES (?, ?, ?, ?, ?)',
    input.name,
    input.phone,
    input.goal,
    input.note,
    today(),
  )
  claimLeads(db, id, input.phone)
  return id
}

export function editClient(db: DB, by: number, id: number, input: ClientInput, force = false) {
  const before = getClient(db, id)
  if (!force) freePhone(db, input.phone, id)
  db.run(
    'UPDATE clients SET name = ?, phone = ?, goal = ?, note = ? WHERE id = ?',
    input.name,
    input.phone,
    input.goal,
    input.note,
    id,
  )
  claimLeads(db, id, before.phone)
  claimLeads(db, id, input.phone)
  const changed = [
    before.name !== input.name && 'имя',
    before.phone !== input.phone && 'телефон',
    before.goal !== input.goal && 'цель',
    before.note !== input.note && 'заметка',
  ].filter(Boolean)
  if (changed.length) log(db, by, `Изменена карточка (${changed.join(', ')})`, id)
}

export function archiveClient(db: DB, id: number, archived: boolean) {
  getClient(db, id)
  if (archived) db.run("DELETE FROM visits WHERE client_id = ? AND status = 'booked' AND day >= ?", id, today())
  db.run('UPDATE clients SET archived_at = ? WHERE id = ?', archived ? today() : null, id)
}

/** Removes everything that points at a person. Money and visit counts stay, so past months still add up. */
export function eraseClient(db: DB, id: number) {
  const { phone } = getClient(db, id)
  archiveClient(db, id, true)
  db.run('DELETE FROM leads WHERE client_id = ? OR phone = ?', id, phone ?? '')
  db.run("UPDATE passes SET note = '' WHERE client_id = ?", id)
  db.run("UPDATE clients SET name = ?, phone = NULL, goal = '', note = '' WHERE id = ?", `Удалённая клиентка ${id}`, id)
}

const allPasses = (db: DB, clientId?: number) =>
  clientId
    ? db.all<FullPass>(`SELECT ${PASS} FROM balances WHERE client_id = ? ORDER BY sold_on, id`, clientId)
    : db.all<FullPass>(`SELECT ${PASS} FROM balances ORDER BY sold_on, id`)

const groupBy = <T, K>(list: T[], key: (item: T) => K) => Map.groupBy(list, key)

function toRow(
  client: Client,
  passes: FullPass[],
  v: VisitSummary | undefined,
  next: NextVisit | undefined,
): ClientRow {
  const pass = passes.find((p) => leftOf(p) > 0) ?? passes.at(-1) ?? null
  return {
    ...client,
    pass: pass && {
      id: pass.id,
      name: pass.name,
      kind: pass.kind,
      sessions: pass.sessions,
      used: pass.used,
      price: pass.price,
      paid: pass.paid,
    },
    left: sum(passes, leftOf),
    withoutPass: v?.unpaid ?? 0,
    lastVisit: v?.last ?? null,
    nextVisit: next ? { day: next.day, time: next.time } : null,
    debt: sum(passes, debtOf),
  }
}

type VisitSummary = { clientId: number; last: string | null; unpaid: number }
type NextVisit = { clientId: number; day: string; time: string }

export function listClients(db: DB): ClientRow[] {
  const passes = groupBy(allPasses(db), (p) => p.clientId)
  const summary = new Map(
    db
      .all<VisitSummary>(
        `SELECT client_id AS clientId, max(day) AS last, sum(pass_id IS NULL) AS unpaid
         FROM visits WHERE status = 'came' GROUP BY client_id`,
      )
      .map((v) => [v.clientId, v]),
  )
  // The latest row wins in a Map, so read bookings from the last to the first.
  const next = new Map(
    db
      .all<NextVisit>(
        `SELECT client_id AS clientId, day, time FROM visits
         WHERE status = 'booked' AND day >= ? ORDER BY day DESC, time DESC`,
        today(),
      )
      .map((v) => [v.clientId, v]),
  )
  return db
    .all<Client>(`SELECT ${CLIENT} FROM clients`)
    .map((c) => toRow(c, passes.get(c.id) ?? [], summary.get(c.id), next.get(c.id)))
    .sort((a, b) => a.name.localeCompare(b.name, 'ru'))
}

export function clientCard(db: DB, id: number): ClientCard {
  getClient(db, id)
  return {
    client: listClients(db).find((c) => c.id === id)!,
    passes: allPasses(db, id).reverse(),
    visits: visitsWhere(db, 'v.client_id = ? ORDER BY v.day DESC, v.time DESC LIMIT 200', id),
    payments: paymentsWhere(db, 'y.pass_id IN (SELECT id FROM passes WHERE client_id = ?)', id),
  }
}

/* Requests from the site */

export function addLead(db: DB, lead: { name: string; phone: string; kind: string; message: string }) {
  // Anyone can type anyone's number, so a new request never replaces an earlier one. Only an exact copy is dropped.
  const same = db.get(
    "SELECT 1 FROM leads WHERE status = 'new' AND phone = ? AND name = ? AND kind = ? AND message = ?",
    lead.phone,
    lead.name,
    lead.kind,
    lead.message,
  )
  if (same) return
  const client = db.get<{ id: number }>('SELECT id FROM clients WHERE phone = ? ORDER BY id LIMIT 1', lead.phone)
  db.run(
    'INSERT INTO leads (name, phone, kind, message, created_at, client_id) VALUES (?, ?, ?, ?, ?, ?)',
    lead.name,
    lead.phone,
    lead.kind,
    lead.message,
    new Date().toISOString(),
    client?.id ?? null,
  )
}

export function winLead(db: DB, id: number, clientId: number) {
  db.run("UPDATE leads SET status = 'won', client_id = ? WHERE id = ?", clientId, id)
  // Her card may get a corrected number, so the requests left under the first one are tied to her as well.
  claimLeads(db, clientId, db.get<{ phone: string }>('SELECT phone FROM leads WHERE id = ?', id)?.phone ?? null)
}

/* Passes and payments */

const paymentsWhere = (db: DB, where: string, ...args: (string | number)[]) =>
  db.all<Payment>(
    `SELECT y.id, y.pass_id AS passId, p.client_id AS clientId, c.name AS client, p.name AS pass, y.amount, y.method,
       y.paid_on AS paidOn, coalesce(u.name, '') AS "by", v.name AS voidedBy
     FROM payments y JOIN passes p ON p.id = y.pass_id JOIN clients c ON c.id = p.client_id
     LEFT JOIN users u ON u.id = y.created_by LEFT JOIN users v ON v.id = y.voided_by
     WHERE ${where} ORDER BY y.paid_on DESC, y.id DESC`,
    ...args,
  )

function getPass(db: DB, id: number) {
  const pass = db.get<FullPass>(`SELECT ${PASS} FROM balances WHERE id = ?`, id)
  need(pass, 'Абонемент не найден.', 404)
  return pass
}

export type Sale = {
  clientId: number
  planId: number
  price: number
  usedBefore: number
  soldOn: string
  dueOn: string | null
  saleNote: string
}

export function sellPass(db: DB, by: number, sale: Sale) {
  const client = getClient(db, sale.clientId)
  need(!client.archivedAt, 'Карточка в архиве. Сначала верните её из архива.', 409)
  const plan = db.get<{ name: string; kind: Kind; sessions: number }>(
    'SELECT name, kind, sessions FROM plans WHERE id = ? AND active = 1',
    sale.planId,
  )
  need(plan, 'Такого абонемента больше нет. Выберите другой.', 404)
  need(sale.usedBefore <= plan.sessions, `В абонементе всего ${plan.sessions} тренировок.`)
  need(sale.soldOn <= today(), 'Дата продажи не может быть в будущем.')
  const { id } = db.run(
    `INSERT INTO passes (client_id, name, kind, price, sessions, used_before, sold_on, due_on, note, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    sale.clientId,
    plan.name,
    plan.kind,
    sale.price,
    plan.sessions,
    sale.usedBefore,
    sale.soldOn,
    sale.dueOn,
    sale.saleNote,
    by,
  )
  // Trainings she had while waiting for a pass are the first to come off it.
  db.run(
    `UPDATE visits SET pass_id = ? WHERE id IN (
       SELECT id FROM visits WHERE client_id = ? AND kind = ? AND status = 'came' AND pass_id IS NULL
       ORDER BY day, time LIMIT ?)`,
    id,
    sale.clientId,
    plan.kind,
    plan.sessions - sale.usedBefore,
  )
  log(db, by, `Продан абонемент «${plan.name}» за ${money(sale.price)}`, client.id)
  return id
}

export function editPass(
  db: DB,
  by: number,
  id: number,
  input: { usedBefore: number; dueOn: string | null; saleNote: string },
) {
  const pass = getPass(db, id)
  const visits = pass.used - pass.usedBefore
  need(
    input.usedBefore + visits <= pass.sessions,
    `По этому абонементу уже отмечено тренировок: ${visits}. До CRM могло пройти не больше ${pass.sessions - visits}.`,
  )
  db.run(
    'UPDATE passes SET used_before = ?, due_on = ?, note = ? WHERE id = ?',
    input.usedBefore,
    input.dueOn,
    input.saleNote,
    id,
  )
  if (input.usedBefore !== pass.usedBefore)
    log(db, by, `Изменён абонемент: прошло до учёта ${pass.usedBefore}, стало ${input.usedBefore}`, pass.clientId)
}

export function cancelPass(db: DB, by: number, id: number) {
  const pass = getPass(db, id)
  need(!pass.paid, 'По абонементу есть оплаты. Сначала отмените их.', 409)
  db.run('UPDATE visits SET pass_id = NULL WHERE pass_id = ?', id)
  db.run('UPDATE passes SET cancelled_at = ? WHERE id = ?', today(), id)
  log(db, by, `Отменена продажа «${pass.name}» за ${money(pass.price)}`, pass.clientId)
}

export function pay(db: DB, by: number, input: { passId: number; amount: number; method: Method; paidOn: string }) {
  const pass = getPass(db, input.passId)
  const debt = debtOf(pass)
  need(debt > 0, 'Этот абонемент уже оплачен полностью.', 409)
  need(input.amount <= debt, `Осталось доплатить ${money(debt)}. Больше внести нельзя.`)
  need(input.paidOn <= today(), 'Дата оплаты не может быть в будущем.')
  const { id } = db.run(
    'INSERT INTO payments (pass_id, amount, method, paid_on, created_by) VALUES (?, ?, ?, ?, ?)',
    input.passId,
    input.amount,
    input.method,
    input.paidOn,
    by,
  )
  log(db, by, `Принята оплата ${money(input.amount)}`, pass.clientId)
  return id
}

export function voidPayment(db: DB, by: number, id: number) {
  const [payment] = paymentsWhere(db, 'y.id = ?', id)
  need(payment, 'Оплата не найдена.', 404)
  need(!payment.voidedBy, 'Эта оплата уже отменена.', 409)
  db.run('UPDATE payments SET voided_by = ?, voided_at = ? WHERE id = ?', by, new Date().toISOString(), id)
  log(db, by, `Отменена оплата ${money(payment.amount)} от ${payment.paidOn}`, payment.clientId)
}

/* Visits */

const visitsWhere = (db: DB, where: string, ...args: (string | number)[]) =>
  db.all<Visit>(
    `SELECT v.id, v.client_id AS clientId, c.name AS client, c.phone, v.day, v.time, v.kind, v.slot_id AS slotId,
       v.status, v.pass_id AS passId,
       (SELECT coalesce(sum(b.sessions - b.used), 0) FROM balances b WHERE b.client_id = c.id AND b.kind = v.kind) AS "left",
       (SELECT coalesce(sum(max(0, b.price - b.paid)), 0) FROM balances b WHERE b.client_id = c.id) AS debt
     FROM visits v JOIN clients c ON c.id = v.client_id WHERE ${where}`,
    ...args,
  )

const SLOT = `s.id, s.weekday, s.time, s.kind, s.capacity, s.coach_id AS coachId, u.name AS coach`
const slotsWhere = (db: DB, where: string, ...args: (string | number)[]) =>
  db.all<Slot & { archived: string | null }>(
    `SELECT ${SLOT}, s.archived_at AS archived FROM slots s LEFT JOIN users u ON u.id = s.coach_id
     WHERE ${where} ORDER BY s.weekday, s.time, s.id`,
    ...args,
  )
export const listSlots = (db: DB): Slot[] => slotsWhere(db, 's.archived_at IS NULL')

export type Booking = {
  clientId: number
  day: string
  /** Either a place in the timetable, or a time and format for a training outside it. */
  slotId: number | null
  time: string
  kind: Kind
}

export function book(db: DB, input: Booking, force = false) {
  const client = getClient(db, input.clientId)
  need(!client.archivedAt, 'Карточка в архиве. Сначала верните её из архива.', 409)
  let { time, kind } = input
  if (input.slotId) {
    const slot = slotsWhere(db, 's.id = ? AND s.archived_at IS NULL', input.slotId)[0]
    need(slot && slot.weekday === weekday(input.day), 'Этой тренировки больше нет в расписании.', 404)
    ;({ time, kind } = slot)
    const { n } = db.get<{ n: number }>(
      "SELECT count(*) AS n FROM visits WHERE slot_id = ? AND day = ? AND status <> 'missed'",
      slot.id,
      input.day,
    )!
    need(force || n < slot.capacity, `Мест нет: записано ${n} из ${slot.capacity}. Всё равно записать?`, 409, 'full')
  }
  const same = db.get('SELECT id FROM visits WHERE client_id = ? AND day = ? AND time = ?', client.id, input.day, time)
  need(!same, `${client.name} уже записана на это время.`, 409)
  return db.run(
    "INSERT INTO visits (client_id, slot_id, day, time, kind, status) VALUES (?, ?, ?, ?, ?, 'booked')",
    client.id,
    input.slotId,
    input.day,
    time,
    kind,
  ).id
}

/** Marking attendance is what spends a session: the oldest pass of the same format that still has one. */
export function mark(db: DB, by: number, id: number, status: VisitStatus) {
  const [visit] = visitsWhere(db, 'v.id = ?', id)
  need(visit, 'Запись не найдена.', 404)
  need(status === 'booked' || visit.day <= today(), 'Эта тренировка ещё не прошла.')
  const spends = status === 'came' || (status === 'missed' && getSettings(db).chargeMissed)
  const pass = spends
    ? (visit.passId ??
      db.get<{ id: number }>(
        'SELECT id FROM balances WHERE client_id = ? AND kind = ? AND used < sessions ORDER BY sold_on, id LIMIT 1',
        visit.clientId,
        visit.kind,
      )?.id ??
      null)
    : null
  db.run('UPDATE visits SET status = ?, pass_id = ? WHERE id = ?', status, pass, id)
  if (visit.status === 'came' && status !== 'came')
    log(db, by, `Снята отметка «Пришла» за ${visit.day}, ${visit.time}`, visit.clientId)
  return visitsWhere(db, 'v.id = ?', id)[0]
}

export function cancelVisit(db: DB, id: number) {
  const visit = db.get<{ status: VisitStatus }>('SELECT status FROM visits WHERE id = ?', id)
  need(visit, 'Запись не найдена.', 404)
  need(visit.status === 'booked', 'Сначала снимите отметку, потом удаляйте запись.', 409)
  db.run('DELETE FROM visits WHERE id = ?', id)
}

export function dayView(db: DB, date: string): Day {
  const visits = visitsWhere(db, 'v.day = ? ORDER BY c.name', date)
  const slots = slotsWhere(db, 's.weekday = ?', weekday(date))
  const groups: DayGroup[] = slots
    .map((s) => ({
      slotId: s.archived ? null : s.id,
      time: s.time,
      kind: s.kind,
      capacity: s.capacity,
      coach: s.coach,
      visits: visits.filter((v) => v.slotId === s.id),
      hidden: Boolean(s.archived),
    }))
    .filter((g) => !g.hidden || g.visits.length)
    .map(({ hidden: _, ...g }) => g)
  const outside = groupBy(
    visits.filter((v) => !slots.some((s) => s.id === v.slotId)),
    (v) => `${v.time} ${v.kind}`,
  )
  for (const list of outside.values())
    groups.push({ slotId: null, time: list[0].time, kind: list[0].kind, capacity: null, coach: null, visits: list })
  return {
    date,
    groups: groups.sort((a, b) => a.time.localeCompare(b.time)),
    received: received(db, date, date),
  }
}

/* Money */

const received = (db: DB, from: string, to: string) =>
  db.get<{ total: number }>(
    'SELECT coalesce(sum(amount), 0) AS total FROM payments WHERE voided_at IS NULL AND paid_on BETWEEN ? AND ?',
    from,
    to,
  )!.total

export function listDebts(db: DB): Debt[] {
  const clients = new Map(db.all<Client>(`SELECT ${CLIENT} FROM clients`).map((c) => [c.id, c]))
  return allPasses(db)
    .filter((p) => debtOf(p) > 0)
    .map((p) => {
      const c = clients.get(p.clientId)!
      return {
        clientId: c.id,
        client: c.name,
        phone: c.phone,
        passId: p.id,
        pass: p.name,
        amount: debtOf(p),
        dueOn: p.dueOn,
        soldOn: p.soldOn,
      }
    })
    .sort((a, b) => (a.dueOn ?? '0').localeCompare(b.dueOn ?? '0') || b.amount - a.amount)
}

function members(db: DB): Member[] {
  const plans = db.all<{ name: string; kind: Kind; price: number; sessions: number }>(
    'SELECT name, kind, price, sessions FROM plans WHERE active = 1 ORDER BY id',
  )
  const passes = allPasses(db)
  const visits = groupBy(
    db.all<{ clientId: number; kind: Kind; day: string }>(
      "SELECT client_id AS clientId, kind, day FROM visits WHERE status = 'came' AND day >= ?",
      addDays(today(), -90),
    ),
    (v) => `${v.clientId} ${v.kind}`,
  )
  return db.all<Client>(`SELECT ${CLIENT} FROM clients WHERE archived_at IS NULL`).flatMap((c) =>
    (['group', 'solo'] as const).flatMap((kind) => {
      const own = passes.filter((p) => p.clientId === c.id && p.kind === kind)
      const last = own.at(-1)
      if (!last) return []
      const plan = plans.find((p) => p.name === last.name) ?? plans.find((p) => p.kind === kind) ?? last
      return {
        clientId: c.id,
        client: c.name,
        phone: c.phone,
        kind,
        left: sum(own, leftOf),
        price: plan.price,
        sessions: plan.sessions,
        soldOn: last.soldOn,
        visits: (visits.get(`${c.id} ${kind}`) ?? []).map((v) => v.day),
      }
    }),
  )
}

function forecast(db: DB, month: string, debts: Debt[], people: Member[]): Forecast {
  const now = today()
  const current = month === monthOf(now)
  const start = `${month}-01`
  const end = monthEnd(month)
  // Overdue debts and debts without a date are expected this month, the rest when they fall due.
  const due = debts.filter((d) =>
    current ? !d.dueOn || d.dueOn <= end : d.dueOn && d.dueOn >= start && d.dueOn <= end,
  )
  const list = renewals(people, now, current ? now : start, end)
  const parts = {
    received: received(db, start, end),
    debts: sum(due, (d) => d.amount),
    renewals: sum(list, (r) => r.amount),
  }
  return { month, ...parts, total: parts.received + parts.debts + parts.renewals, list }
}

export function moneyView(db: DB, month: string): Money {
  const current = monthOf(today())
  const start = `${month}-01`
  const payments = paymentsWhere(db, 'y.paid_on BETWEEN ? AND ?', start, monthEnd(month))
  const live = payments.filter((p) => !p.voidedBy)
  const debts = listDebts(db)
  const people = month >= current ? members(db) : []
  const by = (method: Method) =>
    sum(
      live.filter((p) => p.method === method),
      (p) => p.amount,
    )
  return {
    month,
    payments,
    byMethod: { kaspi: by('kaspi'), cash: by('cash'), card: by('card') },
    debts,
    forecast: month >= current ? forecast(db, month, debts, people) : null,
    next: month === current ? forecast(db, addMonths(month, 1), debts, people) : null,
    history: Array.from({ length: 6 }, (_, i) => addMonths(current, i - 5)).map((m) => ({
      month: m,
      received: received(db, `${m}-01`, monthEnd(m)),
    })),
  }
}

/* Files for Excel: semicolons, a BOM, and no cell that a spreadsheet would run as a formula. */

export function csv(rows: (string | number | null)[][]) {
  const cell = (v: string | number | null) => {
    let s = String(v ?? '')
    // Some programs split on commas and line breaks too, so every place where a cell could start is covered.
    if (typeof v === 'string') s = s.replace(/\s+/g, ' ').replace(/(^|[,;])([\s"]*)(?=[=+\-@])/g, "$1$2'")
    return /[";\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
  }
  return `\uFEFF${rows.map((r) => r.map(cell).join(';')).join('\r\n')}\r\n`
}

const METHODS: Record<Method, string> = { kaspi: 'Kaspi', cash: 'Наличные', card: 'Карта' }

export const paymentsCsv = (db: DB, month: string) =>
  csv([
    ['Дата', 'Клиентка', 'Абонемент', 'Сумма', 'Способ', 'Принял', 'Отменил'],
    ...paymentsWhere(db, 'y.paid_on BETWEEN ? AND ?', `${month}-01`, monthEnd(month)).map((p) => [
      p.paidOn,
      p.client,
      p.pass,
      p.amount,
      METHODS[p.method],
      p.by,
      p.voidedBy,
    ]),
  ])

export const clientsCsv = (db: DB) =>
  csv([
    ['Имя', 'Телефон', 'Абонемент', 'Осталось', 'Долг', 'Последняя тренировка', 'Цель', 'Заметка'],
    ...listClients(db)
      .filter((c) => !c.archivedAt)
      .map((c) => [
        c.name,
        c.phone && showPhone(c.phone).replace('+7', '8'),
        c.pass?.name ?? '',
        c.left,
        c.debt ?? 0,
        c.lastVisit,
        c.goal,
        c.note,
      ]),
  ])

/* What the public site shows: no names, only free places on the next date of each training. */

export function publicInfo(db: DB): PublicInfo {
  const { phone, whatsapp, mapUrl } = getSettings(db)
  const now = today()
  return {
    plans: db.all('SELECT kind, name, price, sessions FROM plans WHERE active = 1 ORDER BY id'),
    slots: listSlots(db).map((s) => {
      const next = addDays(now, (s.weekday - weekday(now) + 7) % 7)
      const { n } = db.get<{ n: number }>(
        "SELECT count(*) AS n FROM visits WHERE slot_id = ? AND day = ? AND status <> 'missed'",
        s.id,
        next,
      )!
      return { weekday: s.weekday, time: s.time, kind: s.kind, capacity: s.capacity, left: Math.max(0, s.capacity - n) }
    }),
    phone: phone || null,
    whatsapp: whatsapp || null,
    mapUrl: mapUrl || null,
    day: now,
    demo: !!db.get("SELECT 1 FROM settings WHERE key = 'demo'"),
  }
}
