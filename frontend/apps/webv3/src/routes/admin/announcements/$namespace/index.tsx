import { createFileRoute } from '@tanstack/react-router'
import { EmptyState } from 'paper-ui'

export const Route = createFileRoute('/admin/announcements/$namespace/')({
  head: () => ({ meta: [{ title: 'Announcements · Admin · Tadoku' }] }),
  component: () => (
    <div className="px-gutter pb-frame-bottom pt-frame-top">
      <EmptyState headingLevel={2} title="Select an announcement" description="Open one from the list to edit it, or write a new one." />
    </div>
  ),
})
