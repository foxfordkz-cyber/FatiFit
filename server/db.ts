import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { today } from '../src/shared/dates.ts'

/** What the rest of the server needs. On Cloudflare the same comes from cloudflare.ts. */
export type DB = Omit<ReturnType<typeof openDb>, 'backup' | 'close'>

/** A thin layer over node:sqlite. Everything is synchronous, so a transaction is never interleaved with another request. */
export function openDb(path: string) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const sqlite = new DatabaseSync(path)
  sqlite.exec(
    'PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000; PRAGMA secure_delete = ON',
  )
  const version = Number(sqlite.prepare('PRAGMA user_version').get()!.user_version)
  if (version === 0) {
    sqlite.exec('BEGIN')
    sqlite.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'))
    sqlite.exec('PRAGMA user_version = 1; COMMIT')
  }
  return {
    all: <T>(sql: string, ...args: SQLInputValue[]) => sqlite.prepare(sql).all(...args) as T[],
    get: <T>(sql: string, ...args: SQLInputValue[]) => sqlite.prepare(sql).get(...args) as T | undefined,
    run: (sql: string, ...args: SQLInputValue[]) => {
      const { lastInsertRowid, changes } = sqlite.prepare(sql).run(...args)
      return { id: Number(lastInsertRowid), changes: Number(changes) }
    },
    tx<T>(work: () => T): T {
      sqlite.exec('BEGIN IMMEDIATE')
      try {
        const result = work()
        sqlite.exec('COMMIT')
        return result
      } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
      }
    },
    /** One copy a day, two weeks kept. It gets its name only when complete: a flash drive can be pulled out halfway. */
    backup(dir: string) {
      mkdirSync(dir, { recursive: true })
      const name = `fatifit-${today()}.db`
      const files = readdirSync(dir).filter((f) => /^fatifit-\d{4}-\d{2}-\d{2}\.db$/.test(f))
      if (!files.includes(name)) {
        const part = join(dir, 'fatifit.part')
        rmSync(part, { force: true })
        sqlite.prepare('VACUUM INTO ?').run(part)
        renameSync(part, join(dir, name))
      }
      for (const old of [...new Set([...files, name])].sort().slice(0, -14)) rmSync(join(dir, old))
    },
    /** Moves everything into the main file and empties the write-ahead file. */
    settle: () => sqlite.exec('PRAGMA wal_checkpoint(TRUNCATE)'),
    close: () => sqlite.close(),
  }
}
