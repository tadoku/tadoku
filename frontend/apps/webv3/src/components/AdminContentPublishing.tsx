import { Button, Flash, rememberFocus, useStore, withPaperForm } from 'paper-ui'
import { ArrowPathIcon, ArrowTopRightOnSquareIcon, iconClassName } from 'paper-ui/icons'
import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import {
  contentKinds,
  contentStatus,
  contentStatusLabels,
  defaultNamespace,
  formatInstant,
  fromFieldTime,
  slugify,
  toFieldTime,
  type ContentItem,
  type ContentKind,
} from '../lib/admin-content'
import { formatDate } from '../lib/format'
import { contentFields } from './AdminContentDraft'
import { ContentStatusDot } from './AdminContentList'
import { InspectorAction, InspectorRow } from './AdminListDetail'

/** What the editor's form submission does to the public site: keep the saved state, or publish now. */
export type SaveIntent = 'save' | 'publish'

/** A publication change that leaves the form's unsaved edits alone: a draft, now, or an instant. */
export type PublicationChange = null | 'now' | string

interface PublishingProps {
  kind: ContentKind
  namespace: string
  /** The saved document, or undefined for one that was never saved. */
  saved?: ContentItem
  /** The editor's clock, which decides whether a publication time has passed. */
  now: number
  /** Reads the editor's clock as it is now, for checks made later than the render. */
  readClock: () => number
  /** True while a write is pending; every action waits for it. */
  writing: boolean
  /** True while saving can't start, such as while the body is being formatted. */
  blocked: boolean
  /** The form submission in progress, if any. */
  pending: SaveIntent | null
  failure?: string | null
  /** Whether the slug shows as an input rather than as its address. The editor opens it when the slug is invalid. */
  editingSlug: boolean
  setEditingSlug: (editing: boolean) => void
  /** Names what the next form submission does; the submit buttons call it before they submit. */
  intend: (intent: SaveIntent) => void
  /** Writes the saved document with another publication time. Resolves once it is written or has failed. */
  changePublication: (publishedAt: PublicationChange) => Promise<unknown>
}

/**
 * The editor's inspector rows: the save actions for the status, the status with the changes it allows, and the slug
 * as the document's public address. A saved draft asks for a publication time only when it is being scheduled; a
 * published or scheduled document changes its time by going back to a draft first.
 */
export const AdminContentPublishing = withPaperForm({
  defaultValues: contentFields(),
  onSubmitMeta: { intent: 'save' as SaveIntent },
  props: {} as PublishingProps,
  render: function AdminContentPublishing(props) {
    const { form, kind, namespace, saved, now, writing, blocked, pending, failure } = props
    const { editingSlug, setEditingSlug, intend, changePublication, readClock } = props
    const { publicPath } = contentKinds[kind]
    const title = useStore(form.store, state => state.values.title)
    const status = saved ? contentStatus(saved.publishedAt, now) : 'draft'
    const editSlug = useRef<HTMLButtonElement>(null)
    const slugInput = useRef<HTMLInputElement>(null)
    const timeInput = useRef<HTMLInputElement>(null)
    const statusAction = useRef<HTMLButtonElement>(null)
    const confirming = useRef(false)
    const [timing, setTiming] = useState(false)
    // A written or newer saved document closes the time field, whose value follows it.
    const [timedFor, setTimedFor] = useState(saved)
    if (saved !== timedFor) {
      setTimedFor(saved)
      setTiming(false)
    }

    const detail = !saved?.publishedAt ? null
      : status === 'scheduled' ? `Goes live ${formatInstant(saved.publishedAt)}`
      : `Since ${formatDate(saved.publishedAt.slice(0, 10))}`
    // The public site shows the default namespace's documents.
    const publicHref = saved && status === 'published' && namespace === defaultNamespace ? `${publicPath}/${encodeURIComponent(saved.slug)}` : null

    const confirmTime = async () => {
      confirming.current = true
      const errors = await form.validateField('publishedAt', 'submit')
      confirming.current = false
      if (errors.length) return timeInput.current?.focus()
      await change(fromFieldTime(form.getFieldValue('publishedAt'))!)
    }
    const cancelTime = () => {
      form.setFieldValue('publishedAt', toFieldTime(saved?.publishedAt))
      form.setFieldMeta('publishedAt', meta => ({ ...meta, errorMap: {} }))
      const focused = document.activeElement !== document.body
      flushSync(() => setTiming(false))
      if (focused) statusAction.current?.focus({ preventScroll: true })
    }
    const closeSlug = () => {
      flushSync(() => setEditingSlug(false))
      editSlug.current?.focus()
    }
    const submit = (intent: SaveIntent, text: string, pendingText: string, variant: 'default' | 'outline' = 'default') => (
      <Button type="submit" variant={variant} fullWidth disabled={writing || blocked} onClick={() => intend(intent)}>
        {pending === intent ? pendingText : text}
      </Button>
    )
    const change = async (publishedAt: PublicationChange) => {
      // A click that leaves focus on the page, as Safari's does, has none to keep.
      const focused = document.activeElement !== document.body
      const restoreFocus = rememberFocus(document)
      await changePublication(publishedAt)
      restoreFocus()
      if (focused && document.activeElement === document.body) statusAction.current?.focus({ preventScroll: true })
    }
    const statusActions = !saved || timing ? null
      : status === 'draft' ? <InspectorAction ref={statusAction} disabled={writing} onClick={() => setTiming(true)}>Schedule…</InspectorAction>
      : status === 'scheduled' ? <>
        <InspectorAction ref={statusAction} disabled={writing} onClick={() => void change('now')}>Publish now</InspectorAction>
        <InspectorAction disabled={writing} onClick={() => void change(null)}>Unschedule</InspectorAction>
      </>
      : <InspectorAction ref={statusAction} disabled={writing} onClick={() => void change(null)}>Unpublish</InspectorAction>

    return (
      <>
        <div className="grid min-w-0 gap-3 pb-4">
          <div className={status === 'draft' ? 'grid grid-cols-halves gap-2' : undefined}>
            {status === 'draft' ? submit('save', 'Save draft', 'Saving…', 'outline') : null}
            {status === 'draft' ? submit('publish', 'Publish', 'Publishing…') : submit('save', 'Save changes', 'Saving…')}
          </div>
          {failure ? <Flash variant="danger" role="alert">{failure}</Flash> : null}
        </div>

        <InspectorRow label="Status" actions={statusActions}>
          <p className="m-0 flex items-center gap-2 font-semibold">
            <ContentStatusDot status={status} />{contentStatusLabels[status]}
          </p>
          {detail ? <p className="m-0 text-sm text-muted">{detail}</p> : null}
          {timing ? (
            <div className="grid gap-3 pt-2">
              <form.AppField
                name="publishedAt"
                validators={{
                  onSubmit: ({ value }) => {
                    if (!confirming.current) return undefined
                    const time = fromFieldTime(value)
                    if (timeInput.current?.validity.badInput || !time) return 'Enter a date and time.'
                    return Date.parse(time) > readClock() ? undefined : 'Choose a time in the future.'
                  },
                }}
              >
                {field => (
                  <field.Input
                    ref={timeInput}
                    label="Publish at (UTC)"
                    type="datetime-local"
                    autoFocus
                    readOnly={writing}
                    onKeyDown={event => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        void confirmTime()
                      } else if (event.key === 'Escape') cancelTime()
                    }}
                  />
                )}
              </form.AppField>
              <div className="flex justify-end gap-2">
                <Button variant="ghost" disabled={writing} onClick={cancelTime}>Cancel</Button>
                <Button variant="outline" disabled={writing} onClick={() => void confirmTime()}>Schedule</Button>
              </div>
            </div>
          ) : null}
        </InspectorRow>

        <InspectorRow
          label="Address"
          actions={editingSlug ? null : (
            <InspectorAction
              ref={editSlug}
              aria-label="Edit address"
              disabled={writing}
              onClick={() => {
                flushSync(() => setEditingSlug(true))
                slugInput.current?.focus()
              }}
            >
              Edit
            </InspectorAction>
          )}
        >
          <form.AppField
            name="slug"
            validators={{
              onSubmit: ({ value }) => {
                const slug = value.trim().toLowerCase()
                if (!slug) return 'Enter a slug.'
                const length = [...slug].length
                if (length < 2) return 'Use at least 2 characters for the slug.'
                if (length > 200) return 'Use at most 200 characters for the slug.'
                if (slug.includes('/') || slug.includes('\\')) return 'Remove slashes and backslashes from the slug.'
                if (slug === '..') return 'The slug “..” is reserved.'
                if (!saved && kind === 'pages' && namespace === defaultNamespace && slug === 'manual') {
                  return 'The Guide already uses this address.'
                }
                return undefined
              },
            }}
          >
            {field => editingSlug ? (
              <field.Input
                ref={slugInput}
                label="Slug"
                labelVisibility="screen-reader"
                autoCapitalize="off"
                spellCheck={false}
                readOnly={writing}
                onKeyDown={event => {
                  if (event.key !== 'Enter' && event.key !== 'Escape') return
                  event.preventDefault()
                  if (field.state.value.trim()) closeSlug()
                }}
                action={{
                  label: 'Make slug from title',
                  icon: <ArrowPathIcon className={iconClassName()} />,
                  disabled: writing || !title.trim(),
                  onClick: () => field.handleChange(slugify(title)),
                }}
              />
            ) : publicHref ? (
              <a
                href={publicHref}
                target="_blank"
                rel="noreferrer"
                title="View on site"
                className="min-w-0 font-mono text-sm wrap-anywhere text-link underline underline-offset-link hover:text-link-hover"
              >
                {publicPath}/{saved!.slug}
                <ArrowTopRightOnSquareIcon className={iconClassName('compact', 'ms-1 inline align-middle')} aria-hidden="true" />
              </a>
            ) : (
              <p className="m-0 min-w-0 font-mono text-sm wrap-anywhere text-muted">
                {publicPath}/{field.state.value ? <span className="text-ink">{field.state.value}</span> : 'untitled'}
              </p>
            )}
          </form.AppField>
        </InspectorRow>
      </>
    )
  },
})
