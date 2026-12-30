import { Link, useRouter } from '@tanstack/react-router'
import type { IdentityOAuthApp, IdentityOAuthAppCreated, IdentityOAuthScope } from 'api-client'
import { Button, Surface, buttonClassName, useStore } from 'paper-ui'
import { CheckIcon, XMarkIcon, iconClassName } from 'paper-ui/icons'
import { useEffect, useState } from 'react'
import { useIdentity } from '../lib/session'
import { useAccountForm } from '../lib/account-form'
import { focusPageHeading } from '../lib/focus'
import { appNameProblem, scopeFields } from '../lib/identity'
import { appsHref, nativeError, scopeAccess, useLoginAgain, type AppSearch } from '../lib/oauth'
import { FormProblem } from './AccountForm'
import { AppsPage } from './Apps'
import { AppDetails } from './YourApps'
import { useHydrated } from './Confirm'
import { RedirectUris, redirectRows, redirectUriList } from './RedirectUris'

type FormValues = { publish: boolean; name: string; scope_profile: boolean; scope_read: boolean; scope_write: boolean; server: '' | 'on'; redirect_uris: string; redirect_rows: string[] }

export type AppFormApi = ReturnType<typeof useAccountForm<FormValues>>['form']

const permissions = Object.entries(scopeFields) as [keyof typeof scopeFields, IdentityOAuthScope][]
const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`

/** Who keeps the secret decides the client type; each names apps like it and what it changes. */
export const clientTypes = {
  '': { label: 'Runs on users’ devices', description: 'Desktop, mobile, command-line or browser-only app. No client secret. Loopback and code-page callbacks built in.' },
  on: { label: 'Runs on your server', description: 'Web app with a backend, or a bot you host. Client secret stays on your server. Your exact redirect URLs only.' },
} as const

/** What a scope grants and, in muted text, what it doesn't. */
function ScopeAccess({ scope, missingRead }: { readonly scope: IdentityOAuthScope; readonly missingRead: boolean }) {
  const { grants, limits } = scopeAccess[scope]
  const lacks = [...limits, ...(scope === 'logs:write' && missingRead ? ['Read or export logs'] : [])]
  return (
    <ul className="m-0 grid list-none gap-0.5 p-0">
      {grants.map(grant => (
        <li key={grant} className="flex items-start gap-2">
          <CheckIcon className={iconClassName('compact', 'mt-0.5 flex-none text-success')} aria-hidden="true" />{grant}
        </li>
      ))}
      {lacks.map(limit => (
        <li key={limit} className="flex items-start gap-2 text-muted">
          <XMarkIcon className={iconClassName('compact', 'mt-0.5 flex-none')} aria-hidden="true" /><span><span className="sr-only">Not included: </span>{limit}</span>
        </li>
      ))}
    </ul>
  )
}

/** The group's check: an app asks for at least one permission. Shown once the form was sent. */
function noPermission({ fieldApi }: { fieldApi: { form: { state: { values: Record<string, unknown>; submissionAttempts: number } } } }) {
  const { values, submissionAttempts } = fieldApi.form.state
  if (!submissionAttempts || permissions.some(([field]) => values[field])) return undefined
  return 'Choose at least one permission.'
}

/** What saving an edit changes, and for how many users. */
function changesOf(app: IdentityOAuthApp, chosen: readonly IdentityOAuthScope[], urls: readonly string[]) {
  const users = app.connected_users ? plural(app.connected_users, 'user') : ''
  const added = urls.filter(url => !app.redirect_uris.includes(url)).length
  const dropped = app.redirect_uris.filter(url => !urls.includes(url)).length
  return [
    ...chosen.filter(scope => !app.scopes.includes(scope)).map(scope => ['+', users ? `${scope}: ${users} asked to approve when the app requests it` : `${scope}: added`] as const),
    ...app.scopes.filter(scope => !chosen.includes(scope)).map(scope => ['−', users ? `${scope}: removed for ${users} now` : `${scope}: removed`] as const),
    ...(added ? [['+', `${plural(added, 'redirect URL')} added`] as const] : []),
    ...(dropped ? [['−', `${plural(dropped, 'redirect URL')} removed`] as const] : []),
  ]
}

/** Create app, or with `app` its Edit: the permissions it may request and its redirect URLs. The name is fixed. */
export function AppForm({ app, search }: { readonly app?: IdentityOAuthApp; readonly search: AppSearch }) {
  const router = useRouter()
  const { session } = useIdentity()
  const hydrated = useHydrated()
  const [created, setCreated] = useState<IdentityOAuthAppCreated>()
  // oxlint-disable-next-line paper/no-effect -- App details replace the form without a router navigation.
  useEffect(() => {
    if (created) focusPageHeading()
  }, [created])
  const operation = app ? 'app-update' : 'app-create'
  const { form, formProps, fieldId, pending, problem } = useAccountForm<FormValues>({
    operation,
    id: operation,
    defaultValues: {
      publish: false,
      name: '',
      scope_profile: Boolean(app?.scopes.includes('profile:read')),
      scope_read: Boolean(app?.scopes.includes('logs:read')),
      scope_write: Boolean(app?.scopes.includes('logs:write')),
      server: '',
      redirect_uris: app?.redirect_uris.join('\n') ?? '',
      redirect_rows: [],
    },
    // Without JavaScript the URLs are a field's lines; once hydrated, each is a row.
    adopt: values => ({ ...values, redirect_rows: redirectRows(values.redirect_uris) }),
    nativeError: nativeError(search, operation),
    messageValues: { line: String(search.line ?? '') },
    reauthenticate: useLoginAgain(),
    body: values => ({
      id: app?.id ?? '',
      name: values.name,
      publish: values.publish ? 'on' : '',
      ...Object.fromEntries(permissions.map(([field]) => [field, values[field] ? 'on' : ''])),
      server: values.server,
      // Every row, blank ones too, so a refusal's line number is its row.
      redirect_uris: values.redirect_rows.join('\n'),
    }),
    // A refused redirect URL shows on its row; one the rows don't have, on the form.
    placeProblem: (problem, values) => {
      if (problem.field !== 'redirect_uris') return undefined
      const line = Number(/ on line (\d+)/.exec(problem.message)?.[1])
      if (!(line >= 1 && line <= values.redirect_rows.length)) return { form: { ...problem, message: `${problem.message} Nothing changed.` }, fields: {} }
      return { fields: { [`redirect_rows[${line - 1}]`]: `${problem.message.replace(/ on line \d+/, '')} Nothing changed.` } }
    },
    onSuccess: async (_, data) => {
      if (!app) {
        setCreated(data as IdentityOAuthAppCreated)
        // A list preloaded before the create must not leave the new app out. Nothing on this page reloads, so a
        // failed session read can't replace the one-time credentials.
        return router.clearCache()
      }
      await router.invalidate()
      await router.navigate({ to: '/apps/$id', params: { id: app.id }, search: { saved: 1 } })
    },
  })
  const values = useStore(form.store, state => state.values)
  const submitted = useStore(form.store, state => state.submissionAttempts > 0)
  if (created) return <AppDetails app={created.app} secret={created.client_secret} notice="App created" />

  const chosen = permissions.filter(([field]) => values[field]).map(([, scope]) => scope)
  const server = app ? app.has_secret : values.server === 'on'
  const changes = app ? changesOf(app, chosen, redirectUriList(values.redirect_rows)) : []
  if (values.publish) changes.push(['+', 'Publish app profile'])
  const name = app?.name ?? values.name.trim()
  return (
    <AppsPage title={app ? `Edit ${app.name}` : 'Create app'} back={app ? { href: `/apps/${app.id}`, label: app.name } : { href: appsHref, label: 'Apps' }}>
      <form.AppForm>
        <form.Form {...formProps} className="grid min-w-0 gap-6">
          <Surface elevation="floating" className="grid p-0 *:border-rule *:p-5 *:[&+*]:border-t max-sm:*:p-4">
            {app ? <input type="hidden" name="id" value={app.id} /> : (
              <div>
                <form.AppField name="name" validators={{ onChange: ({ value }) => appNameProblem(value), onSubmit: ({ value }) => appNameProblem(value) }}>
                  {field => <field.Input id={fieldId('name')} label="Name" required maxLength={200} autoFocus />}
                </form.AppField>
              </div>
            )}
            <div><fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
              <legend className="mb-2 p-0 font-semibold">Choose only the permissions your app needs.</legend>
              {permissions.map(([name, scope]) => (
                <form.AppField
                  key={name}
                  name={name}
                  // The first card carries the group's check, so a submit without any permission focuses it.
                  // Only an onChange check: it also runs on submit, and any listened change clears it.
                  validators={name === 'scope_profile' ? { onChange: noPermission, onChangeListenTo: ['scope_read', 'scope_write'] } : undefined}
                >
                  {field => <field.Checkbox id={fieldId(name)} variant="card" label={scope} description={<ScopeAccess scope={scope} missingRead={!values.scope_read} />} />}
                </form.AppField>
              ))}
            </fieldset></div>
            {app ? (
              <div className="grid gap-2">
                <h2 className="m-0 font-body text-body font-semibold">Client type</h2>
                <p className="m-0">{clientTypes[app.has_secret ? 'on' : ''].label}</p>
              </div>
            ) : (
              <div className="grid gap-2">
                <form.AppField name="server">
                  {field => <field.RadioGroup label="Client type" options={(['', 'on'] as const).map(value => ({ value, ...clientTypes[value] }))} />}
                </form.AppField>
                <p className="m-0 text-metadata text-muted">Same permissions, PKCE and refresh tokens for both.</p>
              </div>
            )}
            <div>
              {hydrated ? <RedirectUris form={form} formId={operation} server={server} submitted={submitted} /> : (
                <form.AppField name="redirect_uris">
                  {field => <field.TextArea id={fieldId('redirect_uris')} label="Redirect URLs" hint="One URL per line." rows={4} spellCheck={false} autoCapitalize="none" />}
                </form.AppField>
              )}
            </div>
            {app?.published ? null : (
              <div className="grid gap-3">
                <form.AppField name="publish">
                  {field => <field.Checkbox
                    id={fieldId('publish')}
                    label="Publish app profile"
                    hint={`The app’s name, review status, permissions and a link to your profile (${session.account?.display_name}) will be public until you delete the app.`}
                  />}
                </form.AppField>
                {values.publish && values.scope_write && name ? (
                  <p className="m-0 wrap-anywhere text-metadata text-muted">Submitted by <strong className="text-ink">{name}</strong></p>
                ) : null}
              </div>
            )}
          </Surface>
          <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
            {app && hydrated ? (
              <ul aria-label="Changes" aria-live="polite" className="m-0 grid list-none gap-0.5 p-0 text-metadata">
                {changes.map(([sign, change]) => <li key={change} className={sign === '+' ? 'text-success' : 'text-danger'}>{change}</li>)}
              </ul>
            ) : <span />}
            <div className="ms-auto flex flex-wrap items-center gap-x-5 gap-y-3 *:shrink-0">
              {app
                ? <Link to="/apps/$id" params={{ id: app.id }} activeOptions={{ exact: true }} className={buttonClassName({ variant: 'ghost' })}>Cancel</Link>
                : <Link to="/settings" search={{ tab: 'apps' }} className={buttonClassName({ variant: 'ghost' })}>Cancel</Link>}
              <Button
                type="submit"
                loading={pending}
                loadingLabel={app ? 'Saving' : 'Creating'}
                disabled={Boolean(app && hydrated && !changes.length)}
              >
                {app ? 'Save changes' : 'Create app'}
              </Button>
            </div>
          </div>
          <FormProblem problem={problem} />
        </form.Form>
      </form.AppForm>
    </AppsPage>
  )
}
