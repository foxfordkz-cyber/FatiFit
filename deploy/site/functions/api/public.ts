/* The only moving part of the public site: the CRM in the studio leaves prices, times and contacts here, the page reads them. */
import { cleanInfo } from '../../../../src/shared/public-info.ts'

type Store = {
  get(key: string): Promise<string | null>
  put(key: string, value: string): Promise<void>
  delete(key: string): Promise<void>
}
type Call = { request: Request; env: { SITE: Store; SITE_TOKEN?: string } }

const answer = (body: string | null, status: number, cache = 'no-store') =>
  new Response(body, { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cache } })

export async function onRequestGet({ env }: Call) {
  const info = await env.SITE.get('info')
  return info ? answer(info, 200, 'public, max-age=60') : answer('null', 404)
}

/** Hashes have one length and tell nothing about the token, so comparing them gives a guesser no hints. */
async function same(a: string, b: string) {
  const hash = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))
  const [x, y] = await Promise.all([hash(a), hash(b)])
  return x.reduce((diff, byte, i) => diff | (byte ^ y[i]), 0) === 0
}

const allowed = async ({ request, env }: Call) =>
  !!env.SITE_TOKEN && same(request.headers.get('authorization') ?? '', `Bearer ${env.SITE_TOKEN}`)

export async function onRequestPut(call: Call) {
  if (!(await allowed(call))) return answer(null, 401)
  const text = await call.request.text()
  let info = null
  try {
    if (text.length <= 32_768) info = cleanInfo(JSON.parse(text))
  } catch {}
  if (!info) return answer(null, 400)
  await call.env.SITE.put('info', JSON.stringify(info))
  return answer(null, 204)
}

/** The owner has switched the site off: it goes back to the standard prices. */
export async function onRequestDelete(call: Call) {
  if (!(await allowed(call))) return answer(null, 401)
  await call.env.SITE.delete('info')
  return answer(null, 204)
}
