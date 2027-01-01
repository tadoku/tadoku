import { useRouterState } from '@tanstack/react-router'
import { Navbar, Sidebar, SkipLink, ToastProvider, adminFrame, type SidebarRail, type SidebarSection } from 'paper-ui'
import type { ReactNode } from 'react'
import { routeAnnouncerId } from '../lib/arrival'
import type { Viewer } from '../lib/session'
import { AccountMenu, LogoutForm } from './AccountMenu'
import { HeaderBrand, MobileAccount } from './AppShell'
import { renderLink } from './router-link'

/** The desktop rail and the phone menu share the sections supplied by the current workspace. */
export function ManagementShell({ viewer, label, sidebarLabel, sections, rail, listDetail, leaving, dimmed, action, children }: {
  viewer: Viewer | undefined
  label: string
  sidebarLabel: string
  sections: SidebarSection[]
  rail: SidebarRail
  listDetail: boolean
  leaving?: boolean
  dimmed?: boolean
  action?: ReactNode
  children: ReactNode
}) {
  const currentPath = useRouterState({ select: state => state.location.pathname })
  const sidebar = { sections, label: sidebarLabel, renderLink }
  const frame = adminFrame({ rail: true, collapsed: rail.collapsed })
  const navigating = useRouterState({ select: state => state.status === 'pending' })

  return (
    <div className={frame.root({ class: 'isolate' })}>
      <SkipLink href="#main-content">Skip to content</SkipLink>
      <header className={frame.header()}>
        <Navbar
          contained
          label={label}
          brand={<HeaderBrand />}
          brandHref="/"
          navigation={[]}
          isLoading={navigating}
          currentPath={currentPath}
          renderLink={renderLink}
          // From lg the brand lines up with the sidebar's icons and section titles.
          // A thicker bar than the site's, as the busy page's only sign on a phone.
          classNames={{ root: 'max-w-none lg:ps-rail-icon lg:pe-4', brand: 'shrink-0', actions: 'min-w-0', loading: 'h-1' }}
          actions={<>
            {action}
            {viewer?.status === 'signed-in' ? <AccountMenu viewer={viewer} className="max-lg:hidden" /> : null}
          </>}
          // The menu closes itself when one of its links is followed.
          mobileFooter={closeMenu => <>
            <Sidebar {...sidebar} />
            {viewer?.status === 'signed-in' ? <MobileAccount viewer={viewer} closeMenu={closeMenu} /> : null}
          </>}
        />
        <LogoutForm viewer={viewer} />
      </header>
      <p id={routeAnnouncerId} role="status" className="sr-only" />
      <div className={frame.body()}>
        <div className={frame.sidebar()}>
          <Sidebar {...sidebar} rail={rail} />
        </div>
        <ToastProvider>
          <main
            id="main-content"
            className={frame.content({ class: ['transition-opacity', listDetail && 'p-0', dimmed && 'opacity-faded'] })}
            tabIndex={-1}
            aria-busy={navigating}
            {...(leaving ? { inert: '' } : {})}
          >
            {children}
          </main>
        </ToastProvider>
      </div>
    </div>
  )
}
