import type { Storage } from 'cloudflare:workers'
import type { DB } from './db.ts'

/** The same few calls as in db.ts, over the database of a Durable Object. */
export function openStorage(storage: Storage): DB {
  const all = <T>(query: string, ...args: unknown[]) => storage.sql.exec(query, ...args).toArray() as T[]
  return {
    all,
    get: <T>(query: string, ...args: unknown[]) => all<T>(query, ...args)[0] as T | undefined,
    run(query, ...args) {
      all(query, ...args)
      return all<{ id: number; changes: number }>('SELECT last_insert_rowid() AS id, changes() AS changes')[0]
    },
    tx: (work) => storage.transactionSync(work),
    settle() {},
  }
}
