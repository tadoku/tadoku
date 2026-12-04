import { createFileRoute } from '@tanstack/react-router'
import { EmptyState } from 'paper-ui'

export const Route = createFileRoute('/admin/users/')({
  head: () => ({ meta: [{ title: 'Users · Admin · Tadoku' }] }),
  component: () => (
    <div className="px-gutter pb-frame-bottom pt-frame-top">
      <EmptyState headingLevel={2} title="Select a user" description="Their profile and the actions on their account open here." />
    </div>
  ),
})
