import { rootRouteId, useLoaderData, useRouterState } from '@tanstack/react-router'
import { Button, EmptyState, Navbar, SiteFooter, SkipLink, adoptStoredTheme, appFrame, buttonClassName, navbarStyles, type NavbarItem } from 'paper-ui'
import mark from 'paper-ui/assets/brand/cut-meter.svg?url'
import reversedMark from 'paper-ui/assets/brand/cut-meter-reversed.svg?url'
import wordmark from 'paper-ui/assets/brand/wordmark-accent.svg?url'
import reversedWordmark from 'paper-ui/assets/brand/wordmark-reversed.svg?url'
import { Fragment, useEffect, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { DiscordIcon, GitHubIcon, TwitterIcon } from './BrandIcons'
import { routeAnnouncerId } from '../lib/arrival'
import { useAccountUrls, viewerQueryOptions, type Viewer } from '../lib/session'
import { useLinks } from '../lib/links'
import { Announcements } from './Announcements'
import { Avatar } from './Avatar'
import { AccountMenu, LogoutForm, logoutFormId, useAccountLinks, type SignedIn } from './AccountMenu'
import { AppLink, renderLink } from './router-link'

const discordUrl = 'https://discord.gg/AsC9vZs2Ex'
const frame = appFrame()

/** The header's mark and wordmark, in the theme's colours. */
export function HeaderBrand() {
  return <>
    <img className="block forced-colors:hidden! h-auto w-brand-mark dark:hidden" src={mark} width="40" height="40" alt="" />
    <img className="block forced-colors:hidden! h-auto w-brand-mark hidden dark:block" src={reversedMark} width="40" height="40" alt="" />
    <img className="block forced-colors:hidden! h-auto w-brand dark:hidden" src={wordmark} width="158" height="29" alt="Tadoku" />
    <img className="block forced-colors:hidden! h-auto w-brand hidden dark:block" src={reversedWordmark} width="158" height="29" alt="Tadoku" />
    <span className="hidden font-bold forced-colors:block">Tadoku</span>
  </>
}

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
          brand={<HeaderBrand />}
          brandHref="/"
          navigation={navigation}
          isLoading={navigating}
          currentPath={currentPath}
          renderLink={renderLink}
          actions={
            <div className="flex min-w-0 items-center justify-end gap-3 sm:ms-4 max-md:flex-wrap max-md:max-w-account-label max-md:gap-1.5 max-md:text-fine">
              {/* Unmount the menu portal before the admin loading frame can suspend its exit animation. */}
              <AccountActions key={currentPath === links.admin ? 'admin' : 'site'} viewer={viewer} />
            </div>
          }
          // A long account name truncates further rather than squeezing the fixed-width brand.
          classNames={{ brand: 'shrink-0', actions: 'min-w-0' }}
          mobileFooter={viewer?.status === 'signed-in' ? closeMenu => <MobileAccount viewer={viewer} closeMenu={closeMenu} /> : undefined}
        />
        <LogoutForm viewer={viewer} />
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
        credit={<>Built &amp; <a href="https://ui.tadoku.app">designed</a> by <a href="https://antonve.be">antonve</a></>}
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

/** Replaces every page for a suspended account. */
function Suspended() {
  return (
    <EmptyState
      headingLevel={1}
      title="Your account is suspended"
      actions={<>
        <a className="text-link hover:text-link-hover" href={discordUrl}>Contact us on Discord</a>
        <Button type="submit" form={logoutFormId}>Log out</Button>
      </>}
    />
  )
}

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
        <a href={login} className={buttonClassName({ variant: 'ghost', className: 'shrink-0 whitespace-nowrap max-sm:px-1.5' })}>Log in</a>
        <a href={register} className={buttonClassName({ className: 'shrink-0 whitespace-nowrap max-sm:px-1.5' })}>Sign up</a>
      </>
    case 'signed-in':
      return <>
        <AccountMenu viewer={viewer} className="max-lg:hidden" />
        <AppLink href={links.logs} className={buttonClassName({ className: 'shrink-0 whitespace-nowrap' })}>Log activity</AppLink>
      </>
  }
}

/** The signed-in account's links and logout, for the foot of a narrow navigation menu. */
export function MobileAccount({ viewer, closeMenu }: { viewer: SignedIn; closeMenu: () => void }) {
  const links = useAccountLinks(viewer)
  const currentPath = useRouterState({ select: state => state.location.pathname })
  // A destination is current on the pages under it too, as the links above this section are.
  const current = (href: string) => currentPath === href || currentPath.startsWith(`${href}/`)
  return (
    <section className="mt-3 border-t border-rule-subtle pt-3" aria-label={`${viewer.displayName} account`}>
      <p className="mb-1 mt-0 flex items-center gap-2 px-field-x text-sm font-semibold text-muted wrap-anywhere">
        <Avatar userId={viewer.userId} name={viewer.displayName} size="md" />
        {viewer.displayName}
      </p>
      {links.map(link => (
        <Fragment key={link.id}>
          {renderLink({
            href: link.href,
            className: navbarStyles({ contained: true }).mobileLink(),
            'aria-current': current(link.href) ? 'page' : undefined,
            onClick: closeMenu,
            children: link.label,
          })}
        </Fragment>
      ))}
      <Button type="submit" form={logoutFormId} variant="ghost" className={navbarStyles({ contained: true }).mobileLink({ className: 'w-full justify-start' })}>Log out</Button>
    </section>
  )
}
