import { useQuery } from '@tanstack/react-query'
import { useStore } from '@tanstack/react-form'
import { Outlet, getRouteApi, useMatch, useNavigate, useRouter } from '@tanstack/react-router'
import type { ImmersionLanguage } from 'api-client'
import { Button, EmptyState, buttonClassName, cn, usePaperForm } from 'paper-ui'
import { MagnifyingGlassIcon, PlusIcon, XMarkIcon, iconClassName } from 'paper-ui/icons'
import { useEffect, useRef, useState } from 'react'
import { languageHref, languagesQuery } from '../lib/admin-languages'
import { stringifySearch } from '../lib/search'
import { AdminListDetail } from './AdminListDetail'
import { AppLink } from './router-link'

const route = getRouteApi('/admin/languages')

const matches = (language: ImmersionLanguage, query: string) =>
  !query || language.name.toLowerCase().includes(query) || language.code.toLowerCase().includes(query)

/** The languages learners can log, searchable by name or code, beside the open one or the new-language form. */
export function AdminLanguages() {
  const selected = useMatch({ from: '/admin/languages/$code', shouldThrow: false })?.params.code
  const adding = useMatch({ from: '/admin/languages/new-language', shouldThrow: false }) !== undefined

  return (
    <AdminListDetail open={selected !== undefined || adding} list={<LanguageList selected={selected} adding={adding} />}>
      <Outlet />
    </AdminListDetail>
  )
}

/**
 * The list filters as the search changes and keeps the search in the address, replacing it, so a reload or a
 * language's back link returns to the same list.
 */
function LanguageList({ selected, adding }: { selected: string | undefined; adding: boolean }) {
  const { q = '' } = route.useSearch()
  const navigate = useNavigate()
  const router = useRouter()
  const languages = useQuery(languagesQuery())
  const input = useRef<HTMLInputElement | null>(null)
  // Stays the first search read, so a search the address catches up with never resets the field.
  const [defaultValues] = useState(() => ({ q }))
  const form = usePaperForm({ defaultValues })
  const search = useStore(form.store, state => state.values.q)
  // Typing replaces the address's search, which lags the field; any other navigation sets the search.
  const navigated = useRef(false)
  // oxlint-disable-next-line paper/no-effect -- The history tells a search typing wrote from one a navigation set.
  useEffect(() => router.history.subscribe(({ action }) => {
    navigated.current = action.type !== 'REPLACE'
  }), [router])
  // oxlint-disable-next-line paper/no-effect -- A navigation's search fills the field.
  useEffect(() => {
    if (navigated.current && form.getFieldValue('q').trim() !== q) form.setFieldValue('q', q, { dontRunListeners: true })
  }, [form, q])
  const query = search.trim().toLowerCase()
  const shown = languages.data?.ok ? languages.data.data.filter(language => matches(language, query)) : []
  // The list's title is the page's while no language is open.
  const Heading = selected !== undefined || adding ? 'h2' : 'h1'

  return (
    <section aria-labelledby="admin-languages-title" className="grid min-w-0 content-start gap-5 px-gutter py-frame-top lg:px-4 lg:py-5">
      <div className="flex items-center justify-between gap-inline">
        <Heading id="admin-languages-title" className="m-0 font-display text-section font-bold leading-section">Languages</Heading>
        <AppLink
          className={buttonClassName({ className: 'shrink-0' })}
          aria-label="Add language"
          href={`/admin/languages/new-language${stringifySearch(q ? { q } : {})}`}
        >
          <PlusIcon className={iconClassName()} />Add
        </AppLink>
      </div>
      <form.AppForm>
        <form.Form role="search" aria-label="Languages">
          <form.AppField
            name="q"
            listeners={{
              onChange: ({ value }) =>
                void navigate({ to: '.', search: value.trim() ? { q: value.trim() } : {}, replace: true, resetScroll: false }),
            }}
          >
            {field => (
              <field.Input
                ref={input}
                label="Name or code"
                labelVisibility="screen-reader"
                placeholder="Name or code"
                type="search"
                icon={<MagnifyingGlassIcon className={iconClassName('compact')} />}
                action={field.state.value ? {
                  label: 'Clear search',
                  icon: <XMarkIcon className={iconClassName('compact')} aria-hidden="true" />,
                  onClick: () => {
                    field.handleChange('')
                    input.current?.focus()
                  },
                } : undefined}
              />
            )}
          </form.AppField>
        </form.Form>
      </form.AppForm>
      {languages.data?.ok === false ? (
        <EmptyState
          headingLevel={2}
          variant="plain"
          title="Languages couldn’t be loaded"
          description="Try loading them again."
          actions={<Button loading={languages.isFetching} onClick={() => void languages.refetch()}>Try again</Button>}
        />
      ) : languages.data ? (<>
        {adding || shown.length ? <ul aria-label={query ? `Languages matching “${search.trim()}”` : 'Languages'} className="-mx-2 m-0 grid list-none gap-1 p-0">
          {adding ? (
            <li className="bg-action-soft px-2 py-2 text-sm italic text-muted">New language</li>
          ) : null}
          {shown.map(language => (
            <li key={language.code}>
              <AppLink
                href={languageHref(language.code, search.trim())}
                aria-current={language.code === selected ? 'page' : undefined}
                className={cn(
                  'flex items-baseline justify-between gap-3 px-2 py-2 text-ink no-underline',
                  'not-aria-[current=page]:hover:bg-raised aria-[current=page]:bg-action-soft',
                )}
              >
                <span className="min-w-0 truncate text-sm font-semibold">{language.name}</span>
                <span className="shrink-0 font-mono text-metadata text-muted">{language.code}</span>
              </AppLink>
            </li>
          ))}
        </ul> : null}
        {shown.length === 0 ? <p className="m-0 text-sm text-muted">{query ? 'No languages match this search.' : 'No languages yet.'}</p> : null}
      </>) : null}
    </section>
  )
}
