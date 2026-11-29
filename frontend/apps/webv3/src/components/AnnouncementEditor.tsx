import { useStore } from '@tanstack/react-form'
import { useNavigate } from '@tanstack/react-router'
import { Button, Flash, Modal, PageHeader, Surface, buttonClassName, usePaperForm } from 'paper-ui'
import { TrashIcon, iconClassName } from 'paper-ui/icons'
import { lazy, Suspense, useId, useState } from 'react'
import {
  announcementHref,
  announcementStyles,
  useDeleteAnnouncement,
  useSaveAnnouncement,
  type AdminAnnouncement,
  type AnnouncementStyle,
} from '../lib/admin-announcements'
import { defaultNamespace, fromFieldTime, toFieldTime } from '../lib/admin-content'
import { learnMoreHref } from '../lib/content'
import { AdminContentBody } from './AdminContentBody'
import { AppLink, renderLink } from './router-link'

const CodeEditor = lazy(() => import('./CodeEditor'))

const styleLabels: Record<AnnouncementStyle, string> = { info: 'Info', success: 'Success', warning: 'Warning', error: 'Error' }
const tones = { info: 'information', success: 'success', warning: 'warning', error: 'danger' } as const


/** Writes a new announcement, or edits one, beside the banner members will see while it runs. */
export function AnnouncementEditor({ namespace, announcement }: { namespace: string; announcement?: AdminAnnouncement }) {
  const navigate = useNavigate()
  const saveAnnouncement = useSaveAnnouncement()
  const contentLabelId = useId()
  const formId = useId()
  const [failure, setFailure] = useState<string | null>(null)
  const form = usePaperForm({
    defaultValues: {
      title: announcement?.title ?? '',
      style: announcement?.style ?? ('info' as AnnouncementStyle),
      href: announcement?.href ?? '',
      startsAt: toFieldTime(announcement?.startsAt),
      endsAt: toFieldTime(announcement?.endsAt),
      content: announcement?.content ?? '',
    },
    onSubmit: async ({ value }) => {
      setFailure(null)
      const result = await saveAnnouncement({
        namespace,
        mode: announcement ? 'update' : 'create',
        id: announcement?.id ?? crypto.randomUUID(),
        title: value.title.trim(),
        content: value.content,
        style: value.style,
        href: value.href.trim() || null,
        startsAt: fromFieldTime(value.startsAt)!,
        endsAt: fromFieldTime(value.endsAt)!,
      })
      if (result.ok) await navigate({ href: announcementHref.list(namespace) })
      else setFailure(result.reason === 'rejected'
        ? 'The API rejected this announcement. Check the link and the dates.'
        : 'The announcement couldn’t be saved. Your changes are still here; try again.')
    },
  })
  const pending = useStore(form.store, state => state.isSubmitting)
  const preview = useStore(form.store, state => state.values)

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader
        title={announcement ? 'Edit announcement' : 'New announcement'}
        className="mb-0"
        backLink={{ href: announcementHref.list(namespace), label: 'Announcements' }}
        renderLink={renderLink}
        lead={namespace === defaultNamespace ? undefined : <>Namespace <code>{namespace}</code></>}
        classNames={{ actions: 'max-sm:w-full' }}
        actions={(
          <>
            <Button type="submit" form={formId} className="max-sm:w-full" disabled={pending}>{pending ? 'Saving…' : announcement ? 'Save announcement' : 'Create announcement'}</Button>
            <AppLink className={buttonClassName({ variant: 'ghost' })} href={announcementHref.list(namespace)}>Cancel</AppLink>
            {announcement ? <DeleteAnnouncement namespace={namespace} announcement={announcement} /> : null}
          </>
        )}
      />
      {failure ? <Flash variant="danger" role="alert">{failure}</Flash> : null}
      <div className="grid grid-cols-two-one items-start gap-6 max-lg:grid-cols-single">
        <Surface className="min-w-0 p-record-inset">
          <form.AppForm>
            <form.Form id={formId} className="grid gap-5" aria-busy={pending}>
              <form.AppField name="title" validators={{ onSubmit: ({ value }) => value.trim() ? undefined : 'Enter a title.' }}>
                {field => <field.Input label="Title" hint="For administrators; members see only the content." required disabled={pending} />}
              </form.AppField>
              <form.AppField name="style">
                {field => <field.Select label="Style" options={announcementStyles.map(style => ({ value: style, label: styleLabels[style] }))} disabled={pending} />}
              </form.AppField>
              <form.AppField name="href">
                {field => <field.Input label="Link (optional)" type="url" hint="Shows Learn more, for an HTTPS address or a path on Tadoku." disabled={pending} />}
              </form.AppField>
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
              <form.AppField name="content" validators={{ onSubmit: ({ value }) => value.trim() ? undefined : 'Enter the content.' }}>
                {field => (
                  <div className="grid gap-2">
                    <span id={contentLabelId} className="font-semibold">Content (Markdown)</span>
                    <Suspense fallback={<div className="h-card border border-field-edge bg-field" />}>
                      <CodeEditor
                        value={field.state.value}
                        onChange={field.handleChange}
                        format="markdown"
                        label="Content (Markdown)"
                        placeholder="Write the announcement here…"
                        size="short"
                      />
                    </Suspense>
                    {field.state.meta.errors.length && form.state.submissionAttempts > 0
                      ? <p role="alert" className="m-0 text-danger">{String(field.state.meta.errors[0])}</p>
                      : null}
                  </div>
                )}
              </form.AppField>
            </form.Form>
          </form.AppForm>
        </Surface>
        <Surface as="section" className="grid min-w-0 gap-4 p-record-inset lg:sticky lg:top-admin-header" aria-labelledby="announcement-preview">
          <div>
            <h2 id="announcement-preview" className="m-0 font-body text-label leading-label text-muted uppercase">Preview</h2>
            <p className="m-0 text-metadata text-muted">As members see it above each page while it runs.</p>
          </div>
          {preview.content.trim() ? (
            <Flash variant={tones[preview.style]}>
              <AdminContentBody body={preview.content} format="markdown" />
              {learnMoreHref(preview.href.trim()) ? <span className="text-link underline">Learn more</span> : null}
            </Flash>
          ) : <p className="text-muted">Start typing to see a preview.</p>}
        </Surface>
      </div>
    </div>
  )
}

function DeleteAnnouncement({ namespace, announcement }: { namespace: string; announcement: AdminAnnouncement }) {
  const navigate = useNavigate()
  const deleteAnnouncement = useDeleteAnnouncement()
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  return (
    <Modal
      trigger={<Button variant="destructive-ghost" leadingIcon={<TrashIcon className={iconClassName()} />}>Delete</Button>}
      title="Delete announcement"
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
              const result = await deleteAnnouncement(namespace, announcement.id)
              setPending(false)
              if (result.ok) await navigate({ href: announcementHref.list(namespace) })
              else setFailure('The announcement couldn’t be deleted. Try again.')
            }}
          >
            {pending ? 'Deleting…' : 'Delete'}
          </Button>
        </>
      )}
    >
      <p>Delete “{announcement.title}”? Members stop seeing it at once. This can’t be undone.</p>
      {failure ? <p role="alert">{failure}</p> : null}
    </Modal>
  )
}
