import { useQuery } from '@tanstack/react-query'
import { Button, EmptyState, buttonClassName } from 'paper-ui'
import { useState } from 'react'
import { contentHref, contentItemQuery, contentKinds, type ContentItem, type ContentKind } from '../lib/admin-content'
import { AdminContentEditor } from './AdminContentEditor'
import { AdminDetail } from './AdminListDetail'
import { AppLink } from './router-link'

/** A saved document's editor, or why it can't be shown. A read that fails once the editor is open keeps it open. */
export function AdminContentDocument({ kind, namespace, id, now }: { kind: ContentKind; namespace: string; id: string; now: number }) {
  const { label, plural } = contentKinds[kind]
  const item = useQuery(contentItemQuery(kind, namespace, id))
  const found = item.data?.kind === 'found' ? item.data.data : undefined
  const [loaded, setLoaded] = useState<ContentItem>()
  if (found && found !== loaded) setLoaded(found)
  const shown = found ?? (loaded?.id === id ? loaded : undefined)

  if (shown) {
    // A refresh that fails outright keeps the last copy it read.
    const stale = (found && !item.isRefetchError) || !item.data ? null
      : item.data.kind === 'not-found' ? `This ${label.toLowerCase()} no longer exists.`
      : `The latest copy of this ${label.toLowerCase()} couldn’t be loaded.`
    return <AdminContentEditor key={id} kind={kind} namespace={namespace} item={shown} now={now} stale={stale} />
  }
  if (!item.data) return null
  const missing = item.data.kind === 'not-found'
  return (
    <AdminDetail label={`${label} views`}>
      <EmptyState
        headingLevel={1}
        title={missing ? `${label} not found` : `This ${label.toLowerCase()} couldn’t be loaded`}
        description={missing ? `This ${label.toLowerCase()} doesn’t exist in the ${namespace} namespace.` : 'Try loading it again.'}
        actions={<>
          {missing ? null : <Button loading={item.isFetching} onClick={() => void item.refetch()}>Try again</Button>}
          <AppLink className={buttonClassName({ variant: 'outline' })} href={contentHref.list(kind, namespace)}>Back to {plural.toLowerCase()}</AppLink>
        </>}
      />
    </AdminDetail>
  )
}
