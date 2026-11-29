import { createFileRoute } from '@tanstack/react-router'
import { ManualPage } from '../../../components/ManualPage'

export const Route = createFileRoute('/_site/pages/manual')({
  head: () => ({ meta: [{ title: 'Guide · Tadoku' }] }),
  component: ManualPage,
})
