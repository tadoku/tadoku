import { createFileRoute } from '@tanstack/react-router'
import { EmptyState } from 'paper-ui'

export const Route = createFileRoute('/admin/posts/$namespace/')({
  head: () => ({ meta: [{ title: 'Posts · Admin · Tadoku' }] }),
  component: () => (
    <div className="px-gutter pb-frame-bottom pt-frame-top">
      <EmptyState headingLevel={2} title="Select a post" description="Open one from the list to edit it, or write a new one." />
    </div>
  ),
})
