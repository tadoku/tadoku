import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import type { ImmersionLanguage } from 'api-client'
import { Button, buttonClassName, DescriptionList, EmptyState, Flash, PageHeader, Surface, usePaperForm, useStore, useToast } from 'paper-ui'
import { ArrowTopRightOnSquareIcon, iconClassName } from 'paper-ui/icons'
import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { isoReferenceHref, languageFailures, languageLimits, languagesQuery, requiredText, useSaveLanguage } from '../lib/admin-languages'
import { iso639_3 } from '../lib/iso639-3'
import { stringifySearch } from '../lib/search'
import { failureMessage } from '../lib/result'
import { AdminDetail, InspectorAction, InspectorRow } from './AdminListDetail'
import { AppLink, renderLink } from './router-link'

const route = getRouteApi('/admin/languages')

const isoNames = new Map(iso639_3.map(language => [language.code, language.name]))

/** A link to ISO 639's Wikipedia page for `code`, in a new tab. */
export function IsoReference({ code }: { code: string }) {
  return (
    <a
      className="text-link underline underline-offset-link hover:text-link-hover"
      href={isoReferenceHref(code)}
      target="_blank"
      rel="noopener noreferrer"
      title="ISO 639 on Wikipedia, in a new tab"
    >
      ISO 639:{code}
      <ArrowTopRightOnSquareIcon className={iconClassName('compact', 'ms-1 inline align-middle')} aria-hidden="true" />
    </a>
  )
}

/** One language: its name, code and ISO 639-3 reference, with renaming in the inspector. Below `lg` it links back. */
export function AdminLanguage({ code }: { code: string }) {
  const { q } = route.useSearch()
  const languages = useQuery(languagesQuery())
  const backLink = { href: `/admin/languages${stringifySearch(q ? { q } : {})}`, label: 'Languages' }

  if (!languages.data) return null
  const language = languages.data.ok ? languages.data.data.find(each => each.code === code) : undefined
  if (!language) {
    // A failed list shows its own retry beside this.
    const missing = languages.data.ok
    return (
      <AdminDetail label="Language sections">
        <EmptyState
          headingLevel={1}
          title={missing ? 'Language not found' : 'This language couldn’t be loaded'}
          description={missing ? `No language has the code ${code}.` : undefined}
          actions={<>
            {missing ? null : <Button loading={languages.isFetching} onClick={() => void languages.refetch()}>Try again</Button>}
            <AppLink href={backLink.href} className={buttonClassName({ variant: 'outline' })}>Back to languages</AppLink>
          </>}
        />
      </AdminDetail>
    )
  }

  const reference = isoNames.get(language.code)
  return (
    <AdminDetail label="Language sections" inspector={{ label: 'Language settings', rows: <NameRow key={language.code} language={language} /> }}>
      <PageHeader
        title={language.name}
        backLink={backLink}
        renderLink={renderLink}
        classNames={{
          back: 'lg:hidden',
          heading: 'my-0',
          title: 'text-section leading-section tracking-section wrap-anywhere',
        }}
      />
      <Surface as="section" aria-label="Language" className="p-record-inset">
        <DescriptionList
          layout="inline"
          items={[
            { label: 'Display name', value: <span className="wrap-anywhere">{language.name}</span> },
            { label: 'Code', value: <code>{language.code}</code> },
            {
              label: 'ISO 639-3 name',
              value: reference ?? <span className="font-semibold text-warning">Not in the ISO 639-3 list</span>,
            },
            { label: 'Reference', value: <IsoReference code={language.code} /> },
          ]}
        />
      </Surface>
    </AdminDetail>
  )
}

/**
 * The display name, renamed in place: Enter or Save saves, Escape or Cancel puts it back. A rename confirms with a
 * toast whose Undo writes the earlier name back; the code never changes, so that is the whole change undone.
 */
function NameRow({ language }: { language: ImmersionLanguage }) {
  const saveLanguage = useSaveLanguage()
  const toast = useToast()
  const renameButton = useRef<HTMLButtonElement>(null)
  const [editing, setEditing] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  // A rename waits for an Undo in flight, as the name it would replace is not yet the restored one.
  const [undoing, setUndoing] = useState(false)
  const rename = (name: string) => saveLanguage({ kind: 'rename', code: language.code, name })
  // One Undo at a time, for the latest rename, spent once pressed; it closes with this language.
  const undoToast = useRef<string>()
  const mounted = useRef(true)
  const closeUndo = () => {
    if (undoToast.current) toast.close(undoToast.current)
    undoToast.current = undefined
  }
  // oxlint-disable-next-line paper/no-effect -- An Undo belongs to the open language, so it closes with it.
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (undoToast.current) toast.close(undoToast.current)
      // A toast can still be pressed while it closes.
      undoToast.current = undefined
    }
  }, [toast])
  const open = () => {
    form.reset({ name: language.name })
    setFailure(null)
    setEditing(true)
  }
  const close = () => {
    flushSync(() => setEditing(false))
    renameButton.current?.focus()
  }
  const form = usePaperForm({
    defaultValues: { name: language.name },
    onSubmit: async ({ value }) => {
      const name = value.name.trim()
      if (name === language.name) return close()
      setFailure(null)
      // A new rename spends the earlier one's Undo.
      closeUndo()
      const previous = language.name
      const result = await rename(name)
      // A save that finishes after its language was left confirms without an Undo.
      if (!mounted.current) {
        toast.add(result.ok
          ? { title: `Renamed to ${name}`, variant: 'success' }
          : { title: failureMessage(languageFailures, result.reason), variant: 'danger' })
        return
      }
      if (!result.ok) return setFailure(failureMessage(languageFailures, result.reason))
      close()
      const id = toast.add({
        title: `Renamed to ${name}`,
        variant: 'success',
        actionProps: {
          children: 'Undo',
          onClick: async () => {
            if (undoToast.current !== id) return
            closeUndo()
            setUndoing(true)
            const undone = await rename(previous)
            if (mounted.current) setUndoing(false)
            toast.add(undone.ok
              ? { title: `Name restored to ${previous}`, variant: 'success' }
              : { title: failureMessage(languageFailures, undone.reason), variant: 'danger' })
          },
        },
      })
      undoToast.current = id
    },
  })
  const pending = useStore(form.store, state => state.isSubmitting)

  return (
    <InspectorRow
      label="Display name"
      actions={editing ? null : (
        <InspectorAction ref={renameButton} disabled={undoing} onClick={open}>Rename</InspectorAction>
      )}
    >
      {editing ? (
        <form.AppForm>
          <form.Form className="grid gap-3 pt-1">
            <form.AppField name="name" validators={{ onSubmit: requiredText('name', languageLimits.name) }}>
              {field => (
                <field.Input
                  label="Display name"
                  labelVisibility="screen-reader"
                  maxLength={languageLimits.name}
                  autoFocus
                  onFocus={event => event.currentTarget.select()}
                  readOnly={pending}
                  onKeyDown={event => {
                    if (event.key !== 'Escape') return
                    event.preventDefault()
                    if (!pending) close()
                  }}
                />
              )}
            </form.AppField>
            {failure ? <Flash variant="danger" role="alert">{failure}</Flash> : null}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" disabled={pending} onClick={close}>Cancel</Button>
              <Button type="submit" disabled={pending || undoing}>{pending ? 'Saving…' : 'Save'}</Button>
            </div>
          </form.Form>
        </form.AppForm>
      ) : (
        <p className="m-0 font-semibold wrap-anywhere">{language.name}</p>
      )}
    </InspectorRow>
  )
}
