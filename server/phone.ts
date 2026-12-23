import { serve } from '@hono/node-server'
import { networkInterfaces } from 'node:os'

/**
 * This computer's address in the owner's private NetBird network, or null while NetBird is off.
 * The name of the interface matters: mobile operators hand out addresses from the same range to strangers.
 */
export function netbirdAddress(all = networkInterfaces()) {
  const inRange = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./
  return all.wt0?.find((a) => a.family === 'IPv4' && inRange.test(a.address))?.address ?? null
}

/** Listens on the address as long as there is one. Call the result again and again: it follows every change. */
export function phoneDoor(fetch: Parameters<typeof serve>[0]['fetch'], port: number, address: () => string | null) {
  let door: { at: string; server: ReturnType<typeof serve> } | null = null
  let complained = ''
  return () => {
    const at = address()
    if (door && door.at === at) return
    if (door) {
      door.server.close()
      if ('closeAllConnections' in door.server) door.server.closeAllConnections()
      door = null
    }
    if (!at) return
    const mine = (door = { at, server: serve({ fetch, port, hostname: at }) })
    mine.server.on('error', (error) => {
      if (door === mine) door = null
      if (complained !== at) console.error(new Date().toISOString(), 'Вход с телефона не открылся', String(error))
      complained = at
    })
  }
}
