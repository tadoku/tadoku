import { rootRouteId, useHydrated, useLoaderData, useNavigate, useRouterState } from '@tanstack/react-router'
import { ActionMenu, Button, EmptyState, Navbar, SiteFooter, SkipLink, adoptStoredTheme, appFrame, buttonClassName, cn, navbarStyles, surface, type NavbarItem } from 'paper-ui'
import mark from 'paper-ui/assets/brand/cut-meter.svg?url'
import reversedMark from 'paper-ui/assets/brand/cut-meter-reversed.svg?url'
import wordmark from 'paper-ui/assets/brand/wordmark-accent.svg?url'
import reversedWordmark from 'paper-ui/assets/brand/wordmark-reversed.svg?url'
import { Fragment, useEffect, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowRightStartOnRectangleIcon,
  Cog6ToothIcon,
  ShieldCheckIcon,
  UserIcon,
  iconClassName,
} from 'paper-ui/icons'
import { DiscordIcon, GitHubIcon, TwitterIcon } from './BrandIcons'
import { useAccountUrls, viewerQueryOptions, type Viewer } from '../lib/session'
import { useLinks } from '../lib/links'
import { Announcements } from './Announcements'
import { Avatar } from './Avatar'
import { AppLink, renderLink } from './router-link'

const discordUrl = 'https://discord.gg/AsC9vZs2Ex'
const frame = appFrame()
const logoutFormId = 'app-logout'

/** The live region `router.tsx` fills with the page title after each client navigation. */
export const routeAnnouncerId = 'route-announcer'

export function AppShell({ children }: { children: ReactNode }) {
  const { accountUrl } = useLoaderData({ from: rootRouteId })
  // A choice stored before the shared cookie existed still reaches the account application.
  // oxlint-disable-next-line paper/no-effect -- Adopt browser-stored theme after hydration without changing SSR markup.
  useEffect(() => adoptStoredTheme(accountUrl), [accountUrl])
  const currentPath = useRouterState({ select: state => state.location.pathname })
  const navigating = useRouterState({ select: state => state.status === 'pending' })
  const links = useLinks()
  const { data: viewer } = useQuery(viewerQueryOptions())
  const navigation: NavbarItem[] = [
    { type: 'link', id: 'home', label: 'Home', href: links.home, current: currentPath === links.home },
    { type: 'link', id: 'leaderboard', label: 'Leaderboard', href: links.leaderboard, current: currentPath.startsWith('/leaderboard/') },
    { type: 'link', id: 'contests', label: 'Contests', href: links.contests, current: currentPath.startsWith('/contests/') },
    { type: 'link', id: 'blog', label: 'Blog', href: links.blog, current: currentPath === '/blog' || currentPath.startsWith('/blog/') },
    { type: 'link', id: 'guide', label: 'Guide', href: links.guide, current: currentPath === links.guide },
  ]

  return (
    <div className={frame.root({ class: 'isolate' })}>
      <SkipLink href="#main-content">Skip to content</SkipLink>
      <header className={frame.header()}>
        <Navbar
          contained
          brand={<>
            <img className="block h-auto w-brand-mark dark:hidden" src={mark} width="40" height="40" alt="" />
            <img className="block h-auto w-brand-mark hidden dark:block" src={reversedMark} width="40" height="40" alt="" />
            <img className="block h-auto w-brand dark:hidden" src={wordmark} width="158" height="29" alt="Tadoku" />
            <img className="block h-auto w-brand hidden dark:block" src={reversedWordmark} width="158" height="29" alt="Tadoku" />
          </>}
          brandHref="/"
          navigation={navigation}
          isLoading={navigating}
          currentPath={currentPath}
          renderLink={renderLink}
          actions={<div className="ms-4 flex min-w-0 items-center justify-end gap-3 max-md:flex-wrap max-md:max-w-account-label max-md:gap-1.6 max-md:text-sm-tight"><AccountActions viewer={viewer} /></div>}
          // A long account name truncates further rather than squeezing the fixed-width brand.
          classNames={{ brand: 'shrink-0', actions: 'min-w-0' }}
          mobileFooter={viewer?.status === 'signed-in' ? closeMenu => <MobileAccount viewer={viewer} closeMenu={closeMenu} /> : undefined}
        />
        {viewer && 'userId' in viewer ? <form id={logoutFormId} method="post" action="/logout" hidden /> : null}
      </header>
      <p id={routeAnnouncerId} role="status" className="sr-only" />
      <main id="main-content" className={frame.content()} tabIndex={-1} aria-busy={navigating}>
        <Announcements />
        {viewer?.status === 'banned' ? <Suspended /> : children}
      </main>
      <SiteFooter
        brand={<>
          <img className="block dark:hidden" src={mark} width="32" height="32" alt="" />
          <img className="hidden dark:block" src={reversedMark} width="32" height="32" alt="" />
          <img className="block dark:hidden" src={wordmark} width="126" height="23" alt="" />
          <img className="hidden dark:block" src={reversedWordmark} width="126" height="23" alt="" />
        </>}
        brandHref={links.home}
        brandLabel="Tadoku home"
        renderLink={renderLink}
        credit={<>Built &amp; designed by <a href="https://antonve.be">antonve</a></>}
        social={[
          { label: 'Discord', href: discordUrl, icon: <DiscordIcon /> },
          { label: 'GitHub', href: 'https://github.com/tadoku', icon: <GitHubIcon /> },
          { label: 'Twitter', href: 'https://twitter.com/tadoku_app', icon: <TwitterIcon /> },
        ]}
        groups={[
          { title: 'Learn', links: [
            { label: 'About Tadoku', href: links.page('about') },
            { label: 'Guide', href: links.guide },
            { label: 'Rules', href: links.page('rules') },
            { label: 'Questions & help', href: links.page('faq') },
          ] },
          { title: 'Legal', links: [
            { label: 'Privacy', href: links.page('privacy') },
            { label: 'Contact', href: links.page('contact') },
          ] },
        ]}
      />
    </div>
  )
}

/** Webv2 replaces every page with this for a suspended account. */
function Suspended() {
  return (
    <EmptyState
      headingLevel={1}
      title="Your account is suspended"
      description="If you believe this is an error, contact us on Discord."
      actions={<>
        <a className="text-link hover:text-link-hover" href={discordUrl}>Contact us on Discord</a>
        <Button type="submit" form={logoutFormId}>Log out</Button>
      </>}
    />
  )
}

type SignedIn = Extract<Viewer, { status: 'signed-in' }>

/** The account's destinations, in Webv2's order: profile, admin for administrators, then account settings. */
function useAccountLinks(viewer: SignedIn) {
  const links = useLinks()
  const { adminUrl } = useLoaderData({ from: rootRouteId })
  const { settings } = useAccountUrls()
  return [
    { id: 'profile', label: 'Profile', href: links.profile(viewer.userId), icon: <UserIcon className={iconClassName('compact')} /> },
    ...(viewer.role === 'admin'
      ? [{ id: 'admin', label: 'Admin', href: adminUrl, icon: <ShieldCheckIcon className={iconClassName('compact')} /> }]
      : []),
    { id: 'settings', label: 'Account settings', href: settings, icon: <Cog6ToothIcon className={iconClassName('compact')} /> },
  ]
}

const logOut = () => (document.getElementById(logoutFormId) as HTMLFormElement).requestSubmit()

function AccountActions({ viewer }: { viewer: Viewer | undefined }) {
  const { login, register } = useAccountUrls()
  const links = useLinks()

  switch (viewer?.status) {
    case undefined:
    case 'banned':
      return null
    case 'unavailable':
      return <span>Account service unavailable</span>
    case 'anonymous':
      return <>
        <a href={login} className={buttonClassName({ variant: 'ghost' })}>Log in</a>
        <a href={register} className={buttonClassName({ className: 'shrink-0 whitespace-nowrap' })}>Sign up</a>
      </>
    case 'signed-in':
      return <>
        <AccountMenu viewer={viewer} />
        <AppLink href={links.logs} className={buttonClassName({ className: 'shrink-0 whitespace-nowrap' })}>Log activity</AppLink>
      </>
  }
}

function AccountMenu({ viewer }: { viewer: SignedIn }) {
  const hydrated = useHydrated()
  return (
    <span className="flex max-lg:hidden">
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
      <div className={cn(surface({ tone: 'overlay', elevation: 'floating' }), 'absolute end-0 top-full z-menu grid min-w-menu py-1.4')}>
        {useAccountLinks(viewer).map(link => <a key={link.id} className="flex min-h-control w-full cursor-pointer items-center gap-inline border-0 bg-transparent px-field-x py-field-y text-start text-ink no-underline hover:bg-neutral-hover" href={link.href}>{link.label}</a>)}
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

function MobileAccount({ viewer, closeMenu }: { viewer: SignedIn; closeMenu: () => void }) {
  const links = useAccountLinks(viewer)
  return (
    <section className="mt-3 border-t border-rule-subtle pt-3" aria-label={`${viewer.displayName} account`}>
      <p className="mb-1 mt-0 flex items-center gap-2 px-field-x text-sm font-semibold text-muted wrap-anywhere">
        <Avatar userId={viewer.userId} name={viewer.displayName} size="md" />
        {viewer.displayName}
      </p>
      {links.map(link => (
        <Fragment key={link.id}>
          {renderLink({ href: link.href, className: navbarStyles({ contained: true }).mobileLink(), onClick: closeMenu, children: link.label })}
        </Fragment>
      ))}
      <Button type="submit" form={logoutFormId} variant="ghost" className={navbarStyles({ contained: true }).mobileLink({ className: 'w-full justify-start' })}>Log out</Button>
    </section>
  )
}
