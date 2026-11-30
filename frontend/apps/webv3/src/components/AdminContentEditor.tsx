import { useStore } from '@tanstack/react-form'
import { useNavigate } from '@tanstack/react-router'
import { Button, Flash, Modal, PageHeader, Surface, usePaperForm } from 'paper-ui'
import { ArrowPathIcon, iconClassName } from 'paper-ui/icons'
import { lazy, Suspense, useEffect, useId, useState } from 'react'
import {
  contentHref,
  contentKinds,
  contentStatus,
  defaultNamespace,
  formatInstant,
  fromFieldTime,
  toFieldTime,
  useLoaderClock,
  useDeleteContent,
  useSaveContent,
  type ContentItem,
  type ContentKind,
  type ContentWriteResult,
} from '../lib/admin-content'
import { AdminContentBody } from './AdminContentBody'
import { ContentStatusTag } from './AdminContentList'
import { AdminPublishPanel } from './AdminPublishPanel'
import { renderLink } from './router-link'

// CodeMirror and Prettier load only with the editor, so other admin and member pages never fetch them.
const CodeEditor = lazy(() => import('./CodeEditor'))

const slugify = (title: string) => title.toLowerCase()
  .replace(/[^a-z0-9\s-]/g, '')
  .replace(/\s+/g, '-')
  .replace(/-+/g, '-')
  .replace(/^-|-$/g, '')

/** Formats a body with Prettier's HTML or Markdown printer at 80 columns. */
async function formatBody(body: string, format: 'html' | 'markdown') {
  const { format: print } = await import('prettier/standalone')
  if (format === 'html') {
    const html = await import('prettier/plugins/html')
    return print(body.replace(/\\"/g, '"'), { parser: 'html', plugins: [html], tabWidth: 2, printWidth: 80 })
  }
  const markdown = await import('prettier/plugins/markdown')
  return print(body, { parser: 'markdown', plugins: [markdown], tabWidth: 2, proseWrap: 'always', printWidth: 80 })
}


function saveFailure(reason: Extract<ContentWriteResult<unknown>, { ok: false }>['reason'], label: string) {
  switch (reason) {
    case 'conflict': return `Another ${label.toLowerCase()} in this namespace already uses this slug.`
    case 'rejected': return 'The API rejected these fields. Check the slug, title and content.'
    case 'not-found': return `This ${label.toLowerCase()} no longer exists.`
    case 'unavailable': return `The ${label.toLowerCase()} couldn’t be saved. Your changes are still here; try again.`
  }
}

/** Writes a new document, or edits a saved one, beside a live preview of what the public site will show. */
export function AdminContentEditor({ kind, namespace, item, now }: { kind: ContentKind; namespace: string; item?: ContentItem; now: number }) {
  const { label, plural, body: format } = contentKinds[kind]
  const navigate = useNavigate()
  const saveContent = useSaveContent()
  const bodyLabelId = useId()
  const formId = useId()
  const readClock = useLoaderClock(now)
  const [clock, setClock] = useState(now)
  const [failure, setFailure] = useState<string | null>(null)
  const [formatting, setFormatting] = useState(false)
  // An unchanged field keeps the saved instant, seconds included, rather than the minute the field shows.
  const resolvePublishedAt = (value: string) =>
    item?.publishedAt && value === toFieldTime(item.publishedAt) ? item.publishedAt : fromFieldTime(value)
  // A half-typed time reads as empty; only a cleared field may save a draft.
  const timeIsIncomplete = () =>
    document.getElementById(formId)?.querySelector<HTMLInputElement>('input[type="datetime-local"]')?.validity.badInput ?? false
  const form = usePaperForm({
    defaultValues: { title: item?.title ?? '', slug: item?.slug ?? '', body: item?.body ?? '', publishedAt: toFieldTime(item?.publishedAt ?? null) },
    onSubmit: async ({ value }) => {
      setFailure(null)
      const id = item?.id ?? crypto.randomUUID()
      const result = await saveContent({
        kind,
        namespace,
        mode: item ? 'update' : 'create',
        id,
        slug: value.slug.trim().toLowerCase(),
        title: value.title.trim(),
        body: value.body,
        publishedAt: resolvePublishedAt(value.publishedAt) ?? null,
      })
      if (result.ok) await navigate({ href: contentHref.item(kind, namespace, id) })
      else setFailure(saveFailure(result.reason, label))
    },
  })
  const pending = useStore(form.store, state => state.isSubmitting)
  const title = useStore(form.store, state => state.values.title)
  const body = useStore(form.store, state => state.values.body)
  const publishedAt = useStore(form.store, state => resolvePublishedAt(state.values.publishedAt))
  const backHref = item ? contentHref.item(kind, namespace, item.id) : contentHref.list(kind, namespace)
  // The button names what saving does to the public site. It starts from the loader's clock and reads the browser's
  // whenever the publication time changes.
  const outcome = publishedAt === undefined ? null : contentStatus(publishedAt, clock)
  const nextChange = [publishedAt, item?.publishedAt ?? null]
    .map(instant => instant ? Date.parse(instant) : NaN)
    .filter(time => time > clock)
    .sort((a, b) => a - b)[0]

  // oxlint-disable-next-line paper/no-effect -- Move the label's clock on when a publication time arrives while editing.
  useEffect(() => {
    if (nextChange === undefined) return
    // Elapsed time moves the clock, so neither a skewed browser clock nor a late timer changes when the label flips.
    const delay = Math.min(nextChange - clock, 2 ** 31 - 1)
    // oxlint-disable-next-line paper/no-effect -- One timer for the next publication time, cleared on change.
    const timer = setTimeout(() => setClock(Math.max(clock + delay, readClock())), delay)
    return () => clearTimeout(timer)
  }, [nextChange, clock, readClock])
  const live = item?.publishedAt ? contentStatus(item.publishedAt, clock) === 'published' : false
  const submitLabel = outcome === null ? 'Save'
    : outcome === 'draft' ? (live ? 'Unpublish and save draft' : 'Save draft')
    : outcome === 'scheduled' ? (live ? 'Unpublish and schedule' : 'Schedule')
    : live ? `Update published ${label.toLowerCase()}` : `Publish ${label.toLowerCase()}`

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader
        title={item ? `Edit ${label.toLowerCase()}` : `New ${label.toLowerCase()}`}
        className="mb-0"
        backLink={item ? { href: backHref, label: item.title } : { href: backHref, label: plural }}
        renderLink={renderLink}
        lead={namespace === defaultNamespace ? undefined : <>Namespace <code>{namespace}</code></>}
      />
      {failure ? <Flash variant="danger" role="alert">{failure}</Flash> : null}
      <form.AppForm>
        <form.Form id={formId} className="grid grid-cols-halves items-start gap-6 max-lg:grid-cols-single" aria-busy={pending}>
          <Surface className="grid min-w-0 gap-5 p-record-inset">
            <form.AppField
              name="title"
              validators={{ onSubmit: ({ value }) => value.trim() ? undefined : 'Enter a title.' }}
              listeners={{ onChange: ({ value }) => { if (!item) form.setFieldValue('slug', slugify(value)) } }}
            >
              {field => <field.Input label="Title" required disabled={pending} />}
            </form.AppField>
            <form.AppField name="slug" validators={{ onSubmit: ({ value }) => value.trim() ? undefined : 'Enter a slug.' }}>
              {field => (
                <field.Input
                  label="Slug"
                  required
                  autoCapitalize="off"
                  spellCheck={false}
                  disabled={pending}
                  action={{
                    label: 'Make slug from title',
                    icon: <ArrowPathIcon className={iconClassName()} />,
                    disabled: !title.trim(),
                    onClick: () => form.setFieldValue('slug', slugify(title)),
                  }}
                />
              )}
            </form.AppField>
            <form.AppField name="body" validators={{ onSubmit: ({ value }) => value.trim() ? undefined : 'Enter the content.' }}>
              {field => (
                <div className="grid gap-2">
                  <div className="flex items-center justify-between gap-inline">
                    <span id={bodyLabelId} className="font-semibold">Content ({format === 'html' ? 'HTML' : 'Markdown'})</span>
                    <Button
                      variant="ghost"
                      disabled={pending || formatting || !field.state.value.trim()}
                      onClick={async () => {
                        setFormatting(true)
                        setFailure(null)
                        const unformatted = field.state.value
                        try {
                          const formatted = await formatBody(unformatted, format)
                          // Typing while Prettier loaded wins over the format.
                          if (field.state.value === unformatted) field.handleChange(formatted)
                        } catch (error) {
                          setFailure(`Format failed: ${error instanceof Error ? error.message : 'the content could not be parsed'}`)
                        }
                        setFormatting(false)
                      }}
                    >
                      {formatting ? 'Formatting…' : 'Format'}
                    </Button>
                  </div>
                  <Suspense fallback={<div className="h-code border border-field-edge bg-field" />}>
                    <CodeEditor
                      value={field.state.value}
                      onChange={field.handleChange}
                      format={format}
                      label={`Content (${format === 'html' ? 'HTML' : 'Markdown'})`}
                      placeholder={`Write the ${label.toLowerCase()} here…`}
                    />
                  </Suspense>
                  {field.state.meta.errors.length && form.state.submissionAttempts > 0
                    ? <p role="alert" className="m-0 text-danger">{String(field.state.meta.errors[0])}</p>
                    : null}
                </div>
              )}
            </form.AppField>
          </Surface>
          <div className="grid min-w-0 gap-6 lg:sticky lg:top-admin-header">
            <AdminPublishPanel
              status={item ? <ContentStatusTag publishedAt={item.publishedAt} now={clock} /> : undefined}
              saved={item ? formatInstant(item.updatedAt) : undefined}
              action={<Button type="submit" fullWidth disabled={pending || formatting}>{pending ? 'Saving…' : submitLabel}</Button>}
              remove={item ? <DeleteContent kind={kind} namespace={namespace} item={item} /> : undefined}
            >
              <form.AppField
                name="publishedAt"
                listeners={{ onChange: () => setClock(readClock()) }}
                validators={{
                  onSubmit: ({ value }) => timeIsIncomplete() || resolvePublishedAt(value) === undefined ? 'Enter a valid date and time.' : undefined,
                }}
              >
                {field => <field.Input label="Publish at (UTC)" type="datetime-local" hint="Leave empty to save a draft." disabled={pending} />}
              </form.AppField>
            </AdminPublishPanel>
            <Surface as="section" className="min-w-0 p-record-inset" aria-labelledby="content-preview">
              <h2 id="content-preview" className="mb-4 mt-0 font-body text-label leading-label text-muted uppercase">Preview</h2>
              {title.trim() || body.trim() ? (
                <div className="grid gap-4">
                  {title.trim() ? <p className="m-0 font-display text-section font-bold">{title}</p> : null}
                  <AdminContentBody body={body} format={format} />
                </div>
              ) : <p className="text-muted">Start typing to see a preview.</p>}
            </Surface>
          </div>
        </form.Form>
      </form.AppForm>
    </div>
  )
}

function DeleteContent({ kind, namespace, item }: { kind: ContentKind; namespace: string; item: ContentItem }) {
  const { label } = contentKinds[kind]
  const navigate = useNavigate()
  const deleteContent = useDeleteContent()
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  return (
    <Modal
      trigger={<Button variant="destructive-ghost">Delete {label.toLowerCase()}</Button>}
      title={`Delete ${label.toLowerCase()}`}
      open={open}
      onOpenChange={next => { if (!pending) { setOpen(next); setFailure(null) } }}
      footer={(
        <>
          <Button variant="ghost" disabled={pending} onClick={() => setOpen(false)}>Cancel</Button>
          <Button
            variant="destructive"
            disabled={pending}
            onClick={async () => {
              setPending(true)
              const result = await deleteContent(kind, namespace, item.id)
              setPending(false)
              if (result.ok) await navigate({ href: contentHref.list(kind, namespace) })
              else setFailure(`The ${label.toLowerCase()} couldn’t be deleted. Try again.`)
            }}
          >
            {pending ? 'Deleting…' : 'Delete'}
          </Button>
        </>
      )}
    >
      <p>Delete “{item.title}”? This can’t be undone.</p>
      {failure ? <p role="alert">{failure}</p> : null}
    </Modal>
  )
}
