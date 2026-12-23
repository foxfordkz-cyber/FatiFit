/* The studio's own CRM on Cloudflare's free plan: one lasting database behind fatifit.pages.dev. */
import { DurableObject, type State } from 'cloudflare:workers'
import type { Hono } from 'hono'
import type { Role } from '../src/shared/types.ts'
import { createApp } from './app.ts'
import schema from './schema.sql'
import { openStorage } from './storage.ts'

/** Accounts for the very first start, a secret: [{ login, name, role, pass_hash }]. Not needed afterwards. */
type Env = { FIRST_USERS?: string }
type First = { login: string; name: string; role: Role; pass_hash: string }

export class Office extends DurableObject<Env> {
  private app: Hono

  constructor(ctx: State, env: Env) {
    super(ctx, env)
    const db = openStorage(ctx.storage)
    if (!db.get("SELECT 1 FROM sqlite_master WHERE name = 'users'")) db.tx(() => ctx.storage.sql.exec(schema))
    if (env.FIRST_USERS && !db.get('SELECT 1 FROM users LIMIT 1'))
      db.tx(() => {
        for (const u of JSON.parse(env.FIRST_USERS!) as First[])
          db.run(
            'INSERT INTO users (login, name, role, pass_hash) VALUES (?, ?, ?, ?)',
            u.login,
            u.name,
            u.role,
            u.pass_hash,
          )
      })
    // Nobody can learn this code, so a stranger cannot become the owner of an empty database.
    const setupCode = crypto.randomUUID()
    this.app = createApp(db, { https: true, trustProxy: true, setupCode }) as unknown as Hono
  }

  fetch(request: Request) {
    return this.app.fetch(request)
  }
}

export default { fetch: () => new Response(null, { status: 404 }) }
