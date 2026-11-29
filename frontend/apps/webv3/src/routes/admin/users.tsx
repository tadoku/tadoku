import { createFileRoute } from '@tanstack/react-router'
import { AdminUsers } from '../../components/AdminUsers'
import { usersQuery } from '../../lib/admin-users'
import { z } from '../../lib/zod'

export const Route = createFileRoute('/admin/users')({
  head: () => ({ meta: [{ title: 'Users · Admin · Tadoku' }] }),
  validateSearch: z.object({
    q: z.coerce.string().trim().optional().catch(undefined),
    page: z.coerce.number().int().min(1).optional().catch(undefined),
  }),
  loaderDeps: ({ search }) => ({ q: search.q ?? '', page: search.page ?? 1 }),
  loader: ({ context: { queryClient }, deps }) => queryClient.ensureQueryData(usersQuery(deps.q, deps.page)),
  component: AdminUsers,
})
