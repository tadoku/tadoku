import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { Button, EmptyState, Flash, Modal, StatusTag, cn, listRows } from 'paper-ui'
import { useRef, useState } from 'react'
import {
  contentHref,
  contentKinds,
  contentVersionQuery,
  contentVersionsQuery,
  formatInstant,
  type ContentKind,
  type ContentVersion,
  type ContentVersionDetail,
} from '../lib/admin-content'
import { stringifySearch } from '../lib/search'
import { AdminContentBody } from './AdminContentBody'

const rows = listRows()
const versionsPerPage = 10

/**
 * A saved document's versions beside the one chosen, which shows as the public site would; the newest is chosen first.
 * `restore` saves an earlier one's title and body as the current ones, resolving to why it failed or null. Restoring
 * asks first while `unsaved()` is true, and waits while the editor is `writing`.
 */
export function AdminContentVersions({ kind, namespace, id, unsaved, writing, beside, restore }: {
  kind: ContentKind
  namespace: string
  id: string
  unsaved: () => boolean
  writing: boolean
  /** Whether the editor is wide enough to show the chosen version beside the list rather than under it. */
  beside: boolean
  restore: (version: ContentVersionDetail) => Promise<string | null>
}) {
  const format = contentKinds[kind].body
  const navigate = useNavigate()
  const listPage = useSearch({ strict: false, select: search => search.page })
  const selectedVersion = useSearch({ strict: false, select: search => search.version })
  const historyPage = useSearch({ strict: false, select: search => search.versionsPage })
  const onViewChange = (next: { version?: number; versionsPage?: number }) => {
    const search = stringifySearch({ ...(listPage ? { page: listPage } : {}), tab: 'versions', ...next })
    void navigate({ href: `${contentHref.item(kind, namespace, id)}${search}`, resetScroll: false })
  }
  const versions = useQuery(contentVersionsQuery(kind, namespace, id))
  // No version in the URL follows the newest version, which a restore adds.
  const latest = versions.data?.ok ? versions.data.data.at(-1) : undefined
  const chosen = selectedVersion !== undefined && versions.data?.ok
    ? versions.data.data.find(item => item.version === selectedVersion) ?? null
    : null
  const selected = chosen ?? latest ?? null
  const earlier = selected !== null && selected.id !== latest?.id
  const version = useQuery({ ...contentVersionQuery(kind, namespace, id, selected?.id ?? ''), enabled: selected !== null })
  const viewing = selected && version.data?.ok ? version.data.data : null
  const shown = useRef<HTMLElement>(null)
  const [restoring, setRestoring] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const currentPage = historyPage && historyPage > 1 ? historyPage : undefined
  const restoreViewing = async () => {
    if (!viewing) return null
    setRestoring(true)
    setFailure(null)
    const failed = await restore(viewing)
    setRestoring(false)
    return failed
  }

  if (versions.data?.ok === false) {
    return (
      <EmptyState
        headingLevel={2}
        variant="plain"
        title="Versions couldn’t be loaded"
        actions={<Button loading={versions.isFetching} onClick={() => void versions.refetch()}>Try again</Button>}
      />
    )
  }
  if (!versions.data || !selected) return <p className="m-0 text-muted">Loading versions…</p>

  return (
    <div className={cn('grid content-start items-start gap-8', beside && 'grid-cols-list-preview')}>
      <VersionHistory
        versions={versions.data.data}
        selected={selected}
        historyPage={historyPage}
        onPageChange={versionsPage => onViewChange({ version: chosen?.version, versionsPage })}
        select={choice => {
          // Choosing the version again retries a read that failed.
          if (choice.id === selected.id && (version.isError || version.data?.ok === false)) void version.refetch()
          const nextVersion = choice.id === latest?.id ? undefined : choice.version
          if (nextVersion !== chosen?.version) onViewChange({ version: nextVersion, versionsPage: currentPage })
          setFailure(null)
          // Stacked in a narrow editor, the version shows below the list.
          shown.current?.scrollIntoView({ block: 'nearest' })
        }}
      />
      <section
        ref={shown}
        aria-labelledby="content-version"
        aria-busy={!viewing && version.isFetching}
        className={cn('grid min-w-0 gap-4 border-rule-subtle', beside ? 'border-s ps-gutter' : 'border-t pt-6')}
      >
        <div className="flex min-h-control flex-wrap items-center justify-between gap-inline">
          <p className="m-0 text-metadata text-muted">
            <span id="content-version" className="font-semibold text-ink">Version {selected.version}</span>
            {earlier ? ', saved ' : ', current, saved '}{formatInstant(selected.createdAt)}
          </p>
          {earlier ? (
            <>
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
            </>
          ) : null}
        </div>
        {failure ? <Flash variant="danger" role="alert">{failure}</Flash> : null}
        {viewing ? (
          <>
            <h2 className="m-0 font-display text-section font-bold leading-section">{viewing.title}</h2>
            <AdminContentBody body={viewing.body} format={format} />
          </>
        ) : !version.isFetching && (version.isError || version.data?.ok === false) ? (
          <Flash variant="danger" role="alert">Version {selected.version} couldn’t be loaded. Choose it again to retry.</Flash>
        ) : <p className="m-0 text-muted">Loading version {selected.version}…</p>}
      </section>
    </div>
  )
}

/** Saved versions, newest first and ten at a time, with the chosen one marked. */
function VersionHistory({ versions, selected, historyPage, onPageChange, select }: {
  versions: ContentVersion[]
  selected: ContentVersion
  historyPage?: number
  onPageChange: (versionsPage?: number) => void
  select: (version: ContentVersion) => void
}) {
  const newestFirst = [...versions].reverse()
  const pages = Math.ceil(newestFirst.length / versionsPerPage)
  const page = Math.min(Math.max(1, historyPage ?? 1), Math.max(1, pages)) - 1
  const latest = newestFirst[0]

  return (
    <section className="grid min-w-0 gap-3" aria-labelledby="content-versions">
      <h2 id="content-versions" className="m-0 font-body text-label leading-label text-muted uppercase">Version history</h2>
      <ol className={rows.root()}>
        {newestFirst.slice(page * versionsPerPage, (page + 1) * versionsPerPage).map(version => (
            <li key={version.id} className={rows.item()}>
              {/* oxlint-disable-next-line paper/button-recipe -- A two-line version row that reads as a link, not a button. */}
              <button
                type="button"
                aria-current={selected.id === version.id || undefined}
                className="grid cursor-pointer gap-1 border-0 bg-transparent p-0 text-start text-link hover:text-link-hover aria-[current=true]:text-ink"
                onClick={() => select(version)}
              >
                <span className="flex flex-wrap items-center gap-inline font-semibold">
                  Version {version.version}
                  {version.id === latest?.id ? <StatusTag tone="neutral">Current</StatusTag> : null}
                </span>
                <span className="text-metadata text-muted">{formatInstant(version.createdAt)}</span>
              </button>
            </li>
        ))}
      </ol>
      {pages > 1 ? (
        <div className="flex items-center justify-between gap-inline">
          <Button variant="ghost" disabled={page === 0} onClick={() => onPageChange(page <= 1 ? undefined : page)}>Newer</Button>
          <span className="text-metadata text-muted">{page + 1} / {pages}</span>
          <Button variant="ghost" disabled={page >= pages - 1} onClick={() => onPageChange(page + 2)}>Older</Button>
        </div>
      ) : null}
    </section>
  )
}
