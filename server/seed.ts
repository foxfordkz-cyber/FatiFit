/* Writes the invented studio to a file, data/demo.db unless told otherwise. */
import { rmSync } from 'node:fs'
import { openDb } from './db.ts'
import { fillDemo } from './demo-data.ts'
import { DEMO } from './demo-user.ts'

const path = process.argv[2] ?? 'data/demo.db'
for (const suffix of ['', '-wal', '-shm']) rmSync(path + suffix, { force: true })
const db = openDb(path)
await fillDemo(db, DEMO.password)
db.close()
console.log(`Демо-база готова: ${path}. Логин и пароль записаны в server/demo-user.ts`)
