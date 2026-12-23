import { getConnInfo } from '@hono/node-server/conninfo'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { secureHeaders } from 'hono/secure-headers'
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { monthOf, today } from '../src/shared/dates.ts'
import type { Kind, Lead, SiteLink, LogEntry, Me, Method, Plan, Role, User, VisitStatus } from '../src/shared/types.ts'
import {
  closeOtherSessions,
  closeSession,
  deviceMark,
  hashPassword,
  knowsDevice,
  limiter,
  login,
  network,
  openSession,
  sessionUser,
} from './auth.ts'
import * as crm from './crm.ts'
import type { DB } from './db.ts'
import { need, UserError } from './errors.ts'
import * as input from './input.ts'
import type { Body } from './input.ts'

export type AppOptions = {
  /** Served over HTTPS: the session cookie gets Secure and the __Host- prefix. */
  https: boolean
  /** Behind our own reverse proxy, which appends the caller to X-Forwarded-For. */
  trustProxy: boolean
  /** Lets the first owner in. Printed to the server console, useless once an account exists. */
  setupCode: string
  /** The public site fed from this database, if there is one. */
  site?: SiteLink | null
  /** The address for the owner's own phones; null inside means that it is closed now. */
  entry?: (() => string | null) | null
}

type Env = { Variables: { user: User; raw: string } }
type Ctx = Context<Env>

const KINDS = ['group', 'solo'] as const satisfies Kind[]
const METHODS = ['kaspi', 'cash', 'card'] as const satisfies Method[]
const STATUSES = ['booked', 'came', 'missed'] as const satisfies VisitStatus[]
const ROLES = ['owner', 'admin', 'coach'] as const satisfies Role[]

/** A coach sees who trains and how many sessions are left, never money, phone numbers or the terms of a sale. */
const PRIVATE = new Set(['price', 'paid', 'debt', 'dueOn', 'saleNote', 'received', 'phone', 'payments'])
function withoutPrivate(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutPrivate)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !PRIVATE.has(key))
      .map(([key, v]) => [key, withoutPrivate(v)]),
  )
}

export const safeHeaders = (https: boolean) =>
  secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      imgSrc: ["'self'", 'data:'],
      objectSrc: ["'none'"],
      baseUri: ["'none'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
    },
    xFrameOptions: 'DENY',
    referrerPolicy: 'strict-origin-when-cross-origin',
    strictTransportSecurity: https ? 'max-age=31536000; includeSubDomains' : false,
    permissionsPolicy: { camera: [], microphone: [], geolocation: [], payment: [] },
  })

export function createApp(db: DB, options: AppOptions) {
  const app = new Hono<Env>()
  const cookieName = options.https ? '__Host-session' : 'session'
  const deviceName = options.https ? '__Host-device' : 'device'
  const loginByAddress = limiter(20, 15 * 60_000)
  const loginByPair = limiter(6, 15 * 60_000)
  const loginByName = limiter(100, 60 * 60_000)
  const loginByDevice = limiter(20, 15 * 60_000)
  const leadsByAddress = limiter(5, 60 * 60_000)
  const leadsByBlock = limiter(40, 60 * 60_000)
  const leadsTotal = limiter(1000, 60 * 60_000)
  // The forms remembered below can hold a password, so their prints are useless without this key, and it is never saved.
  const formKey = randomBytes(32)

  let warned = false
  function address(c: Ctx) {
    const header = c.req.header('x-forwarded-for')
    if (header && !options.trustProxy && !warned) {
      warned = true
      console.warn('Запросы идут через прокси, но TRUST_PROXY не включён: все посетители делят один лимит попыток.')
    }
    const forwarded = options.trustProxy && header?.split(',').at(-1)?.trim()
    return network(forwarded || getConnInfo(c).remote.address || 'unknown')
  }

  app.use(safeHeaders(options.https))

  const api = new Hono<Env>()

  api.use(
    bodyLimit({
      maxSize: 32 * 1024,
      onError: () => {
        throw new UserError('Слишком много текста.', 400)
      },
    }),
  )
  api.use(async (c, next) => {
    c.header('Cache-Control', 'no-store')
    c.header('X-Robots-Tag', 'noindex')
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
      const origin = c.req.header('origin')
      const same = origin && URL.canParse(origin) && new URL(origin).host === c.req.header('host')
      need(same, 'Запрос пришёл с другого сайта.', 403)
      need(c.req.header('content-type')?.startsWith('application/json'), 'Ожидается JSON.', 415)
    }
    await next()
  })

  api.onError((error, c) => {
    if (error instanceof UserError) return c.json({ error: error.message, code: error.code }, error.status)
    console.error(new Date().toISOString(), c.req.method, c.req.path, error)
    return c.json({ error: 'На сервере что-то сломалось. Попробуйте ещё раз.' }, 500)
  })

  async function body(c: Ctx): Promise<Body> {
    const raw = await c.req.text()
    c.set('raw', raw)
    let data: unknown = null
    try {
      data = JSON.parse(raw)
    } catch {
      // Refused just below.
    }
    need(data && typeof data === 'object' && !Array.isArray(data), 'Не удалось прочитать данные формы.')
    return data as Body
  }

  /**
   * One request, one transaction. The key makes a repeated tap on the same form a no-op.
   * The key remembers what it saved: a corrected form must not pass for the first one.
   */
  function write<T>(c: Ctx, work: () => T) {
    const key = c.req.header('idempotency-key')
    const result = db.tx(() => {
      if (key) {
        need(/^[\w-]{8,64}$/.test(key), 'Неверный ключ запроса.')
        const form = createHmac('sha256', formKey)
          .update(`${me(c)} ${c.req.method} ${c.req.path} ${c.get('raw') ?? ''}`)
          .digest('base64')
        const before = db.get<{ form: string }>('SELECT form FROM done_keys WHERE key = ?', key)
        need(before?.form !== form, 'Это уже сохранено.', 409, 'repeat')
        need(!before, 'Первая отправка этой формы уже сохранена. Закройте форму и проверьте, что записалось.', 409)
        db.run('INSERT INTO done_keys VALUES (?, ?, ?)', key, today(), form)
      }
      return work()
    })
    return c.json(result ?? { ok: true })
  }

  /* Open to everyone */

  api.get('/public', (c) => c.json(crm.publicInfo(db)))

  api.post('/public/leads', async (c) => {
    const b = await body(c)
    if (b.website) return c.json({ ok: true }) // Only bots fill the hidden field.
    need(b.agree === true, 'Нужно согласие на обработку персональных данных.')
    const name = input.text(b.name, 'Имя', 80)
    const phone = input.phone(b.phone)!
    const kind = input.oneOf(b.kind, [...KINDS, 'unsure'] as const, 'Формат')
    const message = input.text(b.message, 'Удобное время или вопрос', 500, false)
    // Only forms that would be saved count, so a mistyped number does not use up anyone's attempts.
    leadsByAddress.check(address(c))
    leadsByBlock.check(address(c).replace(/:[^:]+::\/56$/, '::/48'))
    leadsTotal.check('all')
    crm.addLead(db, { name, phone, kind, message })
    return c.json({ ok: true })
  })

  const noUsers = () => !db.get('SELECT 1 FROM users LIMIT 1')

  api.get('/me', (c) => {
    const user = sessionUser(db, getCookie(c, cookieName))
    const newLeads =
      user && user.role !== 'coach'
        ? db.get<{ n: number }>("SELECT count(*) AS n FROM leads WHERE status = 'new'")!.n
        : 0
    return c.json({ user, needsSetup: noUsers(), today: today(), newLeads } satisfies Me)
  })

  function startSession(c: Ctx, account: { id: number; pass_hash: string }) {
    const { token, maxAge } = openSession(db, account)
    const cookie = { httpOnly: true, sameSite: 'Strict', path: '/', secure: options.https } as const
    setCookie(c, cookieName, token, { ...cookie, maxAge })
    setCookie(c, deviceName, deviceMark(db, account), { ...cookie, maxAge: 180 * 86_400 })
  }

  function newUser(b: Body, role: Role, hash: string) {
    const name = input.text(b.name, 'Имя', 60)
    const loginName = input.text(b.login, 'Логин', 40).toLowerCase() // SQLite ignores case only in Latin.
    need(/^[\p{L}\d._@+-]{3,40}$/u.test(loginName), 'Логин: от 3 символов, буквы, цифры, точка или дефис.')
    need(!db.get('SELECT 1 FROM users WHERE login = ?', loginName), 'Такой логин уже есть.', 409)
    return db.run('INSERT INTO users (login, name, role, pass_hash) VALUES (?, ?, ?, ?)', loginName, name, role, hash)
      .id
  }

  api.post('/setup', async (c) => {
    loginByAddress.check(address(c))
    const b = await body(c)
    need(noUsers(), 'Владелец уже создан. Войдите.', 409)
    const given = Buffer.from(typeof b.code === 'string' ? b.code.trim() : '')
    const code = Buffer.from(options.setupCode)
    need(
      given.length === code.length && timingSafeEqual(given, code),
      'Код не подошёл. Он напечатан в журнале сервера.',
      403,
    )
    const hash = await hashPassword(b.password)
    const id = db.tx(() => {
      need(noUsers(), 'Владелец уже создан. Войдите.', 409)
      return newUser(b, 'owner', hash)
    })
    startSession(c, { id, pass_hash: hash })
    crm.log(db, id, 'Создан владелец')
    return c.json({ ok: true })
  })

  api.post('/login', async (c) => {
    const ip = address(c)
    const b = await body(c)
    const name = typeof b.login === 'string' ? b.login.trim().toLowerCase().slice(0, 40) : ''
    const known = knowsDevice(db, name, getCookie(c, deviceName))
    if (known) loginByDevice.check(known)
    else {
      loginByAddress.check(ip)
      loginByPair.check(`${ip} ${name}`)
      loginByName.check(name)
    }
    const user = await login(db, name, b.password, !!known)
    loginByPair.reset(`${ip} ${name}`)
    startSession(c, user)
    crm.log(db, user.id, 'Вход')
    return c.json({ ok: true })
  })

  /* From here on, only staff */

  const staff = new Hono<Env>()
  staff.use(async (c, next) => {
    const user = sessionUser(db, getCookie(c, cookieName))
    need(user, 'Войдите ещё раз.', 401)
    c.set('user', user)
    await next()
  })
  const allow =
    (...roles: Role[]) =>
    async (c: Ctx, next: () => Promise<void>) => {
      need(roles.includes(c.get('user').role), 'Для этого не хватает прав.', 403)
      await next()
    }
  const desk = allow('owner', 'admin')
  const owner = allow('owner')
  const me = (c: Ctx) => c.get('user').id
  const show = (c: Ctx, data: object) =>
    c.json(c.get('user').role === 'coach' ? (withoutPrivate(data) as object) : data)
  const id = (c: Ctx) => input.id(c.req.param('id'))

  staff.post('/logout', (c) => {
    closeSession(db, getCookie(c, cookieName)!)
    deleteCookie(c, cookieName, { path: '/', secure: options.https })
    return c.json({ ok: true })
  })

  staff.post('/password', async (c) => {
    const user = c.get('user')
    const b = await body(c)
    loginByPair.check(`password ${user.id}`)
    const before = await login(db, user.login, b.current, true).catch(() => null)
    need(before, 'Текущий пароль не подошёл.')
    const hash = await hashPassword(b.next)
    return write(c, () => {
      const { changes } = db.run(
        'UPDATE users SET pass_hash = ? WHERE id = ? AND pass_hash = ?',
        hash,
        user.id,
        before.pass_hash,
      )
      need(changes, 'Пароль только что сменил владелец. Войдите с новым.', 409)
      closeOtherSessions(db, user.id, getCookie(c, cookieName))
      setCookie(c, deviceName, deviceMark(db, { id: user.id, pass_hash: hash }), {
        httpOnly: true,
        sameSite: 'Strict',
        path: '/',
        secure: options.https,
        maxAge: 180 * 86_400,
      })
      crm.log(db, user.id, 'Сменён свой пароль')
    })
  })

  /* Timetable and attendance: every role */

  staff.get('/day/:day', (c) => show(c, crm.dayView(db, input.day(c.req.param('day')))))
  staff.get('/slots', (c) => c.json(crm.listSlots(db)))
  staff.get('/clients', (c) => show(c, crm.listClients(db)))
  staff.get('/clients/:id', (c) => show(c, crm.clientCard(db, id(c))))

  staff.post('/visits', async (c) => {
    const b = await body(c)
    const slotId = b.slotId == null ? null : input.id(b.slotId)
    const booking: crm.Booking = {
      clientId: input.id(b.clientId),
      day: input.day(b.day),
      slotId,
      time: slotId ? '' : input.time(b.time),
      kind: slotId ? 'group' : input.oneOf(b.kind, KINDS, 'Формат'),
    }
    const status = input.oneOf(b.status ?? 'booked', STATUSES, 'Отметка')
    return write(c, () => {
      const visitId = crm.book(db, booking, b.force === true)
      if (status !== 'booked') crm.mark(db, me(c), visitId, status)
      return { id: visitId }
    })
  })
  staff.patch('/visits/:id', async (c) => {
    const status = input.oneOf((await body(c)).status, STATUSES, 'Отметка')
    return write(c, () => {
      const { passId, left } = crm.mark(db, me(c), id(c), status)
      return { passId, left }
    })
  })
  staff.delete('/visits/:id', (c) => write(c, () => crm.cancelVisit(db, id(c))))

  /* Clients, passes, money: the front desk */

  const clientInput = (b: Body): crm.ClientInput => ({
    name: input.text(b.name, 'Имя', 80),
    phone: input.phone(b.phone, false),
    goal: input.text(b.goal, 'Цель', 200, false),
    note: input.text(b.note, 'Заметка', 1000, false),
  })
  staff.post('/clients', desk, async (c) => {
    const b = await body(c)
    const client = clientInput(b)
    const leadId = b.leadId == null ? null : input.id(b.leadId)
    return write(c, () => {
      const clientId = crm.addClient(db, client, b.force === true)
      if (leadId) crm.winLead(db, leadId, clientId)
      return { id: clientId }
    })
  })
  staff.patch('/clients/:id', desk, async (c) => {
    const b = await body(c)
    const client = clientInput(b)
    return write(c, () => crm.editClient(db, me(c), id(c), client, b.force === true))
  })
  staff.post('/clients/:id/archive', desk, async (c) => {
    const { archived } = await body(c)
    return write(c, () => crm.archiveClient(db, id(c), archived === true))
  })
  staff.post('/clients/:id/erase', owner, (c) => {
    const done = write(c, () => {
      crm.eraseClient(db, id(c))
      crm.log(db, me(c), 'Удалены персональные данные', id(c))
    })
    db.settle() // Otherwise the old text stays readable in the write-ahead file.
    return done
  })

  staff.get('/plans', (c) => show(c, db.all<Plan>('SELECT * FROM plans ORDER BY active DESC, id')))

  staff.post('/passes', desk, async (c) => {
    const b = await body(c)
    const sale: crm.Sale = {
      clientId: input.id(b.clientId),
      planId: input.id(b.planId),
      price: input.int(b.price, 'Цена', 0, 10_000_000),
      usedBefore: input.int(b.usedBefore ?? 0, 'Уже прошло тренировок', 0, 1000),
      soldOn: input.day(b.soldOn, 'Дата продажи'),
      dueOn: b.dueOn ? input.day(b.dueOn, 'Доплатит до') : null,
      saleNote: input.text(b.saleNote, 'Заметка', 500, false),
    }
    const paid = input.int(b.paid ?? 0, 'Оплачено сейчас', 0, 10_000_000)
    const method = paid ? input.oneOf(b.method, METHODS, 'Способ оплаты') : null
    return write(c, () => {
      const passId = crm.sellPass(db, me(c), sale)
      if (method) crm.pay(db, me(c), { passId, amount: paid, method, paidOn: sale.soldOn })
      return { id: passId }
    })
  })
  staff.patch('/passes/:id', desk, async (c) => {
    const b = await body(c)
    const next = {
      usedBefore: input.int(b.usedBefore, 'Уже прошло тренировок', 0, 1000),
      dueOn: b.dueOn ? input.day(b.dueOn, 'Доплатит до') : null,
      saleNote: input.text(b.saleNote, 'Заметка', 500, false),
    }
    return write(c, () => crm.editPass(db, me(c), id(c), next))
  })
  staff.delete('/passes/:id', desk, (c) => write(c, () => crm.cancelPass(db, me(c), id(c))))

  staff.post('/payments', desk, async (c) => {
    const b = await body(c)
    const payment = {
      passId: input.id(b.passId),
      amount: input.int(b.amount, 'Сумма', 1, 10_000_000),
      method: input.oneOf(b.method, METHODS, 'Способ оплаты'),
      paidOn: input.day(b.paidOn, 'Дата оплаты'),
    }
    return write(c, () => ({ id: crm.pay(db, me(c), payment) }))
  })
  staff.delete('/payments/:id', desk, (c) => write(c, () => crm.voidPayment(db, me(c), id(c))))

  function month(c: Ctx) {
    const m = c.req.query('month') ?? monthOf(today())
    input.day(`${m}-01`, 'Месяц')
    return m
  }
  staff.get('/money', desk, (c) => c.json(crm.moneyView(db, month(c))))

  function file(c: Ctx, name: string, text: string) {
    crm.log(db, me(c), `Выгружен файл ${name}`)
    c.header('Content-Type', 'text/csv; charset=utf-8')
    c.header('Content-Disposition', `attachment; filename="${name}"`)
    return c.body(text)
  }
  staff.get('/export/payments', desk, (c) => file(c, `payments-${month(c)}.csv`, crm.paymentsCsv(db, month(c))))
  // The whole client base with phones leaves the system only in the owner's hands.
  staff.get('/export/clients', owner, (c) => file(c, `clients-${today()}.csv`, crm.clientsCsv(db)))

  staff.get('/leads', desk, (c) =>
    c.json(
      db.all<Lead>(
        `SELECT id, name, phone, kind, message, status, created_at AS createdAt, client_id AS clientId
         FROM leads ORDER BY status = 'new' DESC, created_at DESC, id DESC LIMIT ?`,
        input.int(Number(c.req.query('limit') ?? 200), 'Сколько показать', 1, 100_000),
      ),
    ),
  )
  staff.patch('/leads/:id', desk, async (c) => {
    const status = input.oneOf((await body(c)).status, ['new', 'called', 'won', 'lost'] as const, 'Статус')
    return write(c, () => {
      need(db.run('UPDATE leads SET status = ? WHERE id = ?', status, id(c)).changes, 'Заявка не найдена.', 404)
    })
  })

  staff.delete('/leads/:id', desk, (c) => {
    const done = write(c, () => {
      need(db.run('DELETE FROM leads WHERE id = ?', id(c)).changes, 'Заявка не найдена.', 404)
      crm.log(db, me(c), 'Удалена заявка с сайта')
    })
    db.settle()
    return done
  })

  /* Studio settings: the owner */

  staff.get('/settings', owner, (c) =>
    c.json({
      ...crm.getSettings(db),
      site: options.site ?? null,
      entry: options.entry ? { url: options.entry() } : null,
    }),
  )
  staff.get('/copies', owner, (c) => c.json(crm.getCopies(db)))
  staff.put('/settings', owner, async (c) => {
    const b = await body(c)
    const mapUrl = input.text(b.mapUrl, 'Ссылка на карту', 500, false)
    need(
      !mapUrl || (URL.canParse(mapUrl) && new URL(mapUrl).protocol === 'https:'),
      'Ссылка на карту должна начинаться с https://',
    )
    const next = {
      phone: input.phone(b.phone, false) ?? '',
      whatsapp: input.phone(b.whatsapp, false) ?? '',
      mapUrl,
      chargeMissed: b.chargeMissed === true,
      publish: b.publish === true,
      remote: b.remote === true,
    }
    return write(c, () => {
      crm.saveSettings(db, next)
      crm.log(db, me(c), 'Изменены настройки студии')
    })
  })

  const planInput = (b: Body) =>
    [
      input.text(b.name, 'Название', 60),
      input.oneOf(b.kind, KINDS, 'Формат'),
      input.int(b.price, 'Цена', 0, 10_000_000),
      input.int(b.sessions, 'Тренировок', 1, 1000),
    ] as const
  staff.post('/plans', owner, async (c) => {
    const plan = planInput(await body(c))
    return write(c, () => {
      crm.log(db, me(c), `Добавлен абонемент «${plan[0]}»`)
      return { id: db.run('INSERT INTO plans (name, kind, price, sessions) VALUES (?, ?, ?, ?)', ...plan).id }
    })
  })
  staff.patch('/plans/:id', owner, async (c) => {
    const b = await body(c)
    const plan = planInput(b)
    return write(c, () => {
      const sql = 'UPDATE plans SET name = ?, kind = ?, price = ?, sessions = ?, active = ? WHERE id = ?'
      need(db.run(sql, ...plan, Number(b.active !== false), id(c)).changes, 'Абонемент не найден.', 404)
      crm.log(db, me(c), `Изменён абонемент «${plan[0]}»`)
    })
  })

  const slotInput = (b: Body) =>
    [
      input.int(b.weekday, 'День', 0, 6),
      input.time(b.time),
      input.oneOf(b.kind, KINDS, 'Формат'),
      input.int(b.capacity, 'Мест', 1, 200),
      b.coachId == null ? null : input.id(b.coachId),
    ] as const
  staff.post('/slots', owner, async (c) => {
    const slot = slotInput(await body(c))
    return write(c, () => ({
      id: db.run('INSERT INTO slots (weekday, time, kind, capacity, coach_id) VALUES (?, ?, ?, ?, ?)', ...slot).id,
    }))
  })
  // Past visits keep pointing at the old row, so a changed time never moves history.
  staff.delete('/slots/:id', owner, (c) =>
    write(c, () => {
      const done = db.run(
        'UPDATE slots SET archived_at = ? WHERE id = ? AND archived_at IS NULL',
        today(),
        id(c),
      ).changes
      need(done, 'Тренировка не найдена.', 404)
    }),
  )

  staff.get('/coaches', owner, (c) => c.json(db.all('SELECT id, name FROM users WHERE active = 1 ORDER BY name')))
  staff.get('/users', owner, (c) =>
    c.json(db.all<User>('SELECT id, login, name, role, active FROM users ORDER BY active DESC, id')),
  )
  staff.post('/users', owner, async (c) => {
    const b = await body(c)
    const role = input.oneOf(b.role, ROLES, 'Роль')
    const hash = await hashPassword(b.password)
    return write(c, () => {
      const userId = newUser(b, role, hash)
      crm.log(db, me(c), `Добавлен сотрудник ${b.name}`)
      return { id: userId }
    })
  })
  staff.patch('/users/:id', owner, async (c) => {
    const b = await body(c)
    const target = id(c)
    need(target !== me(c), 'Свой доступ изменить нельзя. Попросите другого владельца.', 409)
    const role = b.role === undefined ? null : input.oneOf(b.role, ROLES, 'Роль')
    const hash = b.password === undefined ? null : await hashPassword(b.password)
    return write(c, () => {
      const user = db.get<User>('SELECT * FROM users WHERE id = ?', target)
      need(user, 'Сотрудник не найден.', 404)
      if (role) db.run('UPDATE users SET role = ? WHERE id = ?', role, target)
      if (hash) db.run('UPDATE users SET pass_hash = ? WHERE id = ?', hash, target)
      if (typeof b.active === 'boolean') db.run('UPDATE users SET active = ? WHERE id = ?', Number(b.active), target)
      closeOtherSessions(db, target)
      crm.log(db, me(c), `Изменён доступ: ${user.name}`)
    })
  })

  staff.get('/log', owner, (c) =>
    c.json(
      db.all<LogEntry>(
        `SELECT l.id, l.at, u.name AS "by", l.what, c.name AS client FROM log l
         LEFT JOIN users u ON u.id = l.user_id LEFT JOIN clients c ON c.id = l.client_id
         ORDER BY l.id DESC LIMIT 200`,
      ),
    ),
  )

  staff.all('*', () => need(false, 'Такого адреса нет.', 404) as never)

  // Hono copies routes at the moment of mounting, so this has to stay at the end.
  api.route('/', staff)
  app.route('/api', api)
  return app
}
