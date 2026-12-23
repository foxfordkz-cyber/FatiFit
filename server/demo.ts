/* The built app on invented data, over plain HTTP. */
process.env.DB_PATH = 'data/demo.db'
process.env.INSECURE_HTTP = '1'
process.env.HOST ??= 'localhost'
await import('./index.ts')
export {}
