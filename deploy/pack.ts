/* Gathers release/FatiFit: a folder for the studio's Windows computer with everything inside, Node.js included. */
import { cpSync, existsSync, rmSync } from 'node:fs'
import { basename } from 'node:path'

if (process.platform !== 'win32')
  throw new Error('Папку для студии нужно собирать на Windows: в неё кладётся node.exe.')
const out = 'release/FatiFit'
rmSync(out, { recursive: true, force: true })
const NOT_NEEDED = /^(cloudflare|workers|demo|seed)/
cpSync('server', `${out}/server`, { recursive: true, filter: (path) => !NOT_NEEDED.test(basename(path)) })
for (const path of ['src/shared', 'dist', 'package.json', 'node_modules/hono', 'node_modules/@hono/node-server'])
  cpSync(path, `${out}/${path}`, { recursive: true })
cpSync('deploy/windows', out, { recursive: true })
if (existsSync('data/site.json')) cpSync('data/site.json', `${out}/site.json`)
else console.log('Нет data/site.json: CRM из этой папки не будет обновлять сайт.')
cpSync(process.execPath, `${out}/node/node.exe`)
console.log(`Готово: ${out}. Скопируйте папку целиком на флешку, в студии откройте start.cmd.`)
