import type { Server } from 'node:http'
import { definePlugin } from 'nitro'
import type { ServerRequest } from 'nitro/types'

// A request queued during a stall can outlive Node's idle timer even when the gateway reused the socket within 3 seconds.
export default definePlugin(nitroApp => {
  const fetch = nitroApp.fetch
  nitroApp.fetch = request => {
    const socket = (request as ServerRequest).runtime?.node?.req.socket as { server?: Server } | undefined
    if (socket?.server) socket.server.keepAliveTimeout = 300_000
    return fetch(request)
  }
})
