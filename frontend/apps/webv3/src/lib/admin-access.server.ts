import { readViewer } from './session.server'

/** Throws a 403 response unless the request's session belongs to a signed-in administrator. */
export async function requireAdmin() {
  const viewer = await readViewer()
  if (viewer.status === 'signed-in' && viewer.role === 'admin') return
  throw new Response('Forbidden', { status: 403, headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie' } })
}
