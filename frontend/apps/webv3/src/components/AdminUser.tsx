import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { Button, DescriptionList, EmptyState, PageHeader, SectionHeading, StatusTag, Surface, buttonClassName, type StatusTagTone } from 'paper-ui'
import { userQuery, type UserRole } from '../lib/admin-users'
import { formatDate } from '../lib/format'
import { stringifySearch } from '../lib/search'
import { AdminDetail } from './AdminListDetail'
import { AccessSection, DangerZoneSection } from './AdminUserActions'
import { Avatar } from './Avatar'
import { AppLink, renderLink } from './router-link'

export const roleTags: Record<UserRole, { label: string; tone: StatusTagTone }> = {
  admin: { label: 'Admin', tone: 'information' },
  banned: { label: 'Banned', tone: 'danger' },
  user: { label: 'User', tone: 'neutral' },
}

const route = getRouteApi('/admin/users')

/** One account: its profile, with its ban and deletion in the inspector. Below `lg` it links back to the list. */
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
      inspector={<>
        <AccessSection key={`access-${account.id}`} user={account} />
        <DangerZoneSection key={`delete-${account.id}`} user={account} />
      </>}
    >
      <PageHeader
        title={<><Avatar userId={account.id} name={account.displayName || account.email} size="nav" className="me-3" />{name}</>}
        status={<StatusTag tone={roleTags[account.role].tone}>{roleTags[account.role].label}</StatusTag>}
        lead={<span className="wrap-anywhere">{account.email}</span>}
        backLink={backLink}
        renderLink={renderLink}
        classNames={{ back: 'lg:hidden' }}
      />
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
