import { useStore } from '@tanstack/react-form'
import { useNavigate } from '@tanstack/react-router'
import { Button, Modal, Tabs, cn, usePaperForm } from 'paper-ui'
import { ArrowPathIcon, ArrowTopRightOnSquareIcon, ChevronLeftIcon, ClockIcon, iconClassName } from 'paper-ui/icons'
import { lazy, Suspense, useEffect, useId, useRef, useState, type RefObject } from 'react'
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
import { adminRefused } from './admin-refused'
import { AdminContentBody } from './AdminContentBody'
import { ContentStatusTag } from './AdminContentList'
import { AdminContentVersions } from './AdminContentVersions'
import { AdminDetail, InspectorSection } from './AdminListDetail'
import { AdminPublishPanel } from './AdminPublishPanel'
import { AppLink } from './router-link'

// CodeMirror and Prettier load only with the editor, so other admin and member pages never fetch them.
const CodeEditor = lazy(() => import('./CodeEditor'))

/** From this width the editor shows the preview beside what is written instead of on its own tab. */
const splitWidth = 900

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
    case 'forbidden': return adminRefused
    case 'unavailable': return `The ${label.toLowerCase()} couldn’t be saved. Your changes are still here; try again.`
  }
}

/** Whether the element is at least `width` wide, measured before paint and again whenever it resizes. */
function useWiderThan(element: RefObject<HTMLElement | null>, width: number) {
  const [wider, setWider] = useState(false)
  // oxlint-disable-next-line paper/no-effect -- The editor's own width, not the viewport's, decides its layout.
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWider(entry.contentRect.width >= width))
    observer.observe(element.current!)
    return () => observer.disconnect()
  }, [element, width])
  return wider
}

/**
 * Writes a new document, or edits a saved one, on one flat surface: the title and body, with the preview beside them
 * once the editor is `splitWidth` wide and on its own tab below that, and a saved document's versions on another tab.
 * The inspector publishes it, and deletes a saved one.
 */
export function AdminContentEditor({ kind, namespace, item, now }: { kind: ContentKind; namespace: string; item?: ContentItem; now: number }) {
  const { label, plural, body: format } = contentKinds[kind]
  const formatName = format === 'html' ? 'HTML' : 'Markdown'
  const navigate = useNavigate()
  const saveContent = useSaveContent()
  const formId = useId()
  const previewId = useId()
  const surface = useRef<HTMLDivElement>(null)
  const split = useWiderThan(surface, splitWidth)
  const [tab, setTab] = useState<'write' | 'preview' | 'versions'>('write')
  // A wide editor shows the preview with what is written, so its tab is Write's.
  const shown = split && tab === 'preview' ? 'write' : tab
  const readClock = useLoaderClock(now)
  const [clock, setClock] = useState(now)
  const [failure, setFailure] = useState<string | null>(null)
  const [confirmation, setConfirmation] = useState<string | null>(null)
  const [formatting, setFormatting] = useState(false)
  // An unchanged field keeps the saved instant, seconds included, rather than the minute the field shows.
  const resolvePublishedAt = (value: string) =>
    item?.publishedAt && value === toFieldTime(item.publishedAt) ? item.publishedAt : fromFieldTime(value)
  // A half-typed time reads as empty; only a cleared field may save a draft.
  const timeIsIncomplete = () =>
    document.getElementById(formId)?.querySelector<HTMLInputElement>('input[type="datetime-local"]')?.validity.badInput ?? false
  // The editor stays open after saving, so later reads of the document don't reset what it shows.
  const [defaultValues] = useState(() => ({
    title: item?.title ?? '',
    slug: item?.slug ?? '',
    body: item?.body ?? '',
    publishedAt: toFieldTime(item?.publishedAt ?? null),
  }))
  const form = usePaperForm({
    defaultValues,
    onSubmit: async ({ value }) => {
      setFailure(null)
      setConfirmation(null)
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
      if (!result.ok) setFailure(saveFailure(result.reason, label))
      else if (item) setConfirmation('Saved.')
      else await navigate({ href: contentHref.item(kind, namespace, id) })
    },
  })
  const pending = useStore(form.store, state => state.isSubmitting)
  const title = useStore(form.store, state => state.values.title)
  const body = useStore(form.store, state => state.values.body)
  const publishedAt = useStore(form.store, state => resolvePublishedAt(state.values.publishedAt))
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
  // The public site shows the default namespace's documents.
  const publicHref = item && live && namespace === defaultNamespace
    ? (kind === 'pages' ? `/pages/${item.slug}` : `/blog/posts/${item.slug}`)
    : null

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
      <form.Form id={formId} aria-label={item ? `Edit ${label.toLowerCase()}` : `New ${label.toLowerCase()}`} aria-busy={pending}>
        <AdminDetail
          label={`${label} views`}
          flush
          inspector={<>
            <AdminPublishPanel
              placement="inspector"
              status={item ? <ContentStatusTag publishedAt={item.publishedAt} now={clock} /> : undefined}
              saved={item ? formatInstant(item.updatedAt) : undefined}
              failure={failure}
              confirmation={confirmation}
              action={<Button type="submit" fullWidth disabled={pending || formatting}>{pending ? 'Saving…' : submitLabel}</Button>}
              secondary={publicHref ? (
                <a href={publicHref} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-link hover:text-link-hover">
                  View on site<ArrowTopRightOnSquareIcon className={iconClassName('compact')} aria-hidden="true" />
                </a>
              ) : undefined}
            >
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
              <form.AppField
                name="publishedAt"
                listeners={{ onChange: () => setClock(readClock()) }}
                validators={{
                  onSubmit: ({ value }) => timeIsIncomplete() || resolvePublishedAt(value) === undefined ? 'Enter a valid date and time.' : undefined,
                }}
              >
                {field => <field.Input label="Publish at (UTC)" type="datetime-local" hint="Leave empty to save a draft." disabled={pending} />}
              </form.AppField>
              <Button
                variant="ghost"
                className="justify-self-start"
                leadingIcon={<ClockIcon />}
                disabled={pending}
                // The server's clock carried forward, so a browser clock set wrong doesn't schedule it.
                onClick={() => {
                  const at = readClock()
                  setClock(at)
                  form.setFieldValue('publishedAt', toFieldTime(new Date(at).toISOString()))
                }}
              >
                Set to now
              </Button>
            </AdminPublishPanel>
            {item ? (
              <InspectorSection id="content-danger" title="Danger zone">
                <DeleteContent kind={kind} namespace={namespace} item={item} />
              </InspectorSection>
            ) : null}
          </>}
        >
          <h1 className="sr-only">{item ? `Edit ${label.toLowerCase()}` : `New ${label.toLowerCase()}`}</h1>
          <AppLink
            href={contentHref.list(kind, namespace)}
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
            <div className="flex items-center justify-between gap-inline bg-paper pe-gutter shadow-rule-bottom">
              <Tabs.List aria-label={`${label} views`} className="w-auto shadow-none">
                <Tabs.Tab value="write">{split ? 'Write' : 'Edit'}</Tabs.Tab>
                {split ? null : <Tabs.Tab value="preview">Preview</Tabs.Tab>}
                {item ? <Tabs.Tab value="versions">Versions</Tabs.Tab> : null}
              </Tabs.List>
              {shown === 'write' ? (
                <form.Subscribe selector={state => state.values.body}>
                  {current => (
                    <Button
                      variant="ghost"
                      disabled={pending || formatting || !current.trim()}
                      onClick={async () => {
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
                      }}
                    >
                      {formatting ? 'Formatting…' : 'Format'}
                    </Button>
                  )}
                </form.Subscribe>
              ) : null}
            </div>
            <Tabs.Panel value="write" className={cn('flex-1 bg-raised p-0 [&[hidden]]:hidden', split ? 'grid grid-cols-halves' : 'flex flex-col')}>
              <div className="flex min-w-0 flex-col gap-4 px-gutter py-6">
                {split ? <h2 className="m-0 font-body text-label leading-label text-muted uppercase">{formatName}</h2> : null}
                <form.AppField
                  name="title"
                  validators={{ onSubmit: ({ value }) => value.trim() ? undefined : 'Enter a title.' }}
                  listeners={{ onChange: ({ value }) => { if (!item) form.setFieldValue('slug', slugify(value)) } }}
                >
                  {field => (
                    <div className="grid gap-1">
                      <input
                        aria-label="Title"
                        placeholder="Untitled"
                        required
                        disabled={pending}
                        value={field.state.value}
                        onChange={event => field.handleChange(event.target.value)}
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
            {item ? (
              <Tabs.Panel value="versions" className="flex-1 bg-paper px-gutter py-6 [&[hidden]]:hidden">
                <AdminContentVersions
                  kind={kind}
                  namespace={namespace}
                  id={item.id}
                  restore={version => {
                    form.setFieldValue('title', version.title)
                    form.setFieldValue('body', version.body)
                    setTab('write')
                  }}
                />
              </Tabs.Panel>
            ) : null}
          </Tabs.Root>
        </AdminDetail>
      </form.Form>
    </form.AppForm>
  )
}

function DeleteContent({ kind, namespace, item }: { kind: ContentKind; namespace: string; item: ContentItem }) {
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
          await navigate({ href: contentHref.list(kind, namespace) })
          return null
        },
      }}
    >
      <p>Delete “{item.title}”? This can’t be undone.</p>
    </Modal>
  )
}
