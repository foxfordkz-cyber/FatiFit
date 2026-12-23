import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto'
import { isIPv6 } from 'node:net'
import type { User } from '../src/shared/types.ts'
import type { DB } from './db.ts'
import { need } from './errors.ts'

const COST: ScryptOptions = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }
const SESSION_DAYS = 30

/*
 * A hash costs about 100 ms on one of Node's four worker threads, and the same threads read files for the site.
 * Two at a time keeps the site alive under a flood of sign-ins; a short queue turns the rest away at once.
 * People on a device that has signed in before go first and are never turned away.
 */
let running = 0
const queue: (() => void)[] = []

async function derive(password: string, salt: Buffer, priority = false) {
  if (running >= 2) {
    need(priority || queue.length < 8, 'Сейчас слишком много попыток входа. Повторите через минуту.', 429)
    await new Promise<void>((go) => (priority ? queue.unshift(go) : queue.push(go)))
  } else running++
  try {
    return await new Promise<Buffer>((resolve, reject) =>
      scrypt(password.normalize('NFKC'), salt, 32, COST, (error, key) => (error ? reject(error) : resolve(key))),
    )
  } finally {
    // Hand the place to the next in line, or give it back.
    const next = queue.shift()
    if (next) next()
    else running--
  }
}

export async function hashPassword(password: unknown) {
  need(typeof password === 'string' && password.length >= 10 && password.length <= 200, 'Пароль: от 10 символов.')
  need(new Set(password).size >= 5, 'Пароль слишком простой. Возьмите фразу из нескольких слов.')
  const salt = randomBytes(16)
  return `${salt.toString('base64')}.${(await derive(password, salt, true)).toString('base64')}`
}

// Checked when the login does not exist, so a wrong login takes as long as a wrong password.
const NOBODY = `${Buffer.alloc(16).toString('base64')}.${Buffer.alloc(32).toString('base64')}`

type Account = User & { pass_hash: string }

export async function login(db: DB, name: unknown, password: unknown, priority = false) {
  const user =
    typeof name === 'string'
      ? db.get<Account>('SELECT * FROM users WHERE login = ? AND active = 1', name.trim())
      : undefined
  const [salt, hash] = (user?.pass_hash ?? NOBODY).split('.').map((s) => Buffer.from(s, 'base64'))
  const given = await derive(typeof password === 'string' ? password.slice(0, 200) : '', salt, priority)
  need(timingSafeEqual(given, hash) && user, 'Неверный логин или пароль.', 401)
  return user
}

const digest = (token: string) => createHash('sha256').update(token).digest('hex')

/** The account is checked again here: its password may have been reset while the old one was being hashed. */
export function openSession(db: DB, account: Pick<Account, 'id' | 'pass_hash'>) {
  const token = randomBytes(32).toString('base64url')
  db.run('DELETE FROM sessions WHERE expires_at < ?', Date.now())
  const { changes } = db.run(
    'INSERT INTO sessions SELECT ?, id, ? FROM users WHERE id = ? AND active = 1 AND pass_hash = ?',
    digest(token),
    Date.now() + SESSION_DAYS * 86_400_000,
    account.id,
    account.pass_hash,
  )
  need(changes, 'Пароль только что сменили. Войдите с новым.', 401)
  return { token, maxAge: SESSION_DAYS * 86_400 }
}

/*
 * A browser that has signed in keeps a signed mark. With it, a stranger who burns through the attempts
 * for somebody's login cannot lock that person out. A new password makes old marks worthless.
 */
export function deviceMark(
  db: DB,
  user: Pick<Account, 'id' | 'pass_hash'>,
  device = randomBytes(12).toString('base64url'),
) {
  db.run("INSERT OR IGNORE INTO settings VALUES ('deviceSecret', ?)", randomBytes(32).toString('base64'))
  const { value } = db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'deviceSecret'")!
  return `${device}.${createHmac('sha256', value).update(`${device} ${user.id} ${user.pass_hash}`).digest('base64url')}`
}

/** The device's own number, so that wrong guesses on a shared computer do not count against the others. */
export function knowsDevice(db: DB, name: string, mark = '') {
  const device = mark.split('.')[0]
  const user = device && db.get<Account>('SELECT * FROM users WHERE login = ? AND active = 1', name)
  if (!user) return null
  const [given, real] = [Buffer.from(mark), Buffer.from(deviceMark(db, user, device))]
  return given.length === real.length && timingSafeEqual(given, real) ? device : null
}

export function sessionUser(db: DB, token: string | undefined) {
  if (!token) return null
  return (
    db.get<User>(
      `SELECT u.id, u.login, u.name, u.role, u.active FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`,
      digest(token),
      Date.now(),
    ) ?? null
  )
}

export const closeSession = (db: DB, token: string) =>
  db.run('DELETE FROM sessions WHERE token_hash = ?', digest(token))
export const closeOtherSessions = (db: DB, userId: number, keep = '') =>
  db.run('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', userId, digest(keep))

/** Counts attempts in memory. The app is one process; a restart only gives an attacker one more round. */
export function limiter(limit: number, windowMs: number) {
  const hits = new Map<string, { n: number; until: number }>()
  return {
    check(key: string) {
      const now = Date.now()
      if (hits.size > 10_000) for (const [k, v] of hits) if (v.until < now) hits.delete(k)
      const entry = hits.get(key)
      if (!entry || entry.until < now) hits.set(key, { n: 1, until: now + windowMs })
      else
        need(
          ++entry.n <= limit,
          `Слишком много попыток. Подождите ${Math.ceil((entry.until - now) / 60_000)} мин.`,
          429,
        )
    },
    reset: (key: string) => hits.delete(key),
  }
}

/** One caller: an IPv4 address, or the IPv6 /56 that a provider hands to one home. */
export function network(ip: string) {
  const plain = ip.replace(/^::ffff:(?=\d+\.)/i, '').replace(/%.*$/, '')
  if (!isIPv6(plain)) return plain
  const [head, tail] = plain.split('::').map((part) => (part ? part.split(':') : []))
  const groups = tail
    ? [...head, ...Array<string>(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail]
    : head
  const [a, b, c, d] = groups.map((g) => Number.parseInt(g, 16) || 0)
  return `${[a, b, c, d & 0xff00].map((n) => n.toString(16)).join(':')}::/56`
}
