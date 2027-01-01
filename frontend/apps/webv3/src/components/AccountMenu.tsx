import { useHydrated, useNavigate, useRouterState } from '@tanstack/react-router'
import { ActionMenu, buttonClassName, cn, surface } from 'paper-ui'
import {
  ArrowRightStartOnRectangleIcon,
  Cog6ToothIcon,
  HomeIcon,
  ShieldCheckIcon,
  UserIcon,
  iconClassName,
} from 'paper-ui/icons'
import { useAccountUrls, type Viewer } from '../lib/session'
import { useLinks } from '../lib/links'
import { Avatar } from './Avatar'

/** The ID of the form Log out submits; render `LogoutForm` once per shell. */
export const logoutFormId = 'app-logout'

/** The hidden form every Log out control submits, for an account that can log out. */
export function LogoutForm({ viewer }: { viewer: Viewer | undefined }) {
  return viewer && 'userId' in viewer ? <form id={logoutFormId} method="post" action="/logout" hidden /> : null
}

export type SignedIn = Extract<Viewer, { status: 'signed-in' }>

/**
 * The account's destinations, in order: profile, admin for administrators, then account settings. Inside
 * admin and moderation, Home takes Admin's place.
 */
export function useAccountLinks(viewer: SignedIn) {
  const links = useLinks()
  const { settings } = useAccountUrls()
  const inWorkspace = useRouterState({ select: state => state.matches.some(match =>
    match.routeId === '/admin' || match.routeId === '/contests/$id/moderation') })
  return [
    { id: 'profile', label: 'Profile', href: links.profile(viewer.userId), icon: <UserIcon className={iconClassName('compact')} /> },
    ...(inWorkspace
      ? [{ id: 'home', label: 'Home', href: links.home, icon: <HomeIcon className={iconClassName('compact')} /> }]
      : viewer.role === 'admin'
        ? [{ id: 'admin', label: 'Admin', href: links.admin, icon: <ShieldCheckIcon className={iconClassName('compact')} /> }]
        : []),
    { id: 'settings', label: 'Account settings', href: settings, icon: <Cog6ToothIcon className={iconClassName('compact')} /> },
  ]
}

const logOut = () => (document.getElementById(logoutFormId) as HTMLFormElement).requestSubmit()

/** The avatar menu. Pass `className` to hide it where another control offers the account's pages, such as a mobile menu. */
export function AccountMenu({ viewer, className }: { viewer: SignedIn; className?: string }) {
  const hydrated = useHydrated()
  return (
    <span className={cn('flex', className)}>
      {hydrated ? <AccountMenuOpen viewer={viewer} /> : <AccountMenuFallback viewer={viewer} />}
    </span>
  )
}

/** The account menu in server HTML: a disclosure that opens without JavaScript, until the page hydrates. */
function AccountMenuFallback({ viewer }: { viewer: SignedIn }) {
  return (
    <details className="group/account-disclosure relative">
      <summary
        className={buttonClassName({ variant: 'link', className: 'group/account-trigger w-target min-h-target min-w-target shrink-0 list-none p-0 no-underline [&::-webkit-details-marker]:hidden' })}
        aria-label={viewer.displayName}
        title={viewer.displayName}
      >
        <span className="grid size-8 place-items-center" aria-hidden="true"><Avatar userId={viewer.userId} name={viewer.displayName} size="nav" className="group-hover/account-trigger:border-rule-strong group-open/account-disclosure:border-rule-strong" /></span>
      </summary>
      <div className={cn(surface({ tone: 'overlay', elevation: 'floating' }), 'absolute end-0 top-full z-menu grid min-w-menu py-1.5')}>
        {useAccountLinks(viewer).map(link => <a key={link.id} className="flex min-h-control w-full cursor-pointer select-none items-center gap-inline border-0 bg-transparent px-field-x py-field-y text-start text-ink no-underline hover:bg-neutral-hover" href={link.href}>{link.label}</a>)}
        {/* oxlint-disable-next-line paper/button-recipe -- A row of the no-JS account menu, styled like the links above it. */}
        <button type="submit" form={logoutFormId} className="flex min-h-control w-full cursor-pointer items-center gap-inline border-0 bg-transparent px-field-x py-field-y text-start text-ink no-underline hover:bg-neutral-hover">Log out</button>
      </div>
    </details>
  )
}

/** The account menu once it can open: the account's pages, then Log out. */
function AccountMenuOpen({ viewer }: { viewer: SignedIn }) {
  const navigate = useNavigate()
  const items = useAccountLinks(viewer).map(link => ({
    id: link.id,
    label: link.label,
    icon: link.icon,
    onSelect: () => link.href.startsWith('/') ? void navigate({ to: link.href }) : location.assign(link.href),
  }))
  return (
    <ActionMenu
      label={viewer.displayName}
      heading={viewer.displayName}
      trigger={
        <button type="button" className={buttonClassName({ variant: 'link', className: 'group/account-trigger w-target min-h-target min-w-target shrink-0 p-0 no-underline' })}>
          <Avatar userId={viewer.userId} name={viewer.displayName} size="nav" className="group-hover/account-trigger:border-rule-strong group-data-popup-open/account-trigger:border-rule-strong" />
        </button>
      }
      items={[
        ...items,
        { id: 'logout', label: 'Log out', icon: <ArrowRightStartOnRectangleIcon className={iconClassName('compact')} />, onSelect: logOut },
      ]}
    />
  )
}

