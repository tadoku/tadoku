import {
  buttonClassName,
  cn,
  Drawer,
  focusRing,
  Navbar,
  type NavigationLinkRenderer,
  Sidebar,
  type SidebarSection,
} from 'paper-ui'
import type { CatalogDocument } from 'paper-ui/catalog'
import cutMeterUrl from 'paper-ui/assets/brand/cut-meter.svg?no-inline'
import cutMeterReversedUrl from 'paper-ui/assets/brand/cut-meter-reversed.svg?no-inline'
import wordmarkAccentUrl from 'paper-ui/assets/brand/wordmark-accent.svg?no-inline'
import wordmarkReversedUrl from 'paper-ui/assets/brand/wordmark-reversed.svg?no-inline'
import { Bars3Icon, iconClassName } from 'paper-ui/icons'
import { type PropsWithChildren, useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { buildNavigationGroups, SETUP_PAGE } from './catalogue'
import { CatalogueSearch } from './CatalogueSearch'

interface DocsShellProps extends PropsWithChildren {
  documents: readonly CatalogDocument[]
}

const renderRouterLink: NavigationLinkRenderer = ({ href, ...props }) => (
  <Link {...props} to={href} />
)

function navigationSections(
  documents: readonly CatalogDocument[],
): readonly SidebarSection[] {
  return [
    {
      id: 'getting-started',
      title: 'Getting started',
      links: [{ id: 'setup', label: SETUP_PAGE.name, href: SETUP_PAGE.route }],
    },
    ...buildNavigationGroups(documents).map(group => ({
      id: group.id,
      title: group.label,
      links: group.documents.map(document => ({
        id: document.id,
        label: document.name,
        href: document.route,
      })),
    })),
  ]
}

function MobileCatalogueNavigation({
  sections,
  currentPath,
}: {
  sections: readonly SidebarSection[]
  currentPath: string
}) {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return
    }

    const collapsedLayout = window.matchMedia('(max-width: 64rem)')
    const closeOnDesktop = (event: MediaQueryListEvent) => {
      if (!event.matches) setOpen(false)
    }

    collapsedLayout.addEventListener('change', closeOnDesktop)
    return () => collapsedLayout.removeEventListener('change', closeOnDesktop)
  }, [])

  return (
    <Drawer
      title="Browse Paper"
      closeLabel="Close navigation"
      placement="start"
      open={open}
      onOpenChange={setOpen}
      trigger={
        <button
          type="button"
          className={buttonClassName({
            variant: 'ghost',
            className:
              'hidden max-lg:inline-flex max-sm:w-control max-sm:justify-center max-sm:px-0',
          })}
          aria-label="Browse"
        >
          <Bars3Icon aria-hidden="true" className={iconClassName()} />
          <span className="max-sm:hidden">Browse</span>
        </button>
      }
    >
      <Sidebar
        sections={sections}
        currentPath={currentPath}
        renderLink={renderRouterLink}
        label="Paper catalogue"
      />
    </Drawer>
  )
}

export function DocsShell({ documents, children }: DocsShellProps) {
  const location = useLocation()
  const sections = navigationSections(documents)

  return (
    <div className="grid min-h-screen grid-cols-docs-shell grid-rows-docs max-lg:block [&_code]:wrap-anywhere [&_:not(pre,a)>code]:bg-paper [&_:not(pre,a)>code]:px-1 [&_:not(pre,a)>code]:text-syntax-attribute">
      <a
        className={cn(
          focusRing(),
          'fixed start-inline top-inline z-skip -translate-y-offscreen bg-action px-field-x py-field-y text-inverse focus:translate-y-0 motion-safe:transition-transform motion-safe:duration-quick',
        )}
        href="#main-content"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-docs-navbar col-span-full">
        <Navbar
          brandHref="/"
          navigation={[]}
          renderLink={renderRouterLink}
          mobileNavigation={false}
          brand={
            <span className="flex items-center gap-3 max-sm:gap-2">
              <span
                className="docs-wordmark flex items-center gap-1.5"
                role="img"
                aria-label="Tadoku"
              >
                <span className="contents max-xs:hidden">
                  <img
                    className="block size-9 dark:hidden"
                    src={cutMeterUrl}
                    alt=""
                    aria-hidden="true"
                    width={36}
                    height={36}
                  />
                  <img
                    className="block size-9 hidden dark:block"
                    src={cutMeterReversedUrl}
                    alt=""
                    aria-hidden="true"
                    width={36}
                    height={36}
                  />
                </span>
                <img
                  className="docs-wordmark__image block h-docs-wordmark-y w-docs-wordmark dark:hidden"
                  src={wordmarkAccentUrl}
                  alt=""
                  aria-hidden="true"
                  width={126.4}
                  height={23.2}
                />
                <img
                  className="docs-wordmark__image block h-docs-wordmark-y w-docs-wordmark hidden dark:block"
                  src={wordmarkReversedUrl}
                  alt=""
                  aria-hidden="true"
                  width={126.4}
                  height={23.2}
                />
              </span>{' '}
              <span className="border-s border-rule ps-3 font-semibold text-ink max-sm:ps-2">
                Paper
              </span>
            </span>
          }
          actions={
            <>
              <CatalogueSearch documents={documents} />
              <MobileCatalogueNavigation
                key={location.key}
                sections={sections}
                currentPath={location.pathname}
              />
            </>
          }
        />
      </header>

      <aside
        className="sticky top-docs-navbar h-docs-sidebar self-start overflow-y-auto border-e border-rule-subtle bg-paper px-4 pb-12 pt-5 max-lg:hidden"
        data-density="compact"
      >
        <Sidebar
          sections={sections}
          currentPath={location.pathname}
          renderLink={renderRouterLink}
          label="Paper catalogue"
        />
      </aside>

      <main
        id="main-content"
        className="min-w-0 px-docs-x pb-28 pt-docs-y max-tablet:pt-8"
        tabIndex={-1}
      >
        {children}
      </main>
    </div>
  )
}
