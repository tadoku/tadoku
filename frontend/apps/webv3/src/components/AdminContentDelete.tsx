import { useNavigate } from '@tanstack/react-router'
import { Button, Modal } from 'paper-ui'
import { TrashIcon, iconClassName } from 'paper-ui/icons'
import { contentHref, contentKinds, useDeleteContent, type ContentItem, type ContentKind } from '../lib/admin-content'
import { adminRefused } from './admin-refused'
import { writePending } from './AdminContentDraft'
import { inspectorFootAction } from './AdminListDetail'

/**
 * The inspector foot's delete action: confirms in a dialog that names the document, deletes it, then opens its
 * namespace's list. It waits while the editor is `writing`,
 * and deletes through the editor's `exclusive` so no other write runs alongside it.
 */
export function AdminContentDelete({ kind, namespace, item, writing, exclusive }: {
  kind: ContentKind
  namespace: string
  item: ContentItem
  writing: boolean
  exclusive: (run: () => Promise<string | null>) => Promise<string | null | undefined>
}) {
  const { label } = contentKinds[kind]
  const navigate = useNavigate()
  const deleteContent = useDeleteContent()

  return (
    <Modal
      trigger={(
        <Button
          variant="destructive-ghost"
          className={inspectorFootAction}
          leadingIcon={<TrashIcon className={iconClassName('compact')} />}
          disabled={writing}
        >
          Delete {label.toLowerCase()}…
        </Button>
      )}
      title={`Delete “${item.title}”?`}
      footer={{
        kind: 'confirm',
        label: `Delete ${label.toLowerCase()}`,
        pendingLabel: 'Deleting…',
        variant: 'destructive',
        onConfirm: async () => {
          const failed = await exclusive(async () => {
            const result = await deleteContent(kind, namespace, item.id)
            if (!result.ok) return result.reason === 'forbidden' ? adminRefused : `The ${label.toLowerCase()} couldn’t be deleted. Try again.`
            await navigate({ href: contentHref.list(kind, namespace), ignoreBlocker: true })
            return null
          })
          return failed === undefined ? writePending : failed
        },
      }}
    >
      <p className="m-0">The {label.toLowerCase()} and its versions are removed. This can’t be undone.</p>
    </Modal>
  )
}
