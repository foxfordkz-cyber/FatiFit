/** Only the parts of the Workers runtime that cloudflare.ts uses. */
declare module 'cloudflare:workers' {
  export interface Storage {
    sql: { exec(sql: string, ...args: unknown[]): { toArray(): unknown[] } }
    transactionSync<T>(work: () => T): T
    setAlarm(at: number): Promise<void>
    deleteAll(): Promise<void>
  }
  export interface State {
    storage: Storage
    blockConcurrencyWhile<T>(work: () => Promise<T>): Promise<T>
  }
  export class DurableObject<E> {
    protected ctx: State
    protected env: E
    constructor(ctx: State, env: E)
  }
}
declare module '*.sql' {
  const text: string
  export default text
}
