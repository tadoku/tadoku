import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { Button, DescriptionList, EmptyState, PageHeader, SectionHeading, Surface, buttonClassName, cn, type StatusTagTone } from 'paper-ui'
import { userQuery, type UserRole } from '../lib/admin-users'
import { formatDate } from '../lib/format'
import { stringifySearch } from '../lib/search'
import { AdminDetail } from './AdminListDetail'
import { AccessRow, DeleteAccountAction } from './AdminUserActions'
import { Avatar } from './Avatar'
import { AppLink, renderLink } from './router-link'

export const roleTags: Record<UserRole, { label: string; tone: StatusTagTone }> = {
  admin: { label: 'Admin', tone: 'information' },
  banned: { label: 'Banned', tone: 'danger' },
  user: { label: 'User', tone: 'neutral' },
}

const route = getRouteApi('/admin/users')

/** One account: its profile, with its access in the inspector and its deletion at the inspector's foot. Below `lg` it links back to the list. */
export function AdminUser({ id }: { id: string }) {
  const { q, page } = route.useSearch()
  const user = useQuery(userQuery(id))
  const backLink = { href: `/admin/users${stringifySearch({ ...(q ? { q } : {}), ...(page ? { page } : {}) })}`, label: 'Users' }

  if (!user.data) return null
  if (user.data.kind !== 'found') {
    const missing = user.data.kind === 'not-found'
    return (
      <AdminDetail label="User sections">
        <EmptyState
          headingLevel={1}
          title={missing ? 'User not found' : 'This user couldn’t be loaded'}
          description={missing ? 'The account doesn’t exist, or its deletion has completed.' : 'Try loading it again.'}
          actions={<>
            {missing ? null : <Button loading={user.isFetching} onClick={() => void user.refetch()}>Try again</Button>}
            <AppLink href={backLink.href} className={buttonClassName({ variant: 'outline' })}>Back to users</AppLink>
          </>}
        />
      </AdminDetail>
    )
  }

  const account = user.data.data
  const name = account.displayName || 'No name'
  return (
    <AdminDetail
      label="User sections"
      inspector={{ label: 'Account', rows: <AccessRow key={account.id} user={account} />, foot: <DeleteAccountAction key={account.id} user={account} /> }}
    >
      {/* The avatar comes last so the heading leads; the grid puts it before the name and email, centred on both. */}
      <PageHeader
        title={name}
        status={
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
        }
        lead={<span className="wrap-anywhere">{account.email}</span>}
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
        <Avatar userId={account.id} name={account.displayName || account.email} size="lg" className="col-start-1 row-span-2 row-start-1 size-14" />
      </PageHeader>
      <Surface as="section" aria-labelledby="admin-user-profile" className="p-record-inset">
        <SectionHeading level={2} id="admin-user-profile" title="Profile" />
        <DescriptionList
          layout="inline"
          items={[
            { label: 'Display name', value: name },
            { label: 'Email', value: account.email },
            { label: 'Created', value: formatDate(account.createdOn) },
            { label: 'Role', value: roleTags[account.role].label },
            { label: 'ID', value: <code>{account.id}</code> },
          ]}
        />
      </Surface>
    </AdminDetail>
  )
}
