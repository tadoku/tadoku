import type { Server } from 'node:http'
import { definePlugin } from 'nitro'
import type { ServerRequest } from 'nitro/types'

/**
 * The gateway closes a connection idle for 3 seconds. Node's default 6 destroys one whose next request waits unread
 * behind a stall, a 503 at the gateway. Nitro creates the server without options; Node reads this as a response ends.
 */
export default definePlugin(nitroApp => {
  const fetch = nitroApp.fetch
  nitroApp.fetch = request => {
    const socket = (request as ServerRequest).runtime?.node?.req.socket as { server?: Server } | undefined
    if (socket?.server) socket.server.keepAliveTimeout = 300_000
    return fetch(request)
  }
})
