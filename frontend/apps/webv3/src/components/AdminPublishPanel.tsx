import { Flash, SectionHeading, Surface } from 'paper-ui'
import { useId, type ReactNode } from 'react'

/**
 * The editor's panel that owns publishing: the saved status, the fields that decide when the public sees it, the save
 * button that names what saving does, why the last save failed or that it succeeded beside it, and a quiet action at
 * the foot. It stands on its own surface, or is one section of an `AdminDetail` inspector.
 */
export function AdminPublishPanel({ placement = 'surface', status, saved, action, failure, confirmation, secondary, children }: {
  placement?: 'surface' | 'inspector'
  /** The saved document's status tag; omitted for a document that was never saved. */
  status?: ReactNode
  /** When it was last saved, or omitted for a new document. */
  saved?: string
  action: ReactNode
  /** Why the last save failed, shown beside the action, which stays in view while the panel's form is scrolled. */
  failure?: string | null
  /** That the last save succeeded, for an editor that stays open after saving. */
  confirmation?: string | null
  /** A quiet action beside when it was last saved, such as Delete. */
  secondary?: ReactNode
  children: ReactNode
}) {
  const headingId = useId()
  const content = (
    <>
      {children}
      {failure ? <Flash variant="danger" role="alert">{failure}</Flash> : null}
      {confirmation ? <Flash variant="success">{confirmation}</Flash> : null}
      {action}
      <div className="flex flex-wrap items-center justify-between gap-inline">
        <span className="text-metadata text-muted">{saved ? `Last saved ${saved}` : 'Not saved yet'}</span>
        {secondary}
      </div>
    </>
  )

  if (placement === 'inspector') {
    return (
      <section className="grid min-w-0 content-start gap-4" aria-labelledby={headingId}>
        <SectionHeading level={2} id={headingId} title="Publishing" status={status} className="mb-0" />
        {content}
      </section>
    )
  }
  return (
    <Surface as="section" className="grid min-w-0 gap-4 p-record-inset" aria-labelledby={headingId}>
      <div className="flex items-center justify-between gap-inline">
        <h2 id={headingId} className="m-0 font-body text-label leading-label text-muted uppercase">Publishing</h2>
        {status}
      </div>
      {content}
    </Surface>
  )
}
