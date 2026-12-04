import { useQuery } from '@tanstack/react-query'
import { Button, EmptyState, buttonClassName } from 'paper-ui'
import { contentHref, contentItemQuery, contentKinds, type ContentKind } from '../lib/admin-content'
import { AdminContentEditor } from './AdminContentEditor'
import { AdminDetail } from './AdminListDetail'
import { AppLink } from './router-link'

/** A saved document's editor, or why it can't be shown. */
export function AdminContentDocument({ kind, namespace, id, now }: { kind: ContentKind; namespace: string; id: string; now: number }) {
  const { label, plural } = contentKinds[kind]
  const item = useQuery(contentItemQuery(kind, namespace, id))

  if (item.data?.kind === 'found') return <AdminContentEditor key={id} kind={kind} namespace={namespace} item={item.data.data} now={now} />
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
