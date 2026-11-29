import { useQuery } from '@tanstack/react-query'
import { Navigate, getRouteApi, useNavigate } from '@tanstack/react-router'
import { useStore } from '@tanstack/react-form'
import { ActionMenu, Button, EmptyState, PageHeader, Pagination, StatusTag, Table, buttonClassName, usePaperForm, type StatusTagTone } from 'paper-ui'
import { useState } from 'react'
import { usersPageSize, usersQuery, type AdminUser, type UserRole } from '../lib/admin-users'
import { formatDate } from '../lib/format'
import { stringifySearch } from '../lib/search'
import { DeleteAccountDialog, RoleChangeDialog } from './AdminUserDialogs'
import { AppLink, renderLink } from './router-link'

const route = getRouteApi('/admin/users')

/** Table cells: centred beside controls, wrapping long values, and columns that only fit from `sm` up. */
const cell = { middle: 'align-middle', wrap: 'align-middle wrap-anywhere', wide: 'align-middle max-sm:hidden' }

const roleTags: Record<UserRole, { label: string; tone: StatusTagTone }> = {
  admin: { label: 'Admin', tone: 'information' },
  banned: { label: 'Banned', tone: 'danger' },
  user: { label: 'User', tone: 'neutral' },
}

/** The dialog a row's actions opened, for the account it names. */
type OpenDialog = { kind: 'role'; user: AdminUser } | { kind: 'delete'; user: AdminUser } | null

/** Every account, searchable by name or email, with a ban toggle and account deletion for each. */
export function AdminUsers() {
  const { q = '', page = 1 } = route.useSearch()
  const users = useQuery(usersQuery(q, page))
  const [dialog, setDialog] = useState<OpenDialog>(null)
  const close = () => setDialog(null)
  const pages = users.data?.ok ? Math.ceil(users.data.data.total / usersPageSize) : 0
  const search = (target: number) => ({ ...(q ? { q } : {}), page: target })

  // A page past the end, such as after deleting the last account on the last page, moves to the last page there is,
  // once any open dialog has closed, so a filed deletion's confirmation stays on screen.
  const pastEnd = users.data?.ok === true && page > Math.max(1, pages)

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader title="Users" className="mb-0" />
      <SearchForm key={q} query={q} />
      {users.data?.ok === false ? (
        <EmptyState
          headingLevel={2}
          title="Users couldn’t be loaded"
          description="Try loading them again."
          actions={<Button loading={users.isFetching} onClick={() => void users.refetch()}>Try again</Button>}
        />
      ) : users.data ? (
        <>
          <Table
            caption={q ? `Users matching “${q}”` : 'Users'}
            captionVisibility="screen-reader"
            rows={users.data.data.users}
            getRowKey={user => user.id}
            emptyMessage={q ? 'No users match this search.' : 'No users yet.'}
            minWidth="0"
            className="border border-rule bg-paper"
            tableClassName="border-y-0 [&_tbody_tr:last-child>*]:border-b-0"
            columns={[
              { id: 'name', header: 'Display name', rowHeader: true, cellClassName: cell.wrap, cell: user => user.displayName || 'No name' },
              { id: 'email', header: 'Email', headerClassName: cell.wide, cellClassName: `${cell.wide} ${cell.wrap}`, cell: user => user.email },
              { id: 'role', header: 'Role', cellClassName: cell.middle, cell: user => <StatusTag tone={roleTags[user.role].tone}>{roleTags[user.role].label}</StatusTag> },
              { id: 'created', header: 'Created', headerClassName: cell.wide, cellClassName: cell.wide, cell: user => formatDate(user.createdOn) },
              { id: 'actions', header: 'Actions', align: 'end', cellClassName: cell.middle, cell: user => <UserActions user={user} open={setDialog} /> },
            ]}
          />
          {pastEnd && !dialog ? <Navigate to="/admin/users" search={search(Math.max(1, pages))} replace /> : null}
          {pages > 1 && !pastEnd ? (
            <Pagination
              label="User pages"
              totalPages={pages}
              currentPage={page}
              getHref={target => `/admin/users${stringifySearch(search(target))}`}
              renderLink={renderLink}
              classNames={{ list: 'flex-wrap' }}
            />
          ) : null}
        </>
      ) : null}
      {dialog?.kind === 'role' ? <RoleChangeDialog user={dialog.user} onClose={close} /> : null}
      {dialog?.kind === 'delete' ? <DeleteAccountDialog user={dialog.user} onClose={close} /> : null}
    </div>
  )
}

function SearchForm({ query }: { query: string }) {
  const navigate = useNavigate()
  const form = usePaperForm({
    defaultValues: { q: query },
    onSubmit: ({ value }) => navigate({ to: '/admin/users', search: value.q.trim() ? { q: value.q.trim() } : {} }),
  })
  const pending = useStore(form.store, state => state.isSubmitting)

  return (
    <form.AppForm>
      <form.Form role="search" aria-label="Users" className="flex flex-wrap items-end gap-inline">
        <form.AppField name="q">
          {field => <field.Input label="Name or email" type="search" className="min-w-0 max-w-filter-search-max flex-1" />}
        </form.AppField>
        <Button type="submit" variant="outline" disabled={pending}>Search</Button>
        {query ? <AppLink className={buttonClassName({ variant: 'ghost' })} href="/admin/users">Clear</AppLink> : null}
      </form.Form>
    </form.AppForm>
  )
}

/** A row's actions. Administrators are never banned here, and their accounts can't be deleted until they lose the role. */
function UserActions({ user, open }: { user: AdminUser; open: (dialog: OpenDialog) => void }) {
  return (
    <ActionMenu
      label={`Actions for ${user.displayName || user.email}`}
      iconOnly
      triggerVariant="ghost"
      items={[
        ...(user.role === 'admin' ? [] : [{
          id: 'role',
          label: user.role === 'banned' ? 'Unban user' : 'Ban user',
          destructive: user.role !== 'banned',
          onSelect: () => open({ kind: 'role', user }),
        }]),
        { id: 'delete', label: 'Delete account', destructive: true, disabled: user.role === 'admin', onSelect: () => open({ kind: 'delete', user }) },
      ]}
    />
  )
}
