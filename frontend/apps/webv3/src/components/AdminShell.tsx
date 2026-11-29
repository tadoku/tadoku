import { useQuery } from '@tanstack/react-query'
import { useRouterState } from '@tanstack/react-router'
import { Navbar, Sidebar, SkipLink, adminFrame, type NavigationLinkProps, type NavigationLinkRenderer, type SidebarSection } from 'paper-ui'
import type { ReactNode } from 'react'
import { announcementHref } from '../lib/admin-announcements'
import { contentHref, contentKinds, defaultNamespace } from '../lib/admin-content'
import { viewerQueryOptions } from '../lib/session'
import { AccountMenu, LogoutForm } from './AccountMenu'
import { HeaderBrand, MobileAccount, routeAnnouncerId } from './AppShell'
import { AppLink, renderLink } from './router-link'

const frame = adminFrame()

/** Sidebar links mark their own section; the router's fuzzy match would also mark Dashboard on every admin page. */
const sidebarLink: NavigationLinkRenderer = props => renderLink({ ...props, activeOptions: { exact: true } } as NavigationLinkProps)

/**
 * The admin sections, in sidebar order. `current` marks a section's link on every page under `section`, such as each
 * namespace of the CMS.
 */
function adminSections(currentPath: string): SidebarSection[] {
  const link = (id: string, label: string, href: string, section = href) => ({
    id,
    label,
    href,
    current: section === '/admin' ? currentPath === section : currentPath === section || currentPath.startsWith(`${section}/`),
  })
  return [
    { id: 'overview', title: 'Overview', links: [link('dashboard', 'Dashboard', '/admin')] },
    {
      id: 'content',
      title: 'Content',
      links: [
        ...(['posts', 'pages'] as const).map(kind => link(kind, contentKinds[kind].plural, contentHref.list(kind, defaultNamespace), `/admin/${kind}`)),
        link('announcements', 'Announcements', announcementHref.list(defaultNamespace), '/admin/announcements'),
      ],
    },
    { id: 'platform', title: 'Platform', links: [link('languages', 'Languages', '/admin/languages'), link('users', 'Users', '/admin/users')] },
  ]
}

/**
 * The administration frame: the site's header band at full width, the admin sections in a sidebar, or with the account
 * in the header's menu below `lg`, and a content column without the site's maximum width. Only the admin layout route
 * renders it, after its access check.
 */
export function AdminShell({ children }: { children: ReactNode }) {
  const currentPath = useRouterState({ select: state => state.location.pathname })
  const navigating = useRouterState({ select: state => state.status === 'pending' })
  const { data: viewer } = useQuery(viewerQueryOptions())

  return (
    <div className={frame.root({ class: 'isolate' })}>
      <SkipLink href="#main-content">Skip to content</SkipLink>
      <header className={frame.header()}>
        <Navbar
          contained
          label="Admin"
          brand={<HeaderBrand />}
          brandHref="/"
          navigation={[]}
          isLoading={navigating}
          currentPath={currentPath}
          renderLink={renderLink}
          // From lg the brand lines up with the sidebar's section titles.
          classNames={{ root: 'max-w-none lg:px-4', brand: 'shrink-0', actions: 'min-w-0' }}
          actions={viewer?.status === 'signed-in' ? <AccountMenu viewer={viewer} className="max-lg:hidden" /> : null}
          // The menu closes itself when one of its links is followed.
          mobileFooter={closeMenu => <>
            <AdminNavigation currentPath={currentPath} />
            {viewer?.status === 'signed-in' ? <MobileAccount viewer={viewer} closeMenu={closeMenu} /> : null}
          </>}
        />
        <LogoutForm viewer={viewer} />
      </header>
      <p id={routeAnnouncerId} role="status" className="sr-only" />
      <div className={frame.body()}>
        <div className={frame.sidebar()}>
          <AdminNavigation currentPath={currentPath} />
        </div>
        <main id="main-content" className={frame.content()} tabIndex={-1} aria-busy={navigating}>
          {children}
        </main>
      </div>
    </div>
  )
}

function AdminNavigation({ currentPath }: { currentPath: string }) {
  return (
    <div className="grid gap-6">
      <Sidebar sections={adminSections(currentPath)} renderLink={sidebarLink} label="Admin sections" />
      <AppLink href="/" className="flex min-h-control items-center ps-rail-inset text-muted no-underline hover:text-ink">
        Back to Tadoku
      </AppLink>
    </div>
  )
}
