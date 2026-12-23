/** An error whose text is meant for the person at the screen. `code` lets the screen offer a way out. */
export class UserError extends Error {
  status: 400 | 401 | 403 | 404 | 409 | 415 | 429
  code?: 'full' | 'duplicate' | 'repeat'
  constructor(message: string, status: UserError['status'] = 400, code?: UserError['code']) {
    super(message)
    this.status = status
    this.code = code
  }
}

export function need(ok: unknown, message: string, status?: UserError['status'], code?: UserError['code']): asserts ok {
  if (!ok) throw new UserError(message, status, code)
}
