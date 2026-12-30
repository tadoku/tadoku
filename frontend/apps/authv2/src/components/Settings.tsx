import { Link, useLocation, useRouter } from '@tanstack/react-router'
import { cn, Button, PageHeader, Surface, Tabbar, buttonClassName, initials, touchTarget, useToast, type NavigationLinkProps } from 'paper-ui'
import { ArrowLeftIcon, iconClassName } from 'paper-ui/icons'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  continuation, displayNameProblem, emailProblem, passwordProblem, problemFor, withReturnTo, type Code,
} from '../lib/identity'
import { reportHandledFailure } from '../lib/client-errors'
import { focusPageHeading } from '../lib/focus'
import { navigate, useAccountForm } from '../lib/account-form'
import {
  settingsView, type AccountSearch, type SettingsEditor, type SettingsSaved, type SettingsTab, type SettingsView,
} from '../lib/search'
import { useIdentity } from '../lib/session'
import type { Read } from '../lib/oauth'
import { FormProblem, ReturnTo } from './AccountForm'
import { Appearance } from './Appearance'
import { AppsConfirmationPage, AppsTab, type Apps, type Connections } from './Apps'
import { useHydrated } from './Confirm'
import { passwordHint } from './Credentials'
type Account = { readonly id: string; readonly email: string; readonly display_name: string }

type EditorProps = {
  readonly account: Account
  /** Where Settings sends the visitor when they are done, if a trusted page asked for it. */
  readonly next?: string
  /** The error a native submission from this editor returned. */
  readonly error?: Code
  /** Login that returns to this editor, for problems a fresh session resolves. */
  readonly reauthenticate: string
}

const confirmations: Record<SettingsEditor, string> = {
  'display-name': 'Display name saved.',
  email: 'Email changed. We’ve let your previous address know.',
  password: 'Password changed. Your other devices have been signed out.',
}

/**
 * Collapses the editor onto the URL a native save redirects to, so both paths end in the same state. The navigation
 * reads the session again, so the row shows the saved value.
 */
function useShowSaved(next: string | undefined) {
  const router = useRouter()
  return (saved: SettingsSaved) => router.navigate({
    to: '.',
    search: { return_to: next, saved },
    replace: true,
    resetScroll: false,
  })
}

const allTabs: readonly { readonly id: SettingsTab; readonly label: string }[] = [
  { id: 'profile', label: 'Profile' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'security', label: 'Security' },
  { id: 'apps', label: 'Apps' },
]

/** The tab links, which keep the path and the trusted `return_to` so they work without JavaScript. */
function SettingsTabs({ tabs, current, next }: {
  readonly tabs: typeof allTabs
  readonly current: SettingsTab
  readonly next?: string
}) {
  // Tabbar hands each link its tab's id as `href`; exact matching keeps the router from marking a tab current itself.
  const renderLink = ({ href, ...props }: NavigationLinkProps) => (
    <Link
      {...props}
      to="."
      search={{ tab: tabs.find(tab => tab.id === href)?.id, return_to: next }}
      resetScroll={false}
      activeOptions={{ exact: true }}
    />
  )
  return (
    <Tabbar
      label="Settings sections"
      className="mb-6"
      links={tabs.map(tab => ({ ...tab, href: tab.id, current: tab.id === current }))}
      renderLink={renderLink}
    />
  )
}

/** One setting: its value and a Change link, or its editor while the URL opens it. */
function SettingRow({ editor, label, value, view, next, children }: {
  readonly editor: SettingsEditor
  readonly label: string
  readonly value: ReactNode
  readonly view: SettingsView
  readonly next?: string
  readonly children: ReactNode
}) {
  const open = view.state === 'editing' && view.editor === editor
  const saved = view.state === 'summary' && view.saved === editor
  const change = useRef<HTMLAnchorElement>(null)
  const wasOpen = useRef(open)
  // oxlint-disable-next-line paper/no-effect -- Restore keyboard focus after the focused editor is removed.
  useEffect(() => {
    // Saving or cancelling removes the focused control along with the editor; keep keyboard users on this row.
    if (wasOpen.current && !open && document.activeElement === document.body) change.current?.focus()
    wasOpen.current = open
  }, [open])

  return (
    <section className={cn('grid grid-cols-settings-row items-center gap-x-6 gap-y-1 px-5 py-4 [&+&]:border-t [&+&]:border-rule-subtle max-tablet:grid-cols-content-end', open && 'grid-cols-settings-row-open items-start bg-raised shadow-rail-focus max-tablet:grid-cols-content-end')} aria-labelledby={`${editor}-label`}>
      <h2
        id={`${editor}-label`}
        className="m-0 font-body text-metadata leading-metadata font-regular text-muted max-tablet:col-span-full"
      >
        {label}
      </h2>
      {open ? <div className="min-w-0 max-w-settings-editor wrap-anywhere max-tablet:col-span-full max-tablet:max-w-none [&_[id$=-hint]]:whitespace-break-spaces [&_form]:gap-4">{children}</div> : (
        <>
          <div className="min-w-0">
            <p className="settings-row__value m-0 text-body leading-body text-ink wrap-anywhere whitespace-break-spaces">
              {value}
            </p>
            {saved ? <p id={`${editor}-saved`} className="m-0 text-metadata leading-metadata font-regular text-success" role="status">{confirmations[editor]}</p> : null}
          </div>
          <Link
            ref={change}
            to="."
            search={{ edit: editor, return_to: next }}
            resetScroll={false}
            activeOptions={{ exact: true }}
            className={buttonClassName({ variant: 'outline' })}
            aria-describedby={saved ? `${editor}-saved` : undefined}
          >
            Change<span className="sr-only"> {label.toLowerCase()}</span>
          </Link>
        </>
      )}
    </section>
  )
}

/**
 * The account's Gravatar, which the API fetches and caches for a day, and a button that fetches it again now. A
 * hydrated fetch also reloads the browser's cached copy, so other Tadoku pages show the new image too.
 */
function AvatarRow({ account, saved, fetched, error, next, reauthenticate }: {
  readonly account: Account
  readonly saved: boolean
  /** A native fetch's token, which gives the image a URL the browser hasn't cached. */
  readonly fetched?: string
  readonly error?: Code
  readonly next?: string
  readonly reauthenticate: string
}) {
  const { api, webUrl } = useIdentity()
  const showSaved = useShowSaved(next)
  const toast = useToast()
  const [fetchedAt, setFetchedAt] = useState<number>()
  const url = `${api}/immersion/users/${encodeURIComponent(account.id)}/avatar`
  const { form, formProps, pending, problem } = useAccountForm({
    operation: 'avatar',
    id: 'avatar',
    defaultValues: {},
    nativeError: error,
    reauthenticate,
    onSuccess: async () => {
      // CSS images are no-cors requests with credentials; matching them replaces the same cache entry. This page shows
      // the new image through a fresh URL either way, so a failure only leaves other pages on the cached copy.
      // oxlint-disable-next-line tadoku/no-raw-api-call -- Refreshes the browser's cached avatar image, which the page loads as a CSS image; it reads no API answer.
      await fetch(url, { cache: 'reload', mode: 'no-cors', credentials: 'include' }).catch((error: unknown) => {
        toast.add({
          variant: 'warning',
          description: 'We fetched your latest avatar, but other Tadoku pages may show your old one for a while.',
        })
        reportHandledFailure(webUrl, `Account: avatar reload failed: ${String(error)}`)
      })
      setFetchedAt(Date.now())
      await showSaved('avatar')
      // A second refresh leaves the address unchanged, so the router skips its focus handler.
      if (saved) focusPageHeading()
    },
  })
  const version = fetchedAt ?? (saved ? fetched : undefined)
  const shown = version ? `${url}?v=${version}` : url

  return (
    <section className="grid grid-cols-settings-row items-center gap-x-6 gap-y-1 px-5 py-4 [&+&]:border-t [&+&]:border-rule-subtle max-tablet:grid-cols-content-end" aria-labelledby="avatar-label">
      <h2 id="avatar-label" className="m-0 font-body text-metadata leading-metadata font-regular text-muted max-tablet:col-span-full">
        Avatar
      </h2>
      <div className="flex min-w-0 items-start gap-4">
        <span
          className="relative inline-grid size-16 flex-none place-items-center overflow-hidden rounded-pill border border-rule bg-paper font-body text-xl leading-none font-semibold tracking-wide"
          aria-hidden="true"
        >
          {initials(account.display_name)}
          {/* A background, unlike an img, draws nothing when it fails, so the initials stay. */}
          <span className="absolute inset-0 bg-cover bg-center" style={{ backgroundImage: `url("${shown}")` }} />
        </span>
        <div className="grid min-w-0 gap-2">
          <p id="avatar-hint" className="m-0 text-fine leading-150 text-muted">
            From your email’s <a className="text-current underline" href="https://gravatar.com">Gravatar</a>. Changes
            show up within a day.
          </p>
          {saved ? <p id="avatar-saved" className="m-0 text-metadata leading-metadata font-regular text-success" role="status">Fetched your latest avatar.</p> : null}
          <FormProblem problem={problem} reauthenticate={reauthenticate} />
        </div>
      </div>
      <form.AppForm>
        <form.Form {...formProps}>
          <ReturnTo value={next} />
          <Button
            variant="outline"
            type="submit"
            loading={pending}
            loadingLabel="Fetching"
            aria-describedby={saved ? 'avatar-hint avatar-saved' : 'avatar-hint'}
          >
            Fetch latest<span className="sr-only"> avatar</span>
          </Button>
        </form.Form>
      </form.AppForm>
    </section>
  )
}

/** Closes the editor and stays on its tab. */
function Cancel({ tab, next }: { readonly tab: SettingsTab; readonly next?: string }) {
  // Its search is a subset of the open editor's, which would otherwise mark it as the current page.
  return (
    <Link
      to="."
      search={{ tab, return_to: next }}
      resetScroll={false}
      activeOptions={{ exact: true }}
      className={buttonClassName({ variant: 'ghost' })}
    >
      Cancel
    </Link>
  )
}

function DisplayNameForm({ account, next, error, reauthenticate }: EditorProps) {
  const showSaved = useShowSaved(next)
  const { form, formProps, fieldId, pending, problem } = useAccountForm({
    operation: 'display-name',
    id: 'display-name',
    defaultValues: { display_name: account.display_name },
    nativeError: error,
    onSuccess: () => showSaved('display-name'),
  })
  return (
    <form.AppForm>
      <form.Form {...formProps} className="grid min-w-0 gap-5">
        <ReturnTo value={next} />
        <form.AppField name="display_name" validators={{ onChange: ({ value }) => displayNameProblem(value) }}>
          {field => <field.Input id={fieldId('display_name')} label="Display name" autoComplete="nickname" required autoFocus />}
        </form.AppField>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3 *:shrink-0">
          <Cancel tab="profile" next={next} />
          <Button type="submit" loading={pending} loadingLabel="Saving">Save display name</Button>
        </div>
        <FormProblem problem={problem} reauthenticate={reauthenticate} />
      </form.Form>
    </form.AppForm>
  )
}

function EmailForm({ account, next, error, reauthenticate }: EditorProps) {
  const showSaved = useShowSaved(next)
  const { form, formProps, fieldId, pending, problem } = useAccountForm({
    operation: 'email',
    id: 'email',
    defaultValues: { email: account.email, current_email: account.email },
    nativeError: error,
    onSuccess: () => showSaved('email'),
  })
  return (
    <form.AppForm>
      <form.Form {...formProps} className="grid min-w-0 gap-5">
        <ReturnTo value={next} />
        <input type="hidden" name="current_email" value={account.email} />
        <form.AppField name="email" validators={{ onChange: ({ value }) => emailProblem(value) }}>
          {field => (
            <field.Input
              id={fieldId('email')}
              label="New email"
              type="email"
              autoComplete="email"
              required
              maxLength={320}
              autoFocus
              hint={`Needs a login within the last hour. We’ll send a notice to ${account.email}.`}
            />
          )}
        </form.AppField>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3 *:shrink-0">
          <Cancel tab="security" next={next} />
          <Button type="submit" loading={pending} loadingLabel="Saving">Save email</Button>
        </div>
        <FormProblem problem={problem} reauthenticate={reauthenticate} />
      </form.Form>
    </form.AppForm>
  )
}

function PasswordForm({ account, next, error, reauthenticate }: EditorProps) {
  const showSaved = useShowSaved(next)
  const { form, formProps, fieldId, pending, problem } = useAccountForm({
    operation: 'password',
    id: 'password',
    defaultValues: { password: '' },
    nativeError: error,
    onSuccess: () => next ? navigate(next) : showSaved('password'),
  })
  return (
    <form.AppForm>
      <form.Form {...formProps} className="grid min-w-0 gap-5">
        <ReturnTo value={next} />
        <input type="email" name="username" autoComplete="username" value={account.email} hidden readOnly />
        <form.AppField name="password" validators={{ onChange: ({ value }) => passwordProblem(value) }}>
          {field => (
            <field.Input
              id={fieldId('password')}
              label="New password"
              type="password"
              autoComplete="new-password"
              required
              autoFocus
              hint={passwordHint}
              aria-describedby="password-policy"
            />
          )}
        </form.AppField>
        <p id="password-policy" className="m-0 text-metadata leading-metadata text-muted">
          Needs a login within the last hour or a recovery link. Signs you out on your other devices.
        </p>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3 *:shrink-0">
          <Cancel tab="security" next={next} />
          <Button type="submit" loading={pending} loadingLabel="Saving">
            {next ? 'Save password and continue' : 'Save password'}
          </Button>
        </div>
        <FormProblem problem={problem} reauthenticate={reauthenticate} />
      </form.Form>
    </form.AppForm>
  )
}

export function Settings({ search, connections, apps, readAt }: {
  readonly search: AccountSearch
  readonly connections: Read<Connections>
  readonly apps: Read<Apps>
  readonly readAt: number
}) {
  const { origin, session } = useIdentity()
  const hydrated = useHydrated()
  const pathname = useLocation({ select: location => location.pathname })
  const account = session.account
  if (!account) return null

  // Apps shows only while the API serves the account's connections: hidden is oauth-apps off.
  const tabs = connections.status === 'ready' ? allTabs : allTabs.filter(tab => tab.id !== 'apps')
  const settings = settingsView(search)
  const view = tabs.some(tab => tab.id === settings.tab) ? settings : { ...settings, tab: 'profile' as const }
  const next = continuation(search.return_to, origin)
  const here = withReturnTo(`${origin}${pathname}${view.state === 'editing' ? `?edit=${view.editor}` : ''}`, next)
  const editor: EditorProps = {
    account,
    next,
    error: view.state === 'editing' ? view.error : undefined,
    reauthenticate: continuation(here, origin) ? withReturnTo('/login', here) : '/login',
  }
  const row = { view, next }
  const confirming = view.tab === 'apps' && connections.status === 'ready' && !hydrated && (
    connections.data.connections.some(each =>
      each.app_id === search.remove || each.app_id === search.app || (each.app_id === search.credit && each.log_attribution === false))
    || (apps.status === 'ready' && apps.data.apps.some(each => each.id === search.delete)))
  if (confirming) return <AppsConfirmationPage connections={connections.data.connections} apps={apps} search={search} readAt={readAt} />
  return (
    <div className="mx-auto w-settings">
      <PageHeader
        title="Account settings"
        className="mb-8"
        actions={next ? (
          <a className={buttonClassName({ variant: 'outline' })} href={next}>
            <ArrowLeftIcon className={iconClassName('compact')} aria-hidden="true" />
            Back to Tadoku
          </a>
        ) : null}
      />
      {search.form === 'logout' && search.error ? <div className="mb-5"><FormProblem problem={problemFor(search.error, 'logout')} /></div> : null}
      <SettingsTabs tabs={tabs} current={view.tab} next={next} />
      {view.tab === 'profile' ? (
        <Surface className="p-0">
          <AvatarRow
            account={account}
            saved={view.state === 'summary' && view.saved === 'avatar'}
            fetched={search.fetched}
            error={search.form === 'avatar' ? search.error : undefined}
            next={next}
            reauthenticate={editor.reauthenticate}
          />
          <SettingRow
            {...row}
            editor="display-name"
            label="Display name"
            value={account.display_name}
          >
            <DisplayNameForm {...editor} />
          </SettingRow>
        </Surface>
      ) : null}
      {view.tab === 'appearance' ? <Appearance next={next} /> : null}
      {view.tab === 'apps' && connections.status === 'ready' ? <AppsTab connections={connections.data.connections} apps={apps} search={search} readAt={readAt} /> : null}
      {view.tab === 'security' ? (
        <Surface className="p-0">
          <SettingRow
            {...row}
            editor="email"
            label="Email"
            value={account.email}
          >
            <EmailForm {...editor} />
          </SettingRow>
          <SettingRow
            {...row}
            editor="password"
            label="Password"
            value={<><span aria-hidden="true">••••••••••</span><span className="sr-only">Hidden</span></>}
          >
            <PasswordForm {...editor} />
          </SettingRow>
        </Surface>
      ) : null}
      {view.tab === 'security' ? (
        <p className="mb-0 mt-10">
          <Link to="/delete-account" search={{ return_to: next }} className={touchTarget({ className: 'text-danger' })}>Delete account</Link>
        </p>
      ) : null}
    </div>
  )
}
