import { useQuery } from '@tanstack/react-query'
import { Navigate, Outlet, getRouteApi, useMatch, useNavigate, useRouterState } from '@tanstack/react-router'
import { Button, EmptyState, Pagination, StatusTag, cn, usePaperForm } from 'paper-ui'
import { MagnifyingGlassIcon, XMarkIcon, iconClassName } from 'paper-ui/icons'
import { useRef } from 'react'
import { usersPageSize, usersQuery, type AdminUser } from '../lib/admin-users'
import { numberFormat } from '../lib/format'
import { stringifySearch } from '../lib/search'
import { AdminListDetail } from './AdminListDetail'
import { roleTags } from './AdminUser'
import { Avatar } from './Avatar'
import { AppLink, renderLink } from './router-link'

const route = getRouteApi('/admin/users')

/** Every account, searchable by name or email, beside the open one. The search and page carry over to each user. */
export function AdminUsers() {
  const selected = useMatch({ from: '/admin/users/$id', shouldThrow: false })?.params.id

  return (
    <AdminListDetail open={selected !== undefined} list={<UserList selected={selected} />}>
      <Outlet />
    </AdminListDetail>
  )
}

function UserList({ selected }: { selected: string | undefined }) {
  const { q = '', page = 1 } = route.useSearch()
  const path = useRouterState({ select: state => state.location.pathname })
  const users = useQuery(usersQuery(q, page))
  const refocusSearch = useRef(false)
  const pages = users.data?.ok ? Math.ceil(users.data.data.total / usersPageSize) : 0
  const search = (target: number) => ({ ...(q ? { q } : {}), page: target })
  // The list's title is the page's while no user is open.
  const Heading = selected ? 'h2' : 'h1'

  // A page past the end, such as after deleting the last account on the last page, moves to the last page there is.
  const pastEnd = users.data?.ok === true && page > Math.max(1, pages)

  return (
    <section aria-labelledby="admin-users-title" className="grid min-w-0 content-start gap-5 px-gutter py-frame-top lg:px-4 lg:py-5">
      <div className="flex items-baseline justify-between gap-inline">
        <Heading id="admin-users-title" className="m-0 font-display text-section font-bold leading-section">Users</Heading>
        {users.data?.ok ? <span className="text-metadata text-muted">{numberFormat.format(users.data.data.total)} total</span> : null}
      </div>
      <SearchForm key={q} query={q} path={path} refocus={refocusSearch} />
      {users.data?.ok === false ? (
        <EmptyState
          headingLevel={2}
          variant="plain"
          title="Users couldn’t be loaded"
          actions={<Button loading={users.isFetching} onClick={() => void users.refetch()}>Try again</Button>}
        />
      ) : users.data ? (
        <>
          {users.data.data.users.length === 0 ? (
            <p className="m-0 text-sm text-muted">{q ? 'No users match this search.' : 'No users yet.'}</p>
          ) : (
            <ul aria-label={q ? `Users matching “${q}”` : 'Users'} className="-mx-2 m-0 grid list-none gap-1 p-0">
              {users.data.data.users.map(user => (
                <li key={user.id}>
                  <UserRow user={user} current={user.id === selected} href={`/admin/users/${user.id}${stringifySearch(search(page))}`} />
                </li>
              ))}
            </ul>
          )}
          {pastEnd ? <Navigate to="." search={search(Math.max(1, pages))} replace /> : null}
          {pages > 1 && !pastEnd ? (
            <Pagination
              label="User pages"
              totalPages={pages}
              currentPage={page}
              getHref={target => `${path}${stringifySearch(search(target))}`}
              renderLink={renderLink}
              compact
            />
          ) : null}
        </>
      ) : null}
    </section>
  )
}

/** A user in the list: their avatar, name and email, and their role when it isn't an ordinary one. */
function UserRow({ user, current, href }: { user: AdminUser; current: boolean; href: string }) {
  const name = user.displayName || 'No name'
  return (
    <AppLink
      href={href}
      aria-current={current ? 'page' : undefined}
      className={cn(
        'grid grid-cols-icon-content-end items-center gap-3 px-2 py-2 text-ink no-underline',
        'not-aria-[current=page]:hover:bg-raised aria-[current=page]:bg-action-soft',
      )}
    >
      <Avatar userId={user.id} name={user.displayName || user.email} size="nav" />
      <span className="grid min-w-0">
        <span className="truncate text-sm font-semibold">{name}</span>
        <span className="truncate text-metadata text-muted">{user.email}</span>
      </span>
      {user.role === 'user' ? null : <StatusTag tone={roleTags[user.role].tone}>{roleTags[user.role].label}</StatusTag>}
    </AppLink>
  )
}

/**
 * One search field: Enter searches, and its clear button empties it and drops the search. A new search remounts the
 * form with its value, so `refocus` carries focus from the cleared field to the new one.
 */
function SearchForm({ query, path, refocus }: { query: string; path: string; refocus: { current: boolean } }) {
  const navigate = useNavigate()
  const input = useRef<HTMLInputElement | null>(null)
  const searchFor = (value: string) => navigate({ to: path, search: value.trim() ? { q: value.trim() } : {} })
  const form = usePaperForm({ defaultValues: { q: query }, onSubmit: ({ value }) => searchFor(value.q) })

  return (
    <form.AppForm>
      <form.Form role="search" aria-label="Users">
        <form.AppField name="q">
          {field => (
            <field.Input
              ref={node => {
                input.current = node
                // The cleared field, still focused, re-renders before the new one mounts; leave the flag for the new one.
                if (node && refocus.current && node !== node.ownerDocument.activeElement) {
                  refocus.current = false
                  node.focus()
                }
              }}
              label="Name or email"
              labelVisibility="screen-reader"
              placeholder="Name or email"
              type="search"
              icon={<MagnifyingGlassIcon className={iconClassName('compact')} />}
              action={field.state.value ? {
                label: 'Clear search',
                icon: <XMarkIcon className={iconClassName('compact')} aria-hidden="true" />,
                onClick: () => {
                  field.handleChange('')
                  input.current?.focus()
                  refocus.current = query !== ''
                  if (query) void searchFor('')
                },
              } : undefined}
            />
          )}
        </form.AppField>
      </form.Form>
    </form.AppForm>
  )
}
