import { useNavigate } from '@tanstack/react-router'
import { Button, Modal } from 'paper-ui'
import { contentHref, contentKinds, useDeleteContent, type ContentItem, type ContentKind } from '../lib/admin-content'
import { adminRefused } from './admin-refused'

/** Deletes a saved document after confirming, then opens its namespace's list. */
export function AdminContentDelete({ kind, namespace, item }: { kind: ContentKind; namespace: string; item: ContentItem }) {
  const { label } = contentKinds[kind]
  const navigate = useNavigate()
  const deleteContent = useDeleteContent()

  return (
    <Modal
      trigger={<Button variant="destructive-ghost" className="justify-self-start">Delete {label.toLowerCase()}</Button>}
      title={`Delete ${label.toLowerCase()}`}
      footer={{
        kind: 'confirm',
        label: 'Delete',
        pendingLabel: 'Deleting…',
        variant: 'destructive',
        onConfirm: async () => {
          const result = await deleteContent(kind, namespace, item.id)
          if (!result.ok) return result.reason === 'forbidden' ? adminRefused : `The ${label.toLowerCase()} couldn’t be deleted. Try again.`
          await navigate({ href: contentHref.list(kind, namespace), ignoreBlocker: true })
          return null
        },
      }}
    >
      <p>Delete “{item.title}”? This can’t be undone.</p>
    </Modal>
  )
}
