import { useQuery } from '@tanstack/react-query'
import { Tabbar, typography } from 'paper-ui'
import { ArrowDownTrayIcon, iconClassName } from 'paper-ui/icons'
import type { ImmersionUserProfile } from 'api-client'
import { Avatar } from './Avatar'
import { renderLink } from './router-link'
import { useLinks } from '../lib/links'
import { recentLogsQuery } from '../lib/profile'

/** A profile's identity and its views. Only the profile's own account sees the export, which holds every log it has, once it has one. */
export function ProfileHeader({ profile, owner, view, overviewHref }: {
  profile: ImmersionUserProfile
  owner: boolean
  view: 'overview' | 'activity'
  overviewHref: string
}) {
  const links = useLinks()
  const { data: logs, isPending, isSuccess } = useQuery({ ...recentLogsQuery(profile.id), enabled: owner })
  const nothingToExport = isSuccess && logs.ok && logs.data.total_size === 0

  return (
    <>
      <header className="mb-5 mt-1 flex flex-wrap items-center justify-between gap-4 max-md:items-start">
        <div className="flex min-w-0 items-center gap-5">
          <Avatar userId={profile.id} name={profile.display_name} size="lg" className="max-sm:hidden" />
          <div className="min-w-0">
            <h1 className={typography({ role: 'page', className: 'mb-2 mt-0 wrap-anywhere' })}>{profile.display_name}</h1>
          </div>
        </div>
        {owner && !isPending && !nothingToExport ? (
          <p className="m-0 flex items-center gap-1.5 text-sm text-muted max-md:basis-full">
            <ArrowDownTrayIcon className={iconClassName('compact')} aria-hidden="true" />
            Export logs: <a className="inline-block px-1 py-2 text-link hover:text-link-hover pointer-coarse:min-w-target pointer-coarse:py-2.5" href={links.logExport('csv')} aria-label="Download CSV">CSV</a><a className="inline-block px-1 py-2 text-link hover:text-link-hover pointer-coarse:min-w-target pointer-coarse:py-2.5" href={links.logExport('json')} aria-label="Download JSON">JSON</a>
          </p>
        ) : null}
      </header>
      <Tabbar
        label="Profile views"
        renderLink={renderLink}
        links={[
          { id: 'overview', label: 'Overview', href: overviewHref, current: view === 'overview' },
          { id: 'activity', label: 'Activity', href: links.profileUpdates(profile.id), current: view === 'activity' },
        ]}
      />
    </>
  )
}
