import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { randomBytes } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { addDays, today } from '../src/shared/dates.ts'
import type { SiteLink } from '../src/shared/types.ts'
import { createApp } from './app.ts'
import * as crm from './crm.ts'
import { openDb } from './db.ts'
import { netbirdAddress, phoneDoor } from './phone.ts'

const {
  DB_PATH = 'data/fatifit.db',
  PORT = '3000',
  HOST = '127.0.0.1',
  TRUST_PROXY,
  INSECURE_HTTP,
  FLASH_COPIES,
  PHONE_ACCESS,
  SITE_URL,
  SITE_TOKEN,
} = process.env
const db = openDb(DB_PATH)
const https = INSECURE_HTTP !== '1'
if (https && db.get("SELECT 1 FROM settings WHERE key = 'demo'")) {
  console.error(`${DB_PATH}: это демо-база, её пароль лежит в открытом коде. Для студии нужна новая база.`)
  process.exit(1)
}
const setupCode = process.env.SETUP_CODE || randomBytes(9).toString('base64url')
const site: SiteLink | null = SITE_URL && SITE_TOKEN ? { url: SITE_URL, failed: false } : null
const phone = PHONE_ACCESS === '1' ? () => (crm.getSettings(db).remote ? netbirdAddress() : null) : null
const entry = phone && (() => (phone() ? `http://${phone()}:${PORT}/admin` : null))

function pages(way: { https: boolean; trustProxy: boolean }) {
  const app = createApp(db, { ...way, site, entry, setupCode })
  app.use('/assets/*', async (c, next) => {
    await next()
    if (c.res.ok) c.header('Cache-Control', 'public, max-age=31536000, immutable')
  })
  app.get('/admin', serveStatic({ path: 'dist/admin.html' }))
  app.use(serveStatic({ root: 'dist' }))
  return app
}
const app = pages({ https, trustProxy: TRUST_PROXY === '1' })
app.notFound((c) => c.redirect('/', 302))

/** A copy next to the database and, on the studio's own computer, one on every drive with a folder named FatiFit-backup. */
async function daily() {
  const save = (dir: string, key: 'copy' | 'flashCopy') => {
    try {
      db.backup(dir)
      crm.setCopy(db, key)
    } catch (error) {
      console.error('Копия базы не сохранилась', dir, error)
    }
  }
  db.run('DELETE FROM done_keys WHERE day < ?', addDays(today(), -2))
  save(join(dirname(DB_PATH), 'backups'), 'copy')
  if (!FLASH_COPIES) return
  for (const letter of 'DEFGHIJKLMNOPQRSTUVWXYZ') {
    const dir = `${letter}:\\FatiFit-backup`
    if ((await stat(dir).catch(() => null))?.isDirectory()) save(dir, 'flashCopy')
  }
}
await daily()
setInterval(() => void daily().catch(console.error), 300_000).unref()

/**
 * The public site gets prices, times, free seats and contacts, never a name. Only after the owner has allowed it, and
 * when they change their mind it is all taken back. The mark in the database lets that happen after a restart too.
 */
let sent = db.get("SELECT 1 FROM settings WHERE key = 'published'") ? null : ''
async function publish() {
  const info = crm.publicInfo(db)
  if (!site || info.demo) return
  const body = crm.getSettings(db).publish ? JSON.stringify(info) : ''
  if (body === sent) return
  try {
    if (body) db.run("INSERT OR IGNORE INTO settings VALUES ('published', '1')")
    const res = await fetch(`${site.url}/api/public`, {
      method: body ? 'PUT' : 'DELETE',
      headers: { Authorization: `Bearer ${SITE_TOKEN}` },
      body: body || null,
      signal: AbortSignal.timeout(10_000),
    })
    if (!res.ok) throw new Error(`ответ ${res.status}`)
    if (!body) db.run("DELETE FROM settings WHERE key = 'published'")
    sent = body
    site.failed = false
  } catch (error) {
    if (!site.failed) console.error(new Date().toISOString(), 'Сайт не обновился', String(error))
    site.failed = true
  }
}
void publish()
setInterval(() => void publish(), 60_000).unref()

const server = serve({ fetch: app.fetch, port: Number(PORT), hostname: HOST }, ({ port }) => {
  console.log(`FatiFit: http://localhost:${port}, для сотрудников http://localhost:${port}/admin`)
  if (!db.get('SELECT 1 FROM users LIMIT 1')) console.log(`Код для создания владельца: ${setupCode}`)
})
// Inside NetBird's own encryption the pages travel as plain HTTP, so the cookies there go without the Secure mark.
if (phone) {
  const check = phoneDoor(pages({ https: false, trustProxy: false }).fetch, Number(PORT), phone)
  check()
  setInterval(check, 5_000).unref()
}
function stop() {
  server.close()
  db.close()
  process.exit(0)
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
process.on('disconnect', stop) // The keeper from studio.ts is gone or wants us to finish.
