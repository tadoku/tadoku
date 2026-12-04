import { useQuery } from '@tanstack/react-query'
import { Navigate, Outlet, getRouteApi, useMatch, useNavigate, useRouterState } from '@tanstack/react-router'
import { useStore } from '@tanstack/react-form'
import { Button, EmptyState, Pagination, StatusTag, buttonClassName, cn, usePaperForm } from 'paper-ui'
import { usersPageSize, usersQuery, type AdminUser } from '../lib/admin-users'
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
        {users.data?.ok ? <span className="text-metadata text-muted">{users.data.data.total.toLocaleString('en')} total</span> : null}
      </div>
      <SearchForm key={q} query={q} path={path} />
      {users.data?.ok === false ? (
        <EmptyState
          headingLevel={2}
          variant="plain"
          title="Users couldn’t be loaded"
          description="Try loading them again."
          actions={<Button loading={users.isFetching} onClick={() => void users.refetch()}>Try again</Button>}
        />
      ) : users.data ? (
        <>
          {users.data.data.users.length === 0 ? (
            <p className="m-0 text-sm text-muted">{q ? 'No users match this search.' : 'No users yet.'}</p>
          ) : (
            <ul aria-label={q ? `Users matching “${q}”` : 'Users'} className="m-0 grid list-none gap-1 p-0 lg:-mx-2">
              {users.data.data.users.map(user => (
                <li key={user.id}>
                  <UserRow user={user} current={user.id === selected} href={`/admin/users/${user.id}${stringifySearch(search(page))}`} />
                </li>
              ))}
            </ul>
          )}
          {pastEnd ? <Navigate to="/admin/users" search={search(Math.max(1, pages))} replace /> : null}
          {pages > 1 && !pastEnd ? (
            <Pagination
              label="User pages"
              totalPages={pages}
              currentPage={page}
              getHref={target => `${path}${stringifySearch(search(target))}`}
              renderLink={renderLink}
              classNames={{ list: 'flex-wrap' }}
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
        'not-aria-[current=page]:hover:bg-raised aria-[current=page]:bg-action-soft aria-[current=page]:shadow-current-bar-start',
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

function SearchForm({ query, path }: { query: string; path: string }) {
  const navigate = useNavigate()
  const form = usePaperForm({
    defaultValues: { q: query },
    onSubmit: ({ value }) => navigate({ to: path, search: value.q.trim() ? { q: value.q.trim() } : {} }),
  })
  const pending = useStore(form.store, state => state.isSubmitting)

  return (
    <form.AppForm>
      <form.Form role="search" aria-label="Users" className="flex flex-wrap items-end gap-inline">
        <form.AppField name="q">
          {field => <field.Input label="Name or email" type="search" className="min-w-0 flex-1" />}
        </form.AppField>
        <Button type="submit" variant="outline" disabled={pending}>Search</Button>
        {query ? <AppLink className={buttonClassName({ variant: 'ghost' })} href={path}>Clear</AppLink> : null}
      </form.Form>
    </form.AppForm>
  )
}
