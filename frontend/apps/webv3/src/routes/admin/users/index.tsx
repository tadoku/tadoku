import { createFileRoute } from '@tanstack/react-router'
import { EmptyState } from 'paper-ui'
import { pagedTitle } from '../../../lib/page-meta'

export const Route = createFileRoute('/admin/users/')({
  head: ({ match }) => ({ meta: [{ title: pagedTitle('Users · Admin', match.search.page ?? 1) }] }),
  component: () => (
    <div className="px-gutter pb-frame-bottom pt-frame-top">
      <EmptyState headingLevel={2} title="Select a user" />
    </div>
  ),
})
