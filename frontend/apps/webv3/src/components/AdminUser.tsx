import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Outlet, useRouterState } from '@tanstack/react-router'
import { Button, EmptyState, PageHeader, StatusTag, buttonClassName, cn, type StatusTagTone } from 'paper-ui'
import { userContestsQuery, userLogsQuery, userQuery, type UserAccount, type UserRole } from '../lib/admin-users'
import { formatDate } from '../lib/format'
import { stringifySearch } from '../lib/search'
import { AdminDetail, InspectorRow } from './AdminListDetail'
import { AccessRow, DeleteAccountAction, DisplayNameRow, IdRow } from './AdminUserActions'
import { Avatar } from './Avatar'
import { AppLink, renderLink } from './router-link'

export const roleTags: Record<UserRole, { label: string; tone: StatusTagTone }> = {
  admin: { label: 'Admin', tone: 'information' },
  banned: { label: 'Banned', tone: 'danger' },
  user: { label: 'User', tone: 'neutral' },
}

const route = getRouteApi('/admin/users')

/** The user's tabs, each a child route at its `path` under `/admin/users/<id>`; `/admin/users/<id>` opens Contests. */
const userTabs = [
  { id: 'contests', label: 'Contests', path: '/contests' },
  { id: 'logs', label: 'Logs', path: '/logs' },
  { id: 'sign-ins', label: 'Sign-ins', path: '/sign-ins' },
  { id: 'audit', label: 'Audit log', path: '/audit' },
]

/**
 * One account: its header and tabs above the open tab, with its details, rename and access in the inspector and its
 * deletion at the inspector's foot. A deleted account is read-only: an inspector with what the deletion kept, and Logs
 * and Contests only when the deletion kept some or the tab is open. Below `lg` it links back to the list. Every link
 * keeps the list's search and page.
 */
export function AdminUser({ id }: { id: string }) {
  const { q, page } = route.useSearch()
  const pathname = useRouterState({ select: state => state.location.pathname.replace(/\/$/, '') })
  const user = useQuery(userQuery(id))
  const deleted = user.data?.kind === 'found' && user.data.data.state === 'deleted'
  const logs = useQuery({ ...userLogsQuery(id, 1), enabled: deleted })
  const contests = useQuery({ ...userContestsQuery(id, 'participating', 1), enabled: deleted })
  const listSearch = stringifySearch({ ...(q ? { q } : {}), ...(page ? { page } : {}) })
  const backLink = { href: `/admin/users${listSearch}`, label: 'Users' }

  if (!user.data) return null
  if (user.data.kind !== 'found') {
    const missing = user.data.kind === 'not-found'
    return (
      <AdminDetail label="User sections">
        <EmptyState
          headingLevel={1}
          title={missing ? 'User not found' : 'This user couldn’t be loaded'}
          description={missing ? 'The account doesn’t exist.' : 'Try loading it again.'}
          actions={<>
            {missing ? null : <Button loading={user.isFetching} onClick={() => void user.refetch()}>Try again</Button>}
            <AppLink href={backLink.href} className={buttonClassName({ variant: 'outline' })}>Back to users</AppLink>
          </>}
        />
      </AdminDetail>
    )
  }

  const account = user.data.data
  const base = `/admin/users/${id}`
  const kept: Partial<Record<string, boolean>> = {
    logs: logs.data?.ok === true && logs.data.data.total > 0,
    contests: contests.data?.ok === true && contests.data.data.counts.participating + contests.data.data.counts.organizing > 0,
  }
  // The hrefs carry the list's search, so Tabbar can't match them against the path itself.
  const tabs = userTabs.map(tab => ({
    id: tab.id,
    label: tab.label,
    href: `${base}${tab.path}${listSearch}`,
    current: pathname === `${base}${tab.path}`,
  })).filter(tab => account.state === 'active' || tab.current || kept[tab.id] !== false)
  return (
    <AdminDetail
      label="User sections"
      header={<UserHeader account={account} backLink={backLink} />}
      tabs={tabs}
      inspector={account.state === 'active'
        ? {
          label: 'Account',
          rows: <>
            <DisplayNameRow key={`name-${account.id}`} user={account} />
            <InspectorRow label="Email"><p className="m-0 wrap-anywhere">{account.email}</p></InspectorRow>
            <InspectorRow label="Created"><p className="m-0">{formatDate(account.createdOn)}</p></InspectorRow>
            <IdRow key={`id-${account.id}`} id={account.id} />
            <AccessRow key={account.id} user={account} />
          </>,
          foot: <DeleteAccountAction key={account.id} user={account} />,
        }
        : {
          label: 'Account',
          rows: <>
            <InspectorRow label="Display name"><p className="m-0 font-semibold">{account.displayName}</p></InspectorRow>
            <InspectorRow label="Deleted"><p className="m-0">{formatDate(account.deletedOn)}</p></InspectorRow>
            <IdRow key={`id-${account.id}`} id={account.id} />
          </>,
        }}
    >
      <Outlet />
    </AdminDetail>
  )
}

function UserHeader({ account, backLink }: { account: UserAccount; backLink: { href: string; label: string } }) {
  // The avatar comes last so the heading leads; the grid puts it before the name and email, centred on both.
  return (
    <PageHeader
      title={account.displayName || 'No name'}
      status={account.state === 'deleted' ? <StatusTag>Deleted</StatusTag> : (
        <span
          className={cn(
            'text-metadata font-semibold',
            account.role === 'user' && 'text-muted',
            account.role === 'admin' && 'text-information',
            account.role === 'banned' && 'text-danger',
          )}
        >
          {roleTags[account.role].label}
        </span>
      )}
      lead={account.state === 'deleted'
        ? `Deleted on ${formatDate(account.deletedOn)}`
        : <span className="wrap-anywhere">{account.email}</span>}
      backLink={backLink}
      renderLink={renderLink}
      classNames={{
        back: 'lg:hidden',
        text: 'grid grid-cols-icon-content items-center gap-x-4 gap-y-0.5',
        heading: 'col-start-2 my-0 items-baseline gap-x-3 gap-y-0',
        title: 'text-section leading-section tracking-section',
        status: 'my-0',
        lead: 'col-start-2 text-sm leading-metadata',
      }}
    >
      <Avatar userId={account.id} name={account.state === 'deleted' ? account.displayName : account.displayName || account.email} size="lg" className="col-start-1 row-span-2 row-start-1 size-14" />
    </PageHeader>
  )
}
