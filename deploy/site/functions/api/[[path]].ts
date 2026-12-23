/* fatifit.pages.dev/api: hands every request to the CRM, which has no address of its own. */
type Office = { fetch(request: Request): Promise<Response> }
type Env = { OFFICE: { idFromName(name: string): unknown; get(id: unknown): Office } }

export async function onRequest({ request, env }: { request: Request; env: Env }) {
  const own = new Request(request)
  // Cloudflare writes the caller's address itself; whatever the caller put into X-Forwarded-For is dropped.
  own.headers.set('x-forwarded-for', request.headers.get('cf-connecting-ip') ?? 'unknown')
  const res = await env.OFFICE.get(env.OFFICE.idFromName('fatifit')).fetch(own)
  return new Response(res.body, res)
}
