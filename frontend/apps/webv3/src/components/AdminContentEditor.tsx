import { useNavigate, useSearch } from '@tanstack/react-router'
import { buttonClassName, cn, Tabs, usePaperForm, useStore, useToast } from 'paper-ui'
import { ArrowPathIcon, Bars3BottomLeftIcon, ChevronLeftIcon, iconClassName } from 'paper-ui/icons'
import { lazy, Suspense, useEffect, useId, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import {
  contentHref,
  contentKinds,
  formatBody,
  slugify,
  useLoaderClock,
  useSaveContent,
  type ContentItem,
  type ContentKind,
  type ContentVersionDetail,
  type ContentWriteResult,
} from '../lib/admin-content'
import { stringifySearch } from '../lib/search'
import { adminRefused } from './admin-refused'
import { AdminContentBody } from './AdminContentBody'
import { AdminContentDelete } from './AdminContentDelete'
import { contentFields, UnsavedChangesPrompt, useSavedContent, writePending } from './AdminContentDraft'
import { AdminContentPublishing, type PublicationChange, type SaveIntent } from './AdminContentPublishing'
import { AdminContentVersions } from './AdminContentVersions'
import { AdminDetail } from './AdminListDetail'
import { AppLink } from './router-link'
import { loadCodeEditor } from './code-editor'

// CodeMirror loads only with the editor, so other admin and member pages never fetch it.
const CodeEditor = lazy(loadCodeEditor)

/** From this width the editor shows the preview beside what is written instead of on its own tab. */
const splitWidth = 900

type Refusal = Extract<ContentWriteResult<unknown>, { ok: false }>['reason']

function saveFailure(reason: Refusal, label: string, slug: string) {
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

const changeFailure = (publishedAt: PublicationChange) =>
  publishedAt === null ? 'It couldn’t be made a draft. Try again.'
    : publishedAt === 'now' ? 'It couldn’t be published. Try again.'
    : 'It couldn’t be scheduled. Try again.'

/** Whether the element is at least `width` wide, measured before paint and again whenever it resizes. */
function useWiderThan(element: RefObject<HTMLElement | null>, width: number) {
  const [wider, setWider] = useState(false)
  // oxlint-disable-next-line paper/no-effect -- The editor's own width, not the viewport's, decides its layout.
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWider(entry.contentRect.width >= width)
    })
    observer.observe(element.current!)
    return () => observer.disconnect()
  }, [element, width])
  return wider
}

/** A saved document with the loader's clock and why it may be out of date, or nothing for a new document. */
type EditedDocument = { item: ContentItem; now: number; stale: string | null } | { item?: never; now?: never; stale?: never }

/**
 * Writes a new document, or edits a saved one, on one flat surface: the title and body, with the preview beside them
 * once the editor is `splitWidth` wide and on its own tab below that, and a saved document's versions on another tab.
 * The publishing section saves the form, changes when the saved document is public, and deletes it.
 */
export function AdminContentEditor({ kind, namespace, item, now, stale }: { kind: ContentKind; namespace: string } & EditedDocument) {
  const { label, plural, body: format } = contentKinds[kind]
  const formatName = format === 'html' ? 'HTML' : 'Markdown'
  const navigate = useNavigate()
  const listPage = useSearch({ strict: false, select: search => search.page })
  const saveContent = useSaveContent()
  const formId = useId()
  const previewId = useId()
  const surface = useRef<HTMLDivElement>(null)
  const split = useWiderThan(surface, splitWidth)
  const [tab, setTab] = useState<'write' | 'preview' | 'versions'>('write')
  // A wide editor shows the preview with what is written, so its tab is Write's.
  const shown = split && tab === 'preview' ? 'write' : tab
  // A new document has no publication time, so its clock is never read.
  const readClock = useLoaderClock(now ?? 0)
  const [clock, setClock] = useState(now ?? 0)
  const [failure, setFailure] = useState<string | { slug: string; message: string } | null>(null)
  const toast = useToast()
  // Undo restores only the publication on the current document.
  const shownToast = useRef<{ id: string; undo: boolean }>()
  // Closes when a save or a status change starts: the new status shows before that write settles.
  const closeToast = () => {
    if (shownToast.current) toast.close(shownToast.current.id)
    shownToast.current = undefined
  }
  const mounted = useRef(true)
  const notify = (title: string, change?: PublicationChange) => {
    closeToast()
    // A write that finishes after the editor closed confirms without an Undo.
    const undo = change !== undefined && mounted.current
    const id = toast.add({
      title,
      variant: 'success',
      actionProps: undo ? {
        children: 'Undo',
        // A toast can still be pressed while it closes.
        onClick: () => { if (shownToast.current?.id === id) void changeLatest.current(change) },
      } : undefined,
    })
    shownToast.current = { id, undo }
  }
  // oxlint-disable-next-line paper/no-effect -- An Undo belongs to this editor's document, so it closes with the editor.
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (shownToast.current?.undo) toast.close(shownToast.current.id)
      shownToast.current = undefined
    }
  }, [toast])
  const [formatting, setFormatting] = useState(false)
  const [intent, setIntent] = useState<SaveIntent>('save')
  const [editingSlug, setEditingSlug] = useState(false)
  // A half-typed time reads as empty, so the field's own validity tells that it holds an unsaved change.
  const timeIsIncomplete = () =>
    document.getElementById(formId)?.querySelector<HTMLInputElement>('input[type="datetime-local"]')?.validity.badInput ?? false
  // New defaults would reset an untouched form.
  const [defaultValues] = useState(() => contentFields(item))
  const form = usePaperForm({
    defaultValues,
    // Set by each submit button before it submits, so Enter in a field saves without publishing.
    onSubmitMeta: { intent },
    onSubmit: ({ value, meta }) => exclusive(async () => {
      setFailure(null)
      closeToast()
      const id = saved?.id ?? crypto.randomUUID()
      const slug = value.slug.trim().toLowerCase()
      const result = await saveContent({
        kind,
        namespace,
        mode: saved ? 'update' : 'create',
        id,
        slug,
        title: value.title.trim(),
        body: value.body,
        publishedAt: meta.intent === 'publish' ? 'now' : saved?.publishedAt ?? null,
      })
      if (!result.ok) return setFailure(saveFailure(result.reason, label, slug))
      const published = meta.intent === 'publish'
      if (!saved) {
        notify(published ? 'Published.' : 'Saved.')
        return navigate({ href: contentHref.item(kind, namespace, id), ignoreBlocker: true })
      }
      adopt(result.data, 'replace')
      setEditingSlug(false)
      notify(published ? 'Published.' : 'Saved.', published ? saved.publishedAt : undefined)
      if (published) movedPublication(result.data)
    }),
    // Show the fields with errors even when saving from Preview.
    onSubmitInvalid: ({ formApi }) => {
      const title = formApi.getFieldMeta('title')?.errors.length
      const body = formApi.getFieldMeta('body')?.errors.length
      flushSync(() => {
        if (formApi.getFieldMeta('slug')?.errors.length) setEditingSlug(true)
        if (title || body) setTab('write')
      })
      // Paper's form focuses an invalid input after this; CodeMirror's content isn't one.
      if (!title && body) document.getElementById(formId)?.querySelector<HTMLElement>('.cm-content')?.focus()
    },
  })
  const { saved, edited, adopt, write, exclusive, writing } = useSavedContent(kind, namespace, item, form)
  const unsaved = () => edited(form.state.values).length > 0 || timeIsIncomplete()
  const pending = useStore(form.store, state => state.isSubmitting)
  const title = useStore(form.store, state => state.values.title)
  const body = useStore(form.store, state => state.values.body)
  const currentSlug = useStore(form.store, state => state.values.slug.trim().toLowerCase())
  const message = typeof failure === 'string' ? failure : failure?.slug === currentSlug ? failure.message : null
  // Publication starts from the loader's clock and moves on with it, so a scheduled document turns published on time.
  const nextChange = saved?.publishedAt ? Date.parse(saved.publishedAt) : NaN

  // oxlint-disable-next-line paper/no-effect -- Move the clock on when the saved publication time arrives while editing.
  useEffect(() => {
    if (!(nextChange > clock)) return
    // Elapsed time moves the clock, so neither a skewed browser clock nor a late timer changes when the status flips.
    const delay = Math.min(nextChange - clock, 2 ** 31 - 1)
    // oxlint-disable-next-line paper/no-effect -- One timer for the next publication time, cleared on change.
    const timer = setTimeout(() => setClock(Math.max(clock + delay, readClock())), delay)
    return () => clearTimeout(timer)
  }, [nextChange, clock, readClock])

  // Publishing stamps the server's time, which counts as now even if this page's clock lags behind it.
  const movedPublication = (written: ContentItem) =>
    setClock(Math.max(readClock(), written.publishedAt ? Date.parse(written.publishedAt) : 0))
  const changePublication = async (publishedAt: PublicationChange) => {
    if (!saved) return
    setFailure(null)
    const result = await write(saved, { publishedAt }, 'keep', closeToast)
    if (!result) return setFailure(writePending)
    if (!result.ok) return setFailure(result.reason === 'forbidden' ? adminRefused : changeFailure(publishedAt))
    // The status row shows the new status's actions before one of them takes focus.
    flushSync(() => publishedAt === 'now' ? movedPublication(result.data) : setClock(readClock()))
    notify(
      // Undo restores the earlier time, which may already have passed.
      publishedAt ? (publishedAt !== 'now' && Date.parse(publishedAt) > readClock() ? 'Scheduled.' : 'Published.')
        : `${saved.publishedAt && Date.parse(saved.publishedAt) > clock ? 'Unscheduled' : 'Unpublished'}.`,
      saved.publishedAt,
    )
  }
  const changeLatest = useRef(changePublication)
  // oxlint-disable-next-line paper/no-effect -- Undo reads the latest saved document, which each render's writer holds.
  useEffect(() => {
    changeLatest.current = changePublication
  })
  const restore = async (document: ContentItem, version: ContentVersionDetail) => {
    setFailure(null)
    const result = await write(document, { title: version.title, body: version.body }, 'replace')
    if (!result) return writePending
    if (!result.ok) return result.reason === 'forbidden' ? adminRefused : 'The version couldn’t be restored. Try again.'
    setTab('write')
    return null
  }
  const formatContent = async () => {
    const current = form.getFieldValue('body')
    setFormatting(true)
    setFailure(null)
    try {
      const formatted = await formatBody(current, format)
      // Typing while Prettier loaded wins over the format.
      if (form.getFieldValue('body') === current) form.setFieldValue('body', formatted)
    } catch (error) {
      setFailure(`Format failed: ${error instanceof Error ? error.message : 'the content could not be parsed'}`)
    }
    setFormatting(false)
  }

  const preview = (
    <section aria-labelledby={previewId} className={cn('grid min-w-0 content-start gap-4 bg-paper px-gutter py-6', split && 'border-s border-rule-subtle')}>
      <h2 id={previewId} className={cn('m-0 font-body text-label leading-label text-muted uppercase', !split && 'sr-only')}>Preview</h2>
      {title.trim() || body.trim() ? (
        <>
          {title.trim() ? <p className="m-0 font-display text-section font-bold leading-section">{title}</p> : null}
          <AdminContentBody body={body} format={format} />
        </>
      ) : <p className="m-0 text-muted">Start typing to see a preview.</p>}
    </section>
  )

  return (
    <form.AppForm>
      <form.Form id={formId} aria-label={saved ? `Edit ${label.toLowerCase()}` : `New ${label.toLowerCase()}`} aria-busy={writing}>
        <AdminDetail
          label={`${label} views`}
          flush
          inspector={{
            label: 'Publishing',
            foot: saved ? <AdminContentDelete kind={kind} namespace={namespace} item={saved} writing={writing} exclusive={exclusive} /> : null,
            rows: (
              <AdminContentPublishing
                form={form}
                kind={kind}
                namespace={namespace}
                saved={saved}
                now={clock}
                readClock={readClock}
                writing={writing}
                blocked={formatting}
                pending={pending ? intent : null}
                failure={message ?? stale}
                editingSlug={editingSlug}
                setEditingSlug={setEditingSlug}
                intend={next => flushSync(() => setIntent(next))}
                changePublication={changePublication}
              />
            ),
          }}
        >
          <h1 className="sr-only">{saved ? `Edit ${label.toLowerCase()}` : `New ${label.toLowerCase()}`}</h1>
          <AppLink
            href={`${contentHref.list(kind, namespace)}${listPage ? stringifySearch({ page: listPage }) : ''}`}
            className="inline-flex items-center gap-1 px-gutter pt-4 text-sm text-link underline underline-offset-link hover:text-link-hover lg:hidden"
          >
            <ChevronLeftIcon className={iconClassName('compact')} aria-hidden="true" />{plural}
          </AppLink>
          <Tabs.Root
            ref={surface}
            value={shown}
            onValueChange={value => setTab(value as typeof tab)}
            className="flex min-w-0 flex-1 flex-col bg-raised"
          >
            <Tabs.List aria-label={`${label} views`} className="bg-paper shadow-rule-bottom">
              <Tabs.Tab value="write">{split ? 'Write' : 'Edit'}</Tabs.Tab>
              {split ? null : <Tabs.Tab value="preview">Preview</Tabs.Tab>}
              {saved ? <Tabs.Tab value="versions">Versions</Tabs.Tab> : null}
            </Tabs.List>
            <Tabs.Panel value="write" className={cn('flex-1 bg-raised p-0 [&[hidden]]:hidden', split ? 'grid grid-cols-halves' : 'flex flex-col')}>
              <div className="flex min-w-0 flex-col gap-4 px-gutter py-6">
                <div className="flex min-h-target items-center justify-between gap-4">
                  <h2 className={cn('m-0 font-body text-label leading-label text-muted uppercase', !split && 'sr-only')}>{formatName}</h2>
                  <form.Subscribe selector={state => !state.values.body.trim()}>
                    {empty => (
                      <button
                        type="button"
                        aria-label={`Format ${formatName}`}
                        title={`Format ${formatName}`}
                        aria-busy={formatting || undefined}
                        disabled={writing || formatting || empty}
                        onClick={() => void formatContent()}
                        className={buttonClassName({ variant: 'ghost', className: '-me-2 ms-auto w-target min-h-target min-w-target p-0' })}
                      >
                        {formatting
                          ? <ArrowPathIcon className={iconClassName('default', 'animate-spin')} aria-hidden="true" />
                          : <Bars3BottomLeftIcon className={iconClassName()} aria-hidden="true" />}
                      </button>
                    )}
                  </form.Subscribe>
                </div>
                <form.AppField name="title" validators={{ onSubmit: ({ value }) => value.trim() ? undefined : 'Enter a title.' }}>
                  {field => (
                    <div className="grid gap-1">
                      <input
                        aria-label="Title"
                        aria-invalid={field.state.meta.errors.length > 0 && form.state.submissionAttempts > 0}
                        placeholder="Untitled"
                        required
                        readOnly={writing}
                        value={field.state.value}
                        onChange={event => {
                          // A new document's slug follows its title until the slug is edited by hand.
                          const follows = !saved && form.getFieldValue('slug') === slugify(field.state.value)
                          field.handleChange(event.target.value)
                          if (follows) form.setFieldValue('slug', slugify(event.target.value))
                        }}
                        onBlur={field.handleBlur}
                        className={cn(
                          'w-full border-0 border-b border-dashed border-transparent bg-transparent p-0 pb-1 font-display text-section font-bold',
                          'leading-section text-ink outline-none placeholder:text-muted hover:border-rule focus:border-solid focus:border-link',
                        )}
                      />
                      {field.state.meta.errors.length && form.state.submissionAttempts > 0
                        ? <p role="alert" className="m-0 text-danger">{String(field.state.meta.errors[0])}</p>
                        : null}
                    </div>
                  )}
                </form.AppField>
                <form.AppField name="body" validators={{ onSubmit: ({ value }) => value.trim() ? undefined : 'Enter the content.' }}>
                  {field => (
                    <div className="grid flex-1 content-start gap-2">
                      <Suspense fallback={<div className="h-code" />}>
                        <CodeEditor
                          value={field.state.value}
                          onChange={field.handleChange}
                          format={format}
                          readOnly={writing}
                          label={`Content (${formatName})`}
                          placeholder={`Write the ${label.toLowerCase()} here…`}
                          flat
                        />
                      </Suspense>
                      {field.state.meta.errors.length && form.state.submissionAttempts > 0
                        ? <p role="alert" className="m-0 text-danger">{String(field.state.meta.errors[0])}</p>
                        : null}
                    </div>
                  )}
                </form.AppField>
              </div>
              {split ? preview : null}
            </Tabs.Panel>
            {split ? null : <Tabs.Panel value="preview" className="flex-1 bg-paper p-0 [&[hidden]]:hidden">{preview}</Tabs.Panel>}
            {saved ? (
              <Tabs.Panel value="versions" className="flex-1 bg-paper px-gutter py-6 [&[hidden]]:hidden">
                <AdminContentVersions
                  kind={kind}
                  namespace={namespace}
                  id={saved.id}
                  unsaved={unsaved}
                  writing={writing}
                  beside={split}
                  restore={version => restore(saved, version)}
                />
              </Tabs.Panel>
            ) : null}
          </Tabs.Root>
        </AdminDetail>
      </form.Form>
      <UnsavedChangesPrompt label={label} unsaved={unsaved} />
    </form.AppForm>
  )
}
