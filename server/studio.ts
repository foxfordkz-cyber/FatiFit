/*
 * FatiFit on the studio's own Windows computer. start.cmd runs this file: it copies the program into the user's profile,
 * keeps the server alive in the background and opens the browser. stop.cmd runs it with the word "stop".
 * The database lives in %LOCALAPPDATA%, because OneDrive copies the desktop and the documents abroad.
 */
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { join, resolve } from 'node:path'

/** For a trial run: everything stays in this folder and no browser opens. */
const trial = process.env.FATIFIT_TRIAL
const home = trial ? join(trial, 'home') : join(process.env.LOCALAPPDATA!, 'FatiFit')
const app = join(home, 'app')
const here = resolve(import.meta.dirname, '..')
const port = process.env.PORT ?? '4310'
const site = `http://localhost:${port}`
const log = join(home, 'log.txt')
const pipe = `\\\\.\\pipe\\fatifit-${createHash('sha256').update(home.toLowerCase()).digest('hex').slice(0, 16)}`

/** Talks to the keeper. No answer means it is not running. */
const ask = (word: 'code' | 'stop') =>
  new Promise<string | null>((done) => {
    let answer = ''
    const socket = connect(pipe, () => socket.write(word))
    socket.on('data', (part) => (answer += part))
    socket.on('error', () => done(null))
    socket.on('close', () => done(answer || null))
  })

/** Lives in the background. Holding the pipe makes it the only one; the server is started again whenever it dies. */
function keep() {
  const code = randomBytes(9).toString('hex')
  const linked = join(here, 'site.json')
  const { url, token } = existsSync(linked) ? JSON.parse(readFileSync(linked, 'utf8')) : {}
  let server: ChildProcess
  let stopping: (() => void) | undefined
  let fails = 0
  function run() {
    const since = Date.now()
    server = spawn(process.execPath, ['server/index.ts'], {
      cwd: here,
      windowsHide: true,
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
      env: {
        ...process.env,
        DB_PATH: join(home, 'data', 'fatifit.db'),
        PORT: port,
        SETUP_CODE: code,
        FLASH_COPIES: '1',
        PHONE_ACCESS: '1',
        ...(url && { SITE_URL: url, SITE_TOKEN: token }),
      },
    })
    server.once('exit', (status) => {
      if (stopping) return stopping()
      fails = Date.now() - since > 60_000 ? 0 : fails + 1
      console.error(new Date().toISOString(), `Сервер остановился (${status}), запускаю снова`)
      setTimeout(run, Math.min(60, 2 ** fails) * 1000)
    })
  }
  createServer((socket) => {
    socket.on('error', () => {})
    socket.once('data', (word) => {
      if (String(word) !== 'stop') return void socket.end(code)
      stopping = () => socket.end('ok', () => process.exit(0))
      if (server.exitCode === null) server.disconnect()
      else stopping()
    })
  })
    .on('error', () => process.exit(0))
    .listen(pipe, run)
}

/** From a flash drive or the downloads into the profile, so the drive can be taken out. An update goes the same way. */
async function install() {
  await ask('stop')
  rmSync(`${app}.new`, { recursive: true, force: true })
  cpSync(here, `${app}.new`, { recursive: true })
  rmSync(app, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 })
  renameSync(`${app}.new`, app)
  const [desktop, startup] = trial
    ? [`'${trial}'`, `'${home}'`]
    : ["[Environment]::GetFolderPath('Desktop')", "[Environment]::GetFolderPath('Startup')"]
  const link = (folder: string, args: string) => `
    $s = $shell.CreateShortcut((Join-Path (${folder}) 'FatiFit.lnk'))
    $s.TargetPath = "$app\\node\\node.exe"; $s.Arguments = '${args}'; $s.WorkingDirectory = $app
    $s.IconLocation = "$app\\fatifit.ico"; $s.WindowStyle = 7; $s.Save()`
  const script = `$ErrorActionPreference = 'Stop'; $shell = New-Object -ComObject WScript.Shell
    $app = ${trial ? `'${app}'` : "'%LOCALAPPDATA%\\FatiFit\\app'"}
    ${link(desktop, 'server\\studio.ts')}
    ${link(startup, 'server\\studio.ts background')}`
  try {
    execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
      stdio: 'pipe',
      timeout: 30_000,
    })
  } catch (error) {
    console.error('Ярлыки не создались, запускайте FatiFit через start.cmd.', String(error).slice(0, 300))
  }
}

async function start(background: boolean) {
  if (here.toLowerCase() !== app.toLowerCase()) {
    console.log('Устанавливаю FatiFit, это займёт до минуты…')
    await install()
    const node = join(app, 'node', 'node.exe')
    const args = [join(app, 'server', 'studio.ts'), ...process.argv.slice(2)]
    return spawnSync(node, args, { cwd: app, stdio: 'inherit' }).status ?? 1
  }
  if ((await ask('code')) === null) {
    mkdirSync(home, { recursive: true })
    const out = openSync(log, 'w')
    const options = { cwd: app, detached: true, windowsHide: true, stdio: ['ignore', out, out] as const }
    spawn(process.execPath, [import.meta.filename, 'keep'], { ...options, stdio: [...options.stdio] }).unref()
  }
  for (let i = 0; i < 80; i++) {
    const me = await fetch(`${site}/api/me`).then(
      (res) => res.json() as Promise<{ needsSetup: boolean }>,
      () => null,
    )
    if (me) {
      // The code only lets the first owner in, so it can travel to the form by itself.
      const page = `${site}/admin${me.needsSetup ? `#/code/${await ask('code')}` : ''}`
      if (trial) console.log(page)
      else if (!background) spawnSync('cmd', ['/c', 'start', '', page])
      return 0
    }
    await new Promise((go) => setTimeout(go, 250))
  }
  console.error(`FatiFit не запустился. Причина записана в файле ${log}`)
  return 1
}

const word = process.argv[2]
if (process.platform !== 'win32' || !existsSync(join(here, 'node', 'node.exe'))) {
  console.error('Сначала соберите папку для студии на Windows: npm run pack')
  process.exitCode = 1
} else if (word === 'keep') keep()
else if (word === 'stop') console.log((await ask('stop')) ? 'FatiFit остановлен.' : 'FatiFit и так не работает.')
else process.exitCode = await start(word === 'background')
