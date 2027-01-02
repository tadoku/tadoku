import { useBlocker } from '@tanstack/react-router'
import { Modal } from 'paper-ui'
import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import {
  toFieldTime,
  useSaveContent,
  type ContentItem,
  type ContentKind,
  type ContentSave,
  type ContentWriteResult,
} from '../lib/admin-content'
import { adminRefused } from './admin-refused'
import type { PublicationChange } from './AdminContentPublishing'

/** The editor form's fields for a saved document, or empty ones for a new document. */
export const contentFields = (item?: ContentItem) => ({
  title: item?.title ?? '',
  slug: item?.slug ?? '',
  body: item?.body ?? '',
  publishedAt: toFieldTime(item?.publishedAt ?? null),
})
type ContentFields = ReturnType<typeof contentFields>
const fieldNames = Object.keys(contentFields()) as (keyof ContentFields)[]

/** What the saved document needs of the editor's form. */
interface ContentForm {
  state: { values: ContentFields }
  setFieldValue: (name: keyof ContentFields, value: string, options: { dontUpdateMeta: true; dontRunListeners: true }) => void
}

/** Why a write didn't start: another one was still pending. */
export const writePending = 'Another change is still being saved. Try again once it finishes.'

type Refusal = Extract<ContentWriteResult<unknown>, { ok: false }>['reason']

export function saveFailure(reason: Refusal, label: string, slug: string) {
  const document = label.toLowerCase()
  switch (reason) {
    case 'conflict': return { slug, message: `Another ${document} in this namespace already uses this slug.` }
    case 'rejected': return 'The API rejected these fields. Check the slug, title and content.'
    case 'not-found': return `This ${document} no longer exists.`
    case 'forbidden': return adminRefused
    case 'unavailable':
      return 'Couldn’t reach the API. Your changes are still here.'
  }
}

export const changeFailure = (publishedAt: PublicationChange) =>
  publishedAt === null ? 'It couldn’t be made a draft. Try again.'
    : publishedAt === 'now' ? 'It couldn’t be published. Try again.'
    : 'It couldn’t be scheduled. Try again.'

/**
 * The document behind an editor's form, as last read or written. `edited` names the fields whose values differ from
 * it, which hold unsaved changes. A newer `item` becomes the saved document and fills the fields without unsaved
 * changes. `write` saves the saved document with `changes`, leaving the form out, then fills the form from the result:
 * keeping unsaved changes, or replacing them. It calls `started` once no other write is pending.
 *
 * Every write replaces the whole document, so the editor runs one at a time: `exclusive` runs a write unless another
 * is pending, and otherwise resolves to undefined without running it. `writing` is true while one is pending; the
 * editor's writes and fields wait for it.
 */
export function useSavedContent(kind: ContentKind, namespace: string, item: ContentItem | undefined, form: ContentForm) {
  const saveContent = useSaveContent()
  const [saved, setSaved] = useState(item)
  const [lastRead, setLastRead] = useState(item)
  if (item !== lastRead) {
    setLastRead(item)
    if (item) setSaved(item)
  }
  const [writing, setWriting] = useState(false)
  const held = useRef(false)
  const edited = useCallback((values: ContentFields) => {
    const baseline = contentFields(saved)
    return fieldNames.filter(name => values[name] !== baseline[name])
  }, [saved])
  const fill = (fields: ContentFields, names: (keyof ContentFields)[]) =>
    names.forEach(name => form.setFieldValue(name, fields[name], { dontUpdateMeta: true, dontRunListeners: true }))

  // The fields still showing the previous saved document follow it to the new one. The publication time always does:
  // it is edited only in the publishing section, which closes when the saved document changes.
  const shown = useRef(saved)
  // oxlint-disable-next-line paper/no-effect -- The form's store is outside React.
  useEffect(() => {
    if (saved === shown.current) return
    const before = contentFields(shown.current)
    shown.current = saved
    fill(contentFields(saved), fieldNames.filter(name => name === 'publishedAt' || form.state.values[name] === before[name]))
  })

  const exclusive = async <T,>(run: () => Promise<T>) => {
    if (held.current) return undefined
    held.current = true
    setWriting(true)
    try {
      return await run()
    } finally {
      held.current = false
      // Enables the save buttons before the form gives focus back to the one that was pressed.
      flushSync(() => setWriting(false))
    }
  }
  const write = (
    document: ContentItem,
    changes: Partial<Pick<ContentSave, 'title' | 'body' | 'publishedAt'>>,
    unsaved: 'keep' | 'replace',
    started?: () => void,
  ) => exclusive(async () => {
    started?.()
    const result = await saveContent({ kind, namespace, mode: 'update', ...document, ...changes })
    // Shows the written document before focus returns to the action that wrote it.
    if (result.ok) flushSync(() => adopt(result.data, unsaved))
    return result
  })
  /**
   * Makes the written `next` the saved document, as a save that the form's values produced does with `replace`. A
   * write answers without timestamps, so they stay those of the latest read.
   */
  const adopt = (next: ContentItem, unsaved: 'keep' | 'replace' = 'keep') => {
    if (unsaved === 'replace') fill(contentFields(next), fieldNames)
    setSaved(read => ({
      ...next,
      createdAt: next.createdAt || (read?.createdAt ?? ''),
      updatedAt: next.updatedAt || (read?.updatedAt ?? ''),
    }))
  }

  return { saved, edited, adopt, write, exclusive, writing }
}

/**
 * Asks before leaving the document while `unsaved()` is true, but not when only the list beside it changes page.
 * Closing the tab asks through the browser's own prompt.
 */
export function UnsavedChangesPrompt({ label, unsaved }: { label: string; unsaved: () => boolean }) {
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => current.pathname !== next.pathname && unsaved(),
    enableBeforeUnload: unsaved,
    withResolver: true,
  })

  return (
    <Modal
      open={blocker.status === 'blocked'}
      onOpenChange={open => { if (!open) blocker.reset?.() }}
      title="Discard unsaved changes?"
      footer={{
        kind: 'confirm',
        label: 'Discard changes',
        pendingLabel: 'Leaving…',
        variant: 'destructive',
        cancelLabel: 'Keep editing',
        onConfirm: async () => {
          blocker.proceed?.()
          return null
        },
      }}
    >
      <p>This {label.toLowerCase()} has changes that aren’t saved. Leaving discards them.</p>
    </Modal>
  )
}
