import { createFileRoute } from '@tanstack/react-router'
import { EmptyState } from 'paper-ui'

// A placeholder until the tab's own read lands.
export const Route = createFileRoute('/admin/users/$id/contests')({
  // Split with the page so admin reads stay out of every page's entry scripts.
  codeSplitGroupings: [['loader', 'component']],
  component: () => <EmptyState headingLevel={2} title="Contests" description="This tab isn’t available yet." />,
})
