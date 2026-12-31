import { createMiddleware } from '@tanstack/react-start'

export { adminKeys } from './management-keys'

/**
 * Answers a server function call with 403 unless its session belongs to an administrator. Put it first on every
 * admin server function: the admin route's check only decides what renders, and a call can be made without the page.
 */
export const adminOnly = createMiddleware({ type: 'function' }).server(async ({ next }) => {
  const { requireAdmin } = await import('./admin-access.server')
  await requireAdmin()
  return next()
})
