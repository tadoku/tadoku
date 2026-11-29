import { useQuery } from '@tanstack/react-query'
import { Button, DescriptionList, EmptyState, Flash, PageHeader, SectionHeading, Surface, buttonClassName, listRows } from 'paper-ui'
import { PencilSquareIcon, iconClassName } from 'paper-ui/icons'
import { useState } from 'react'
import {
  contentHref,
  contentItemQuery,
  contentKinds,
  contentVersionQuery,
  contentVersionsQuery,
  formatInstant,
  useSaveContent,
  type ContentItem,
  type ContentKind,
  type ContentVersion,
} from '../lib/admin-content'
import { AdminContentBody } from './AdminContentBody'
import { ContentStatusTag } from './AdminContentList'
import { AppLink, renderLink } from './router-link'

const rows = listRows()
const versionsPerPage = 10

/**
 * A saved document as the public site shows it, with its details and versions. An administrator publishes or
 * unpublishes it, opens the editor, or views an earlier version and restores it.
 */
export function AdminContentPreview({ kind, namespace, id, now: loadedAt }: { kind: ContentKind; namespace: string; id: string; now: number }) {
  const { label, plural, body: format } = contentKinds[kind]
  const item = useQuery(contentItemQuery(kind, namespace, id))
  const versions = useQuery(contentVersionsQuery(kind, namespace, id))
  const [selected, setSelected] = useState<ContentVersion | null>(null)
  const version = useQuery({ ...contentVersionQuery(kind, namespace, id, selected?.id ?? ''), enabled: selected !== null })
  const saveContent = useSaveContent()
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  // The loader's clock keeps server and browser in step, and its later reads move it on; so does a save, such as Publish
  // stamping the browser's time.
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const now = Math.max(loadedAt, savedAt ?? loadedAt)

  if (item.data?.kind !== 'found') {
    return item.data?.kind === 'not-found'
      ? <EmptyState headingLevel={1} title={`${label} not found`} description={`This ${label.toLowerCase()} doesn’t exist in the ${namespace} namespace.`}
        actions={<AppLink className={buttonClassName({ variant: 'outline' })} href={contentHref.list(kind, namespace)}>Back to {plural.toLowerCase()}</AppLink>} />
      : <EmptyState headingLevel={1} title={`This ${label.toLowerCase()} couldn’t be loaded`} description="Try loading it again."
        actions={<Button loading={item.isFetching} onClick={() => void item.refetch()}>Try again</Button>} />
  }

  const data = item.data.data
  const viewing = selected && version.data?.ok ? version.data.data : null
  const save = async (changes: Partial<Pick<ContentItem, 'title' | 'body' | 'publishedAt'>>, failed: string) => {
    setPending(true)
    setFailure(null)
    const result = await saveContent({ kind, namespace, mode: 'update', ...data, ...changes })
    setPending(false)
    if (result.ok) setSavedAt(Date.now())
    else setFailure(failed)
    return result.ok
  }

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader
        title={viewing ? `${viewing.title} (version ${viewing.version})` : data.title}
        className="mb-0"
        backLink={{ href: contentHref.list(kind, namespace), label: plural }}
        renderLink={renderLink}
        status={<ContentStatusTag publishedAt={data.publishedAt} now={now} />}
        lead={<code>/{data.slug}</code>}
        actions={selected ? (
          <>
            <Button variant="ghost" disabled={pending} onClick={() => setSelected(null)}>Back to current</Button>
            <Button
              variant="outline"
              disabled={pending || !viewing}
              onClick={async () => {
                if (viewing && await save({ title: viewing.title, body: viewing.body }, 'The version couldn’t be restored. Try again.')) setSelected(null)
              }}
            >
              {pending ? 'Restoring…' : 'Restore this version'}
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="outline"
              disabled={pending}
              onClick={() => void save(
                { publishedAt: data.publishedAt ? null : new Date().toISOString() },
                data.publishedAt ? 'It couldn’t be unpublished. Try again.' : 'It couldn’t be published. Try again.',
              )}
            >
              {data.publishedAt ? 'Unpublish' : 'Publish'}
            </Button>
            <AppLink className={buttonClassName()} href={contentHref.edit(kind, namespace, id)}>
              <PencilSquareIcon className={iconClassName()} />Edit
            </AppLink>
          </>
        )}
      />
      {failure ? <Flash variant="danger" role="alert">{failure}</Flash> : null}
      {selected && version.data?.ok === false ? <Flash variant="danger" role="alert">This version couldn’t be loaded.</Flash> : null}
      <div className="grid grid-cols-workspace items-start gap-6 max-lg:grid-cols-single">
        <Surface as="article" className="min-w-0 p-record-inset" aria-label={`${label} preview`}>
          <AdminContentBody body={viewing?.body ?? data.body} format={format} />
        </Surface>
        <aside className="grid min-w-0 gap-6" aria-label={`${label} details`}>
          <DescriptionList
            items={[
              { label: 'Namespace', value: <code>{namespace}</code> },
              { label: 'Published at', value: data.publishedAt ? formatInstant(data.publishedAt) : 'Not published' },
              { label: 'Created', value: data.createdAt ? formatInstant(data.createdAt) : '–' },
              { label: 'Updated', value: data.updatedAt ? formatInstant(data.updatedAt) : '–' },
            ]}
          />
          {versions.data?.ok && versions.data.data.length > 0
            ? <VersionHistory versions={versions.data.data} selected={selected} select={setSelected} />
            : null}
        </aside>
      </div>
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
    <section className="grid gap-3" aria-labelledby="content-versions">
      <SectionHeading level={2} id="content-versions" title="Version history" />
      <ol className={rows.root()}>
        {newestFirst.slice(page * versionsPerPage, (page + 1) * versionsPerPage).map(version => {
          const current = selected ? selected.id === version.id : version.id === latest.id
          return (
            <li key={version.id} className={rows.item()}>
              <button
                type="button"
                aria-current={current || undefined}
                className="cursor-pointer border-0 bg-transparent p-0 text-start text-link hover:text-link-hover aria-[current=true]:font-semibold aria-[current=true]:text-ink"
                onClick={() => select(version.id === latest.id ? null : version)}
              >
                Version {version.version} · {formatInstant(version.createdAt)}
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
