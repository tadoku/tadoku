import { useQuery } from '@tanstack/react-query'
import { useRouterState } from '@tanstack/react-router'
import { Button, Drawer, Navbar, Sidebar, SkipLink, adminFrame, type NavigationLinkProps, type NavigationLinkRenderer, type SidebarSection } from 'paper-ui'
import { Bars3Icon, iconClassName } from 'paper-ui/icons'
import { useState, type ReactNode } from 'react'
import { announcementHref } from '../lib/admin-announcements'
import { contentHref, contentKinds, defaultNamespace } from '../lib/admin-content'
import { viewerQueryOptions } from '../lib/session'
import { AccountMenu, LogoutForm } from './AccountMenu'
import { HeaderBrand, routeAnnouncerId } from './AppShell'
import { AppLink, renderLink } from './router-link'

const frame = adminFrame()

/** Sidebar links mark their own section; the router's fuzzy match would also mark Dashboard on every admin page. */
const sidebarLink: NavigationLinkRenderer = props => renderLink({ ...props, activeOptions: { exact: true } } as NavigationLinkProps)

/**
 * The admin sections, in sidebar order. `current` marks a section's link on every page under `section`, such as each
 * namespace of the CMS.
 */
function adminSections(currentPath: string, onSelect?: () => void): SidebarSection[] {
  const link = (id: string, label: string, href: string, section = href) => ({
    id,
    label,
    href,
    current: section === '/admin' ? currentPath === section : currentPath === section || currentPath.startsWith(`${section}/`),
    onSelect,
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
    { id: 'platform', title: 'Platform', links: [link('languages', 'Languages', '/admin/languages')] },
    { id: 'moderation', title: 'Moderation', links: [link('users', 'Users', '/admin/users')] },
  ]
}

/**
 * The administration frame: a full-width header, the admin sections in a sidebar, or a drawer below `lg`, and a
 * content column without the site's maximum width. Only the admin layout route renders it, after its access check.
 */
export function AdminShell({ children }: { children: ReactNode }) {
  const currentPath = useRouterState({ select: state => state.location.pathname })
  const navigating = useRouterState({ select: state => state.status === 'pending' })
  const { data: viewer } = useQuery(viewerQueryOptions())
  const [menuOpen, setMenuOpen] = useState(false)

  return (
    <div className={frame.root({ class: 'isolate' })}>
      <SkipLink href="#main-content">Skip to content</SkipLink>
      <header className={frame.header()}>
        <Navbar
          label="Admin"
          brand={<span className="flex items-center gap-inline">
            <HeaderBrand />
            <span className="border-s border-rule ps-3 font-semibold text-ink">Admin</span>
          </span>}
          brandHref="/admin"
          navigation={[]}
          mobileNavigation={false}
          isLoading={navigating}
          currentPath={currentPath}
          renderLink={renderLink}
          classNames={{ brand: 'shrink-0', actions: 'min-w-0' }}
          actions={<div className="flex items-center gap-inline">
            <span className="lg:hidden">
              <Drawer
                trigger={(
                  <Button variant="ghost" aria-label="Sections" title="Sections">
                    <Bars3Icon className={iconClassName()} />
                  </Button>
                )}
                title="Admin"
                placement="start"
                open={menuOpen}
                onOpenChange={setMenuOpen}
              >
                <AdminNavigation currentPath={currentPath} onSelect={() => setMenuOpen(false)} />
              </Drawer>
            </span>
            {viewer?.status === 'signed-in' ? <AccountMenu viewer={viewer} /> : null}
          </div>}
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

function AdminNavigation({ currentPath, onSelect }: { currentPath: string; onSelect?: () => void }) {
  return (
    <div className="grid gap-6">
      <Sidebar sections={adminSections(currentPath, onSelect)} renderLink={sidebarLink} label="Admin sections" />
      <AppLink href="/" className="ps-rail-inset text-link hover:text-link-hover" onClick={onSelect}>
        Back to Tadoku
      </AppLink>
    </div>
  )
}
