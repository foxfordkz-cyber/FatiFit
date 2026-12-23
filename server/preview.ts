/*
 * The invented studio on the internet, for showing before the launch: new data at every start, nothing kept.
 * Real clients belong on a server in Kazakhstan, started with `npm start`.
 */
if (!process.env.DEMO_PASSWORD) {
  console.error('Задайте DEMO_PASSWORD: пароль из открытого кода для показа в интернете не годится.')
  process.exit(1)
}
const path = process.env.DB_PATH || '/tmp/fatifit/demo.db'
process.argv[2] = path
process.env.DB_PATH = path
process.env.HOST ??= '0.0.0.0'
await import('./seed.ts')
await import('./index.ts')
export {}
