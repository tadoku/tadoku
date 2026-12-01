import { readViewer } from './session.server'

/**
 * Throws a 403 response unless the request's session belongs to a signed-in administrator, or a 503 response when the
 * account service can't say, so a change refused for access is never mistaken for an outage or the other way round.
 */
export async function requireAdmin() {
  const viewer = await readViewer()
  if (viewer.status === 'signed-in' && viewer.role === 'admin') return

  const headers = { 'Cache-Control': 'private, no-store', Vary: 'Cookie' }
  if (viewer.status === 'unavailable') throw new Response('Service Unavailable', { status: 503, headers })
  throw new Response('Forbidden', { status: 403, headers })
}
