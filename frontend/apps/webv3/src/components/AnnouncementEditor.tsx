import { useQuery } from '@tanstack/react-query'
import { useHydrated, useNavigate, useSearch } from '@tanstack/react-router'
import { Button, buttonClassName, cn, EmptyState, Flash, Modal, usePaperForm, useStore, useToast } from 'paper-ui'
import { ChevronLeftIcon, TrashIcon, iconClassName } from 'paper-ui/icons'
import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import {
  announcementHref,
  announcementQuery,
  announcementStyles,
  announcementWindow,
  announcementWindowLabels,
  useDeleteAnnouncement,
  useSaveAnnouncement,
  type AdminAnnouncement,
  type AnnouncementStyle,
} from '../lib/admin-announcements'
import { formatInstant, fromFieldTime, toFieldTime, useLoaderClock } from '../lib/admin-content'
import { learnMoreHref } from '../lib/content'
import { stringifySearch } from '../lib/search'
import { adminRefused } from './admin-refused'
import { AnnouncementWindowDot } from './AdminAnnouncements'
import { AdminContentBody } from './AdminContentBody'
import { UnsavedChangesPrompt } from './AdminContentDraft'
import { AdminDetail, InspectorAction, InspectorRow, inspectorFootAction } from './AdminListDetail'
import { AppLink } from './router-link'
import { loadCodeEditor } from './code-editor'

// CodeMirror loads only with the editor, so other admin and member pages never fetch it.
const CodeEditor = lazy(loadCodeEditor)
const editorPlaceholder = <div className="h-code" />

const styleLabels: Record<AnnouncementStyle, string> = { info: 'Info', success: 'Success', warning: 'Warning', error: 'Error' }
const tones = { info: 'information', success: 'success', warning: 'warning', error: 'danger' } as const

const announcementFields = (announcement?: AdminAnnouncement) => ({
  title: announcement?.title ?? '',
  style: announcement?.style ?? ('info' as AnnouncementStyle),
  href: announcement?.href ?? '',
  startsAt: toFieldTime(announcement?.startsAt),
  endsAt: toFieldTime(announcement?.endsAt),
  content: announcement?.content ?? '',
})

/** The list's address with its page, which every link back to it keeps. */
function useListHref(namespace: string) {
  const page = useSearch({ strict: false, select: search => search.page })
  return `${announcementHref.list(namespace)}${page ? stringifySearch({ page }) : ''}`
}

/** A saved announcement's editor, or why it can't be shown. A read that fails once the editor is open keeps it open. */
export function AnnouncementDocument({ namespace, id, now }: { namespace: string; id: string; now: number }) {
  const listHref = useListHref(namespace)
  const item = useQuery(announcementQuery(namespace, id))
  const found = item.data?.kind === 'found' ? item.data.data : undefined
  const [loaded, setLoaded] = useState<AdminAnnouncement>()
  if (found && found !== loaded) setLoaded(found)
  const shown = found ?? (loaded?.id === id ? loaded : undefined)

  if (shown) {
    const stale = found || !item.data ? null
      : item.data.kind === 'not-found' ? 'This announcement no longer exists.'
      : 'The latest copy of this announcement couldn’t be loaded.'
    return <AnnouncementEditor key={id} namespace={namespace} saved={{ announcement: shown, now }} stale={stale} />
  }
  if (!item.data) return null
  const missing = item.data.kind === 'not-found'
  return (
    <AdminDetail label="Announcement views">
      <EmptyState
        headingLevel={1}
        title={missing ? 'Announcement not found' : 'This announcement couldn’t be loaded'}
        description={missing ? `This announcement doesn’t exist in the ${namespace} namespace.` : undefined}
        actions={<>
          {missing ? null : <Button loading={item.isFetching} onClick={() => void item.refetch()}>Try again</Button>}
          <AppLink className={buttonClassName({ variant: 'outline' })} href={listHref}>Back to announcements</AppLink>
        </>}
      />
    </AdminDetail>
  )
}

/**
 * Writes a new announcement, or edits one saved by `now`, with the banner members will see below it. The inspector
 * saves it, shows its window and changes it, sets its style and link, and deletes it.
 */
export function AnnouncementEditor({ namespace, saved, stale = null }: {
  namespace: string
  saved?: { announcement: AdminAnnouncement; now: number }
  stale?: string | null
}) {
  const hydrated = useHydrated()
  const read = saved?.announcement
  // A write the API acknowledged is the saved copy until a newer read arrives, even when the read after it failed.
  const [written, setWritten] = useState<{ after?: AdminAnnouncement; announcement: AdminAnnouncement }>()
  const announcement = written && written.after === read ? written.announcement : read
  const navigate = useNavigate()
  const listHref = useListHref(namespace)
  const saveAnnouncement = useSaveAnnouncement()
  const toast = useToast()
  const readClock = useLoaderClock(saved?.now ?? 0)
  const formId = useId()
  const titleHintId = useId()
  const contentLabelId = useId()
  const previewId = useId()
  const [failure, setFailure] = useState<string | null>(null)
  // A new announcement has no window to show, so its time fields are open from the start.
  const [editingWindow, setEditingWindow] = useState(!announcement)
  const [defaultValues] = useState(() => announcementFields(announcement))
  const form = usePaperForm({
    defaultValues,
    onSubmit: async ({ value, formApi }) => {
      setFailure(null)
      const id = announcement?.id ?? crypto.randomUUID()
      const fields = {
        title: value.title.trim(),
        content: value.content,
        style: value.style,
        href: value.href.trim() || null,
        // A closed window keeps the saved one, which a refresh may have changed since the form opened.
        ...announcement && !editingWindow
          ? { startsAt: announcement.startsAt, endsAt: announcement.endsAt }
          : { startsAt: fromFieldTime(value.startsAt)!, endsAt: fromFieldTime(value.endsAt)! },
      }
      const result = await saveAnnouncement({ namespace, mode: announcement ? 'update' : 'create', id, ...fields })
      if (!result.ok) {
        return setFailure(
          result.reason === 'rejected' ? 'The API rejected this announcement. Check the link and the dates.'
            : result.reason === 'forbidden' ? adminRefused
            : result.reason === 'unavailable' ? 'Couldn’t reach the API. Your changes are still here.'
            : result.reason === 'not-found' ? 'This announcement no longer exists. Nothing was saved.'
            : 'The API refused this announcement. Nothing was saved.',
        )
      }
      toast.add({ title: announcement ? 'Saved.' : 'Created.', variant: 'success' })
      if (!announcement) return navigate({ href: announcementHref.item(namespace, id), ignoreBlocker: true })
      // Match the saved copy for the next refresh, unless the field changed during the save.
      for (const name of ['title', 'href'] as const) {
        const savedValue = fields[name] ?? ''
        if (value[name] !== savedValue && formApi.getFieldValue(name) === value[name]) {
          formApi.setFieldValue(name, savedValue, { dontUpdateMeta: true, dontRunListeners: true })
        }
      }
      setWritten({ after: read, announcement: { ...announcement, ...fields } })
      setEditingWindow(false)
    },
    // The window's fields show only while it is being edited, and CodeMirror's content isn't an input Paper can focus.
    onSubmitInvalid: ({ formApi }) => {
      const invalid = (name: 'title' | 'content' | 'startsAt' | 'endsAt') => Boolean(formApi.getFieldMeta(name)?.errors.length)
      if (invalid('startsAt') || invalid('endsAt')) flushSync(() => setEditingWindow(true))
      if (!invalid('title') && invalid('content')) document.getElementById(formId)?.querySelector<HTMLElement>('.cm-content')?.focus()
    },
  })
  // The fields still showing the previous saved announcement follow it to the new one.
  const shown = useRef(announcement)
  // oxlint-disable-next-line paper/no-effect -- The form's store is outside React.
  useEffect(() => {
    if (announcement === shown.current) return
    const before = announcementFields(shown.current)
    const next = announcementFields(announcement)
    shown.current = announcement
    for (const name of Object.keys(next) as (keyof typeof next)[]) {
      if (form.state.values[name] === before[name]) form.setFieldValue(name, next[name], { dontUpdateMeta: true, dontRunListeners: true })
    }
  })
  const pending = useStore(form.store, state => state.isSubmitting)
  const preview = useStore(form.store, state => state.values)
  const unsaved = () => {
    const values = form.state.values
    const baseline = announcementFields(announcement)
    return (Object.keys(baseline) as (keyof typeof baseline)[])
      .filter(name => editingWindow || (name !== 'startsAt' && name !== 'endsAt'))
      .some(name => (name === 'title' || name === 'href' ? values[name].trim() : values[name]) !== baseline[name])
  }
  // Opening and cancelling the window both start from the saved one, which may have changed since the form opened.
  const showWindow = (editing: boolean) => {
    for (const name of ['startsAt', 'endsAt'] as const) {
      form.setFieldValue(name, announcementFields(announcement)[name])
      form.setFieldMeta(name, meta => ({ ...meta, errorMap: {} }))
    }
    setEditingWindow(editing)
  }
  const state = announcement ? announcementWindow(announcement, readClock()) : null
  const past = (iso: string) => Date.parse(iso) <= readClock()

  return (
    <form.AppForm>
      <form.Form id={formId} aria-label={announcement ? 'Edit announcement' : 'New announcement'} aria-busy={pending}>
        <AdminDetail
          label="Announcement views"
          flush
          inspector={{
            label: 'Publishing',
            foot: announcement
              ? <DeleteAnnouncement namespace={namespace} announcement={announcement} writing={pending} />
              : null,
            rows: <>
              <div className="grid min-w-0 gap-3 pb-4">
                <Button type="submit" fullWidth disabled={pending}>
                  {pending ? 'Saving…' : announcement ? 'Save changes' : 'Create announcement'}
                </Button>
                {failure ?? stale ? <Flash variant="danger" role="alert">{failure ?? stale}</Flash> : null}
              </div>

              <InspectorRow
                label="Status"
                actions={announcement && !editingWindow ? (
                  <InspectorAction aria-label="Edit window" disabled={pending} onClick={() => showWindow(true)}>Edit</InspectorAction>
                ) : null}
              >
                {state ? (
                  <p className="m-0 flex items-center gap-2 font-semibold">
                    <AnnouncementWindowDot state={state} />{announcementWindowLabels[state]}
                  </p>
                ) : <p className="m-0 font-semibold text-muted">Not saved yet</p>}
                {announcement && !editingWindow ? <>
                  <p className="m-0 text-sm text-muted">
                    {past(announcement.startsAt) ? 'Started' : 'Starts'} {formatInstant(announcement.startsAt)}
                  </p>
                  <p className="m-0 text-sm text-muted">{past(announcement.endsAt) ? 'Ended' : 'Ends'} {formatInstant(announcement.endsAt)}</p>
                </> : null}
                {editingWindow ? (
                  <div className="grid gap-3 pt-2">
                    <form.AppField
                      name="startsAt"
                      validators={{ onSubmit: ({ value }) => !value ? 'Enter when it starts.' : fromFieldTime(value) ? undefined : 'Enter a valid date and time.' }}
                    >
                      {field => <field.Input label="Starts at (UTC)" type="datetime-local" required disabled={pending} />}
                    </form.AppField>
                    <form.AppField
                      name="endsAt"
                      validators={{
                        onSubmit: ({ value, fieldApi }) => {
                          if (!value) return 'Enter when it ends.'
                          if (!fromFieldTime(value)) return 'Enter a valid date and time.'
                          const startsAt = fieldApi.form.getFieldValue('startsAt')
                          return startsAt && value <= startsAt ? 'It must end after it starts.' : undefined
                        },
                      }}
                    >
                      {field => <field.Input label="Ends at (UTC)" type="datetime-local" required disabled={pending} />}
                    </form.AppField>
                    {announcement ? (
                      <div className="flex justify-end">
                        <Button variant="ghost" disabled={pending} onClick={() => showWindow(false)}>Cancel</Button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </InspectorRow>

              <InspectorRow label="Banner">
                <div className="grid gap-4 pt-1">
                  <form.AppField name="style">
                    {field => (
                      <field.Select
                        label="Style"
                        options={announcementStyles.map(style => ({ value: style, label: styleLabels[style] }))}
                        disabled={pending}
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="href">
                    {field => (
                      <field.Input
                        label="Link (optional)"
                        type="url"
                        hint="Adds a Learn more link. Use an https:// URL or a /path."
                        disabled={pending}
                      />
                    )}
                  </form.AppField>
                </div>
              </InspectorRow>
            </>,
          }}
        >
          <h1 className="sr-only">{announcement ? 'Edit announcement' : 'New announcement'}</h1>
          <AppLink
            href={listHref}
            className="inline-flex items-center gap-1 px-gutter pt-4 text-sm text-link underline underline-offset-link hover:text-link-hover lg:hidden"
          >
            <ChevronLeftIcon className={iconClassName('compact')} aria-hidden="true" />Announcements
          </AppLink>
          <div className="flex min-w-0 flex-1 flex-col gap-4 bg-raised px-gutter py-6">
            <form.AppField name="title" validators={{ onSubmit: ({ value }) => value.trim() ? undefined : 'Enter a title.' }}>
              {field => (
                <div className="grid gap-1">
                  <input
                    aria-label="Title"
                    aria-describedby={titleHintId}
                    aria-invalid={field.state.meta.errors.length > 0 && form.state.submissionAttempts > 0}
                    placeholder="Untitled"
                    required
                    readOnly={pending}
                    value={field.state.value}
                    onChange={event => field.handleChange(event.target.value)}
                    onBlur={field.handleBlur}
                    className={cn(
                      'w-full border-0 border-b border-dashed border-transparent bg-transparent p-0 pb-1 font-display text-section font-bold',
                      'leading-section text-ink outline-none placeholder:text-muted hover:border-rule focus:border-solid focus:border-link',
                    )}
                  />
                  <p id={titleHintId} className="m-0 text-metadata text-muted">Only admins see the title.</p>
                  {field.state.meta.errors.length && form.state.submissionAttempts > 0
                    ? <p role="alert" className="m-0 text-danger">{String(field.state.meta.errors[0])}</p>
                    : null}
                </div>
              )}
            </form.AppField>
            <form.AppField name="content" validators={{ onSubmit: ({ value }) => value.trim() ? undefined : 'Enter the content.' }}>
              {field => (
                <div className="grid flex-1 content-start gap-2">
                  <h2 id={contentLabelId} className="m-0 font-body text-label leading-label text-muted uppercase">Content (Markdown)</h2>
                  {hydrated ? (
                    <Suspense fallback={editorPlaceholder}>
                      <CodeEditor
                        value={field.state.value}
                        onChange={field.handleChange}
                        format="markdown"
                        readOnly={pending}
                        label="Content (Markdown)"
                        placeholder="Write the announcement here…"
                        size="short"
                        flat
                      />
                    </Suspense>
                  ) : editorPlaceholder}
                  {field.state.meta.errors.length && form.state.submissionAttempts > 0
                    ? <p role="alert" className="m-0 text-danger">{String(field.state.meta.errors[0])}</p>
                    : null}
                </div>
              )}
            </form.AppField>
          </div>
          <section aria-labelledby={previewId} className="grid min-w-0 content-start gap-4 border-t border-rule-subtle bg-paper px-gutter py-6">
            <div>
              <h2 id={previewId} className="m-0 font-body text-label leading-label text-muted uppercase">Preview</h2>
            </div>
            {preview.content.trim() ? (
              <Flash variant={tones[preview.style]}>
                <AdminContentBody body={preview.content} format="markdown" />
                {learnMoreHref(preview.href.trim()) ? <span className="text-link underline">Learn more</span> : null}
              </Flash>
            ) : <p className="m-0 text-muted">Start typing to see a preview.</p>}
          </section>
        </AdminDetail>
      </form.Form>
      <UnsavedChangesPrompt label="Announcement" unsaved={unsaved} />
    </form.AppForm>
  )
}

/** The inspector foot's delete action: confirms in a dialog that names the announcement, deletes it, then opens the list. */
function DeleteAnnouncement({ namespace, announcement, writing }: {
  namespace: string
  announcement: AdminAnnouncement
  writing: boolean
}) {
  const navigate = useNavigate()
  const toast = useToast()
  const deleteAnnouncement = useDeleteAnnouncement()

  return (
    <Modal
      trigger={(
        <Button
          variant="destructive-ghost"
          className={inspectorFootAction}
          leadingIcon={<TrashIcon className={iconClassName('compact')} />}
          disabled={writing}
        >
          Delete announcement…
        </Button>
      )}
      title={`Delete “${announcement.title}”?`}
      footer={{
        kind: 'confirm',
        label: 'Delete announcement',
        pendingLabel: 'Deleting…',
        variant: 'destructive',
        onConfirm: async () => {
          const result = await deleteAnnouncement(namespace, announcement.id)
          if (!result.ok) return result.reason === 'forbidden' ? adminRefused : 'The announcement couldn’t be deleted. Try again.'
          toast.add({ title: 'Deleted.', variant: 'success' })
          // The first page always exists, while this one may have been the last item on its page.
          await navigate({ href: announcementHref.list(namespace), ignoreBlocker: true })
          return null
        },
      }}
    >
      <p className="m-0">Members stop seeing it at once. This can’t be undone.</p>
    </Modal>
  )
}
