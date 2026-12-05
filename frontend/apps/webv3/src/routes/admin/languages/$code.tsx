import { createFileRoute } from '@tanstack/react-router'
import { AdminLanguage } from '../../../components/AdminLanguage'

export const Route = createFileRoute('/admin/languages/$code')({
  head: () => ({ meta: [{ title: 'Language · Admin · Tadoku' }] }),
  component: function LanguagePage() {
    return <AdminLanguage code={Route.useParams().code} />
  },
})
