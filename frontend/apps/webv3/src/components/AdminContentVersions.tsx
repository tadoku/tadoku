import { useQuery } from '@tanstack/react-query'
import { Button, EmptyState, Flash, Modal, StatusTag, listRows } from 'paper-ui'
import { useState } from 'react'
import {
  contentKinds,
  contentVersionQuery,
  contentVersionsQuery,
  formatInstant,
  type ContentKind,
  type ContentVersion,
  type ContentVersionDetail,
} from '../lib/admin-content'
import { AdminContentBody } from './AdminContentBody'

const rows = listRows()
const versionsPerPage = 10

/**
 * A saved document's versions. Choosing an earlier one shows it as the public site would, and `restore` saves its title
 * and body as the current ones, resolving to why it failed or null. Restoring asks first while `unsaved()` is true,
 * and waits while the editor is `writing`.
 */
export function AdminContentVersions({ kind, namespace, id, unsaved, writing, restore }: {
  kind: ContentKind
  namespace: string
  id: string
  unsaved: () => boolean
  writing: boolean
  restore: (version: ContentVersionDetail) => Promise<string | null>
}) {
  const format = contentKinds[kind].body
  const versions = useQuery(contentVersionsQuery(kind, namespace, id))
  const [selected, setSelected] = useState<ContentVersion | null>(null)
  const version = useQuery({ ...contentVersionQuery(kind, namespace, id, selected?.id ?? ''), enabled: selected !== null })
  const viewing = selected && version.data?.ok ? version.data.data : null
  const [restoring, setRestoring] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const restoreViewing = async () => {
    if (!viewing) return null
    setRestoring(true)
    setFailure(null)
    const failed = await restore(viewing)
    setRestoring(false)
    if (!failed) setSelected(null)
    return failed
  }

  if (versions.data?.ok === false) {
    return (
      <EmptyState
        headingLevel={2}
        variant="plain"
        title="Versions couldn’t be loaded"
        description="Try loading them again."
        actions={<Button loading={versions.isFetching} onClick={() => void versions.refetch()}>Try again</Button>}
      />
    )
  }
  if (!versions.data) return <p className="m-0 text-muted">Loading versions…</p>

  return (
    <div className="grid content-start gap-8">
      <VersionHistory
        versions={versions.data.data}
        selected={selected}
        select={choice => {
          // Choosing the version again retries a read that failed.
          if (choice && choice.id === selected?.id && (version.isError || version.data?.ok === false)) void version.refetch()
          setSelected(choice)
          setFailure(null)
        }}
      />
      {selected ? (
        <section aria-labelledby="content-version" aria-busy={!viewing && version.isFetching} className="grid min-w-0 gap-4">
          <div className="flex flex-wrap items-center justify-between gap-inline">
            <h2 id="content-version" className="m-0 font-display text-section font-bold leading-section">
              {viewing?.title ?? selected.title} (version {selected.version})
            </h2>
            <div className="flex flex-wrap gap-inline">
              <Button variant="ghost" disabled={restoring} onClick={() => setSelected(null)}>Back to current</Button>
              <Button
                variant="outline"
                disabled={!viewing || restoring || writing}
                onClick={async () => unsaved() ? setConfirming(true) : setFailure(await restoreViewing())}
              >
                {restoring ? 'Restoring…' : 'Restore this version'}
              </Button>
              <Modal
                open={confirming}
                onOpenChange={setConfirming}
                title="Replace unsaved changes?"
                footer={{ kind: 'confirm', label: 'Restore', pendingLabel: 'Restoring…', onConfirm: restoreViewing }}
              >
                <p>Restoring version {selected.version} saves it as the current one and discards the changes you haven’t saved.</p>
              </Modal>
            </div>
          </div>
          {failure ? <Flash variant="danger" role="alert">{failure}</Flash> : null}
          {viewing
            ? <AdminContentBody body={viewing.body} format={format} />
            : !version.isFetching && (version.isError || version.data?.ok === false)
              ? <Flash variant="danger" role="alert">Version {selected.version} couldn’t be loaded. Choose it again to retry.</Flash>
              : <p className="m-0 text-muted">Loading version {selected.version}…</p>}
        </section>
      ) : null}
    </div>
  )
}

/** Saved versions, newest first and ten at a time; choosing the newest returns to the current document. */
function VersionHistory({ versions, selected, select }: {
  versions: ContentVersion[]
  selected: ContentVersion | null
  select: (version: ContentVersion | null) => void
}) {
  const [page, setPage] = useState(0)
  const newestFirst = [...versions].reverse()
  const pages = Math.ceil(newestFirst.length / versionsPerPage)
  const latest = newestFirst[0]

  return (
    <section className="grid max-w-measure gap-3" aria-labelledby="content-versions">
      <h2 id="content-versions" className="m-0 font-body text-label leading-label text-muted uppercase">Version history</h2>
      <ol className={rows.root()}>
        {newestFirst.slice(page * versionsPerPage, (page + 1) * versionsPerPage).map(version => {
          const current = selected ? selected.id === version.id : version.id === latest.id
          return (
            <li key={version.id} className={rows.item()}>
              <button
                type="button"
                aria-current={current || undefined}
                className="grid cursor-pointer gap-1 border-0 bg-transparent p-0 text-start text-link hover:text-link-hover aria-[current=true]:text-ink"
                onClick={() => select(version.id === latest.id ? null : version)}
              >
                <span className="flex flex-wrap items-center gap-inline font-semibold">
                  Version {version.version}
                  {version.id === latest.id ? <StatusTag tone="neutral">Current</StatusTag> : null}
                </span>
                <span className="text-metadata text-muted">{formatInstant(version.createdAt)}</span>
              </button>
            </li>
          )
        })}
      </ol>
      {pages > 1 ? (
        <div className="flex items-center justify-between gap-inline">
          <Button variant="ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>Newer</Button>
          <span className="text-metadata text-muted">{page + 1} / {pages}</span>
          <Button variant="ghost" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>Older</Button>
        </div>
      ) : null}
    </section>
  )
}
