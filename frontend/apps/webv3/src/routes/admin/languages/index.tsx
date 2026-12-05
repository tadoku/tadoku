import { createFileRoute } from '@tanstack/react-router'
import { EmptyState } from 'paper-ui'

export const Route = createFileRoute('/admin/languages/')({
  head: () => ({ meta: [{ title: 'Languages · Admin · Tadoku' }] }),
  component: () => (
    <div className="px-gutter pb-frame-bottom pt-frame-top">
      <EmptyState headingLevel={2} title="Select a language" description="Its code and ISO 639-3 reference, and renaming it, open here." />
    </div>
  ),
})
