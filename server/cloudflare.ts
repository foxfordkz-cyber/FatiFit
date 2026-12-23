/*
 * The invented studio on Cloudflare's free plan, for showing before the launch. There is no way to start a real studio
 * here: the law keeps personal data in Kazakhstan, and this storage is abroad.
 * Every day gets its own database with fresh data, which erases itself two days later.
 */
import { DurableObject, type State, type Storage } from 'cloudflare:workers'
import { Hono } from 'hono'
import { today } from '../src/shared/dates.ts'
import { createApp, safeHeaders } from './app.ts'
import type { DB } from './db.ts'
import { fillDemo } from './demo-data.ts'
import schema from './schema.sql'

type Fetcher = { fetch(request: Request): Promise<Response> }
type Env = {
  ASSETS: Fetcher
  STUDIO: { idFromName(name: string): unknown; get(id: unknown): Fetcher }
  DEMO_PASSWORD?: string
}

function openStorage({
  sql,
  transactionSync,
}: Pick<Storage, 'sql'> & { transactionSync: Storage['transactionSync'] }): DB {
  const all = <T>(query: string, ...args: unknown[]) => sql.exec(query, ...args).toArray() as T[]
  return {
    all,
    get: <T>(query: string, ...args: unknown[]) => all<T>(query, ...args)[0] as T | undefined,
    run(query, ...args) {
      all(query, ...args)
      return all<{ id: number; changes: number }>('SELECT last_insert_rowid() AS id, changes() AS changes')[0]
    },
    tx: transactionSync,
    settle() {},
  }
}

export class Studio extends DurableObject<Env> {
  private app: Hono

  constructor(ctx: State, env: Env) {
    super(ctx, env)
    const db = openStorage({ sql: ctx.storage.sql, transactionSync: (work) => ctx.storage.transactionSync(work) })
    ctx.blockConcurrencyWhile(async () => {
      if (db.get("SELECT 1 FROM sqlite_master WHERE name = 'users'")) return
      db.tx(() => ctx.storage.sql.exec(schema))
      await fillDemo(db, env.DEMO_PASSWORD!)
      await ctx.storage.setAlarm(Date.now() + 2 * 86_400_000)
    })
    const setupCode = crypto.randomUUID()
    this.app = createApp(db, { https: true, trustProxy: true, setupCode }) as unknown as Hono
  }

  fetch(request: Request) {
    return this.app.fetch(request)
  }

  alarm() {
    return this.ctx.storage.deleteAll()
  }
}

const site = new Hono<{ Bindings: Env }>()
// Cloudflare also answers over plain HTTP, and a password must never travel that way.
site.use(async (c, next) => {
  const url = new URL(c.req.url)
  if (url.protocol === 'https:' || url.hostname === 'localhost') return next()
  url.protocol = 'https:'
  return c.redirect(url.href, 308)
})
site.use(safeHeaders(true), async (c, next) => {
  await next()
  c.header('X-Robots-Tag', 'noindex, nofollow')
})
site.all('/api/*', async (c) => {
  if (!c.env.DEMO_PASSWORD) return c.json({ error: 'Не задан пароль для показа.' }, 503)
  const request = new Request(c.req.raw)
  // Cloudflare writes the caller's address itself; whatever the caller put into X-Forwarded-For is dropped.
  request.headers.set('x-forwarded-for', c.req.header('cf-connecting-ip') ?? 'unknown')
  const { STUDIO } = c.env
  const res = await STUDIO.get(STUDIO.idFromName(today())).fetch(request)
  return new Response(res.body, res)
})
site.all('*', async (c) => {
  const res = await c.env.ASSETS.fetch(c.req.raw)
  if (res.status === 404) return c.redirect('/', 302)
  const own = new Response(res.body, res)
  if (res.ok && c.req.path.startsWith('/assets/'))
    own.headers.set('Cache-Control', 'public, max-age=31536000, immutable')
  return own
})
export default site
