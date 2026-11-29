import { createFileRoute } from '@tanstack/react-router'
import { AdminLanguages } from '../../components/AdminLanguages'
import { languagesQuery } from '../../lib/admin-languages'

export const Route = createFileRoute('/admin/languages')({
  head: () => ({ meta: [{ title: 'Languages · Admin · Tadoku' }] }),
  loader: ({ context: { queryClient } }) => queryClient.ensureQueryData(languagesQuery()),
  component: AdminLanguages,
})
