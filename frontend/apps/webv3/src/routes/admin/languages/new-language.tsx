import { createFileRoute } from '@tanstack/react-router'
import { AdminLanguageNew } from '../../../components/AdminLanguageNew'

// Longer than any language code can be, so no language's address is taken.
export const Route = createFileRoute('/admin/languages/new-language')({
  head: () => ({ meta: [{ title: 'New language · Admin · Tadoku' }] }),
  component: AdminLanguageNew,
})
