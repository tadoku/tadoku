import { Flash, Surface } from 'paper-ui'
import { useId, type ReactNode } from 'react'

/**
 * The editor's side panel that owns publishing: the saved status, the fields that decide when the public sees it, the
 * save button that names what saving does, why the last save failed beside it, and a quiet delete at the foot.
 */
export function AdminPublishPanel({ status, saved, action, failure, remove, children }: {
  /** The saved document's status tag; omitted for a document that was never saved. */
  status?: ReactNode
  /** When it was last saved, or omitted for a new document. */
  saved?: string
  action: ReactNode
  /** Why the last save failed, shown beside the action, which stays in view while the panel's form is scrolled. */
  failure?: string | null
  remove?: ReactNode
  children: ReactNode
}) {
  const headingId = useId()

  return (
    <Surface as="section" className="grid min-w-0 gap-4 p-record-inset" aria-labelledby={headingId}>
      <div className="flex items-center justify-between gap-inline">
        <h2 id={headingId} className="m-0 font-body text-label leading-label text-muted uppercase">Publishing</h2>
        {status}
      </div>
      {children}
      {failure ? <Flash variant="danger" role="alert">{failure}</Flash> : null}
      {action}
      <div className="flex flex-wrap items-center justify-between gap-inline">
        <span className="text-metadata text-muted">{saved ? `Last saved ${saved}` : 'Not saved yet'}</span>
        {remove}
      </div>
    </Surface>
  )
}
