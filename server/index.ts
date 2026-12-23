import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { randomBytes } from 'node:crypto'
import { dirname, join } from 'node:path'
import { addDays, today } from '../src/shared/dates.ts'
import { createApp } from './app.ts'
import { openDb } from './db.ts'

const { DB_PATH = 'data/fatifit.db', PORT = '3000', HOST = '127.0.0.1', TRUST_PROXY, INSECURE_HTTP } = process.env
const db = openDb(DB_PATH)
const https = INSECURE_HTTP !== '1'
const demo = db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'demo'")
if (https && demo && demo.value !== 'own password') {
  console.error(`${DB_PATH}: это демо-база, её пароль лежит в открытом коде. Для студии нужна новая база.`)
  process.exit(1)
}
const setupCode = process.env.SETUP_CODE || randomBytes(9).toString('base64url')
const app = createApp(db, { https, trustProxy: TRUST_PROXY === '1', setupCode })

if (demo)
  app.use(async (c, next) => {
    await next()
    c.header('X-Robots-Tag', 'noindex, nofollow')
  })
app.use('/assets/*', async (c, next) => {
  await next()
  if (c.res.ok) c.header('Cache-Control', 'public, max-age=31536000, immutable')
})
app.get('/admin', serveStatic({ path: 'dist/admin.html' }))
app.use(serveStatic({ root: 'dist' }))
app.notFound((c) => c.redirect('/', 302))

function daily() {
  db.backup(join(dirname(DB_PATH), 'backups'))
  db.run('DELETE FROM done_keys WHERE day < ?', addDays(today(), -2))
}
daily()
setInterval(() => {
  try {
    daily()
  } catch (error) {
    console.error('Копия базы не сохранилась', error)
  }
}, 3_600_000).unref()

const server = serve({ fetch: app.fetch, port: Number(PORT), hostname: HOST }, ({ port }) => {
  console.log(`FatiFit: http://localhost:${port}, для сотрудников http://localhost:${port}/admin`)
  if (!db.get('SELECT 1 FROM users LIMIT 1')) console.log(`Код для создания владельца: ${setupCode}`)
})
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.on(signal, () => {
    server.close()
    db.close()
    process.exit(0)
  })
