import { useQuery } from '@tanstack/react-query'
import { useMatch, useRouterState } from '@tanstack/react-router'
import { Navbar, Sidebar, SkipLink, ToastProvider, adminFrame, type SidebarRail, type SidebarSection } from 'paper-ui'
import { DocumentTextIcon, HomeIcon, LanguageIcon, MegaphoneIcon, NewspaperIcon, UsersIcon, iconClassName } from 'paper-ui/icons'
import { useState, type ComponentType, type ReactNode, type SVGProps } from 'react'
import { announcementHref } from '../lib/admin-announcements'
import { contentHref, contentKinds, defaultNamespace } from '../lib/admin-content'
import { initialSidebarCollapsed, storeSidebarCollapsed } from '../lib/admin-sidebar'
import { viewerQueryOptions } from '../lib/session'
import type { FileRoutesByFullPath } from '../routeTree.gen'
import { AccountMenu, LogoutForm } from './AccountMenu'
import { HeaderBrand, MobileAccount, routeAnnouncerId } from './AppShell'
import { renderExactLink, renderLink } from './router-link'

const inSection = (path: string, section: string) => path === section || path.startsWith(`${section}/`)

/**
 * The admin sections, in sidebar order. `current` marks a section's link on every page under `section`, such as each
 * namespace of the CMS.
 */
/** Sections laid out edge to edge as a list beside the selected item; see `AdminListDetail`. */
const listDetailSections = ['/admin/users', '/admin/posts', '/admin/pages', '/admin/announcements', '/admin/languages']

/** An admin area: the first path segment under `/admin/` of the route tree's pages, such as `users`. */
type AdminArea = Exclude<AreaOf<keyof FileRoutesByFullPath>, ''>
type AreaOf<Path> = Path extends `/admin/${infer Area}/${string}` ? Area : Path extends `/admin/${infer Area}` ? Area : never

function adminSections(currentPath: string): SidebarSection[] {
  const link = (id: string, label: string, Icon: ComponentType<SVGProps<SVGSVGElement>>, href: string, section = href) => ({
    id,
    label,
    href,
    icon: <Icon className={iconClassName()} />,
    current: section === '/admin' ? currentPath === section : inSection(currentPath, section),
  })
  const area = (section: 'content' | 'platform', id: AdminArea, label: string, Icon: ComponentType<SVGProps<SVGSVGElement>>, href = `/admin/${id}`) =>
    ({ section, link: link(id, label, Icon, href, `/admin/${id}`) })
  // Each admin area's section and sidebar link, in sidebar order: an area without one fails the type check.
  const areas = {
    posts: area('content', 'posts', contentKinds.posts.plural, NewspaperIcon, contentHref.list('posts', defaultNamespace)),
    pages: area('content', 'pages', contentKinds.pages.plural, DocumentTextIcon, contentHref.list('pages', defaultNamespace)),
    announcements: area('content', 'announcements', 'Announcements', MegaphoneIcon, announcementHref.list(defaultNamespace)),
    languages: area('platform', 'languages', 'Languages', LanguageIcon),
    users: area('platform', 'users', 'Users', UsersIcon),
  } satisfies Record<AdminArea, unknown>
  const linksIn = (section: 'content' | 'platform') =>
    Object.values(areas).filter(entry => entry.section === section).map(entry => entry.link)
  return [
    { id: 'overview', title: 'Overview', links: [link('dashboard', 'Dashboard', HomeIcon, '/admin')] },
    { id: 'content', title: 'Content', links: linksIn('content') },
    { id: 'platform', title: 'Platform', links: linksIn('platform') },
  ]
}

/**
 * The administration frame: the site's header band at full width, the admin sections in a sidebar, or with the account
 * in the header's menu below `lg`, and a content column without the site's maximum width. The sidebar collapses to its
 * icons, and the admin route's loader reads how this browser left it. Only the admin layout route renders it, after its
 * access check.
 */
export function AdminShell({ children }: { children: ReactNode }) {
  const loaded = useMatch({ from: '/admin', shouldThrow: false })?.loaderData?.sidebarCollapsed ?? false
  const [collapsed, setCollapsed] = useState(() => initialSidebarCollapsed(loaded))
  const currentPath = useRouterState({ select: state => state.location.pathname })
  // The page on screen, not the address, sets the padding, so the old page never reflows while the next one loads.
  const shownPath = useRouterState({ select: state => (state.resolvedLocation ?? state.location).pathname })
  const listDetail = listDetailSections.some(section => inSection(shownPath, section))
  // One state on every admin page, so moving between sections never changes the frame's width.
  const rail: SidebarRail = {
    collapsed,
    onCollapsedChange: next => {
      setCollapsed(next)
      storeSidebarCollapsed(next)
    },
  }
  const frame = adminFrame({ rail: true, collapsed: rail.collapsed })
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
          // From lg the brand lines up with the sidebar's icons and section titles.
          classNames={{ root: 'max-w-none lg:ps-rail-icon lg:pe-4', brand: 'shrink-0', actions: 'min-w-0' }}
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
          <AdminNavigation currentPath={currentPath} rail={rail} />
        </div>
        <main id="main-content" className={frame.content({ class: listDetail && 'p-0' })} tabIndex={-1} aria-busy={navigating}>
          <ToastProvider>{children}</ToastProvider>
        </main>
      </div>
    </div>
  )
}

/** The admin sections; the desktop sidebar passes a `rail`, and the phone menu shows them in full. */
function AdminNavigation({ currentPath, rail }: { currentPath: string; rail?: SidebarRail }) {
  return <Sidebar sections={adminSections(currentPath)} renderLink={renderExactLink} label="Admin sections" rail={rail} />
}
