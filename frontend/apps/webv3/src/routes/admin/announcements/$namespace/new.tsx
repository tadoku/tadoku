import { createFileRoute } from '@tanstack/react-router'
import { AnnouncementEditor } from '../../../../components/AnnouncementEditor'
import { loadCodeEditor } from '../../../../components/code-editor'

export const Route = createFileRoute('/admin/announcements/$namespace/new')({
  // Split with the page so admin reads stay out of every page's entry scripts.
  codeSplitGroupings: [['loader', 'component']],
  head: () => ({ meta: [{ title: 'New announcement · Admin · Tadoku' }] }),
  loader: () => void loadCodeEditor(),
  component: function NewAnnouncement() {
    const { namespace } = Route.useParams()
    return <AnnouncementEditor namespace={namespace} />
  },
})
