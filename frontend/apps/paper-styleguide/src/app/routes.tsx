import {
  accentRail,
  cn,
  entryLink,
  focusRing,
  listRows,
  StatusTag,
  Surface,
  surfaceClassName,
  typography,
} from 'paper-ui'
import { catalogRegistry, type CatalogDocument } from 'paper-ui/catalog'
import { useEffect } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { DocumentPage } from '../documentation/DocumentPage'
import { SetupPage } from '../documentation/SetupPage'
import {
  buildNavigationGroups,
  LIFECYCLE_TONES,
  resolveCatalogRoute,
  SETUP_PAGE,
} from './catalogue'
import { DESIGN_HISTORY_LINKS } from './designHistory'

function showsIndexStatus(document: CatalogDocument): boolean {
  return (
    (document.kind === 'component' || document.kind === 'pattern') &&
    document.lifecycle !== 'Stable'
  )
}

export function CatalogIndex() {
  const groups = buildNavigationGroups(catalogRegistry.documents)
  const rows = listRows()
  const inlineLink = cn(focusRing(), 'text-link')

  return (
    <article className="mx-auto max-w-record">
      <header className={cn(accentRail(), 'mb-12 ps-4 max-tablet:mb-10')}>
        <p className="m-0 text-metadata font-semibold tracking-caps text-link uppercase">
          Tadoku design system
        </p>
        <h1 className={cn(typography({ role: 'page' }), 'mb-4 mt-1')}>Paper</h1>
        <p className="mb-4 mt-0 max-w-measure text-component leading-165 text-muted">
          Paper is the set of tokens, components and page patterns that Tadoku’s
          newer applications, such as webv3 and authv2, are built from.
        </p>
        <p className="m-0 max-w-measure">
          Start with{' '}
          <Link className={inlineLink} to={SETUP_PAGE.route}>
            Setup
          </Link>{' '}
          to add Paper to an application, then read{' '}
          <Link className={inlineLink} to="/foundations/spacing-and-density">
            Spacing and density
          </Link>{' '}
          and{' '}
          <Link className={inlineLink} to="/foundations/layout">
            Layout
          </Link>{' '}
          to compose a page. For forms,{' '}
          <Link className={inlineLink} to="/components/forms/input">
            Input
          </Link>{' '}
          shows how controls bind to TanStack Form.
        </p>
      </header>
      {groups.map(group => (
        <section
          key={group.id}
          className="mt-10 first-of-type:mt-0"
          aria-labelledby={`index-${group.id}-title`}
        >
          <h2
            id={`index-${group.id}-title`}
            className={cn(typography({ role: 'component' }), 'mb-3 mt-0')}
          >
            {group.label}
          </h2>
          <ul className={rows.root()}>
            {group.documents.map(document => (
              <li
                key={document.id}
                className={rows.item({
                  className:
                    'grid-cols-facts-inline items-baseline gap-x-6 gap-y-1 max-sm:grid-cols-1',
                })}
              >
                <span className="flex flex-wrap items-center gap-2">
                  <Link
                    className={entryLink({ className: focusRing() })}
                    to={document.route}
                  >
                    {document.name}
                  </Link>
                  {showsIndexStatus(document) ? (
                    <StatusTag tone={LIFECYCLE_TONES[document.lifecycle]}>
                      {document.lifecycle}
                    </StatusTag>
                  ) : null}
                </span>
                <p className="m-0 text-muted">{document.summary}</p>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <section
        className="mt-14 max-tablet:mt-10 [&>h2]:mb-4 [&>h2]:mt-0 [&>p]:max-w-measure [&>p]:text-muted"
        aria-labelledby="design-history-title"
      >
        <h2
          id="design-history-title"
          className={typography({ role: 'section' })}
        >
          Design history
        </h2>
        <p>
          Trace the decisions, evidence, and delivery gates behind the system.
        </p>
        <ul className="mb-0 mt-5 grid list-none grid-cols-cards gap-4 p-0 [&_span]:mt-1.5 [&_span]:block [&_span]:text-muted">
          {DESIGN_HISTORY_LINKS.map(entry => (
            <li key={entry.href}>
              <a
                className={surfaceClassName({
                  className:
                    'design-history__link block h-full text-ink no-underline focus-visible:outline-ring focus-visible:outline-focus focus-visible:outline-offset-ring',
                })}
                href={entry.href}
              >
                <strong>{entry.label}</strong>
                <span>{entry.description}</span>
              </a>
            </li>
          ))}
        </ul>
      </section>
    </article>
  )
}

export function ResolvedCatalogueRoute() {
  const location = useLocation()

  useEffect(() => {
    if (!location.hash) {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
      return
    }
    let id = location.hash.slice(1)
    try {
      id = decodeURIComponent(id)
    } catch {
      return
    }
    document.getElementById(id)?.scrollIntoView?.({ block: 'start' })
  }, [location.hash, location.pathname])

  if (location.pathname === '/') return <CatalogIndex />
  if (location.pathname === '/setup') return <SetupPage />

  const resolved = resolveCatalogRoute(location.pathname, catalogRegistry)
  if (resolved.kind === 'redirect') {
    return (
      <Navigate
        replace
        to={`${resolved.to}${location.search}${location.hash}`}
      />
    )
  }
  if (resolved.kind === 'document') {
    return (
      <DocumentPage key={resolved.document.id} document={resolved.document} />
    )
  }

  return (
    <Surface
      as="section"
      accent
      className="not-found mx-auto mb-16 max-w-catalogue ps-4 [&_h1]:mb-4 [&_h1]:mt-1"
    >
      <p className="m-0 text-metadata font-semibold tracking-caps text-link uppercase">
        404 · Outside the catalogue
      </p>
      <h1 className={typography({ role: 'page' })}>
        This Paper page does not exist.
      </h1>
      <p>
        The registry has no document or redirect for{' '}
        <code>{location.pathname}</code>.
      </p>
      <Link className={cn(focusRing(), 'text-link')} to="/">
        Return to the catalogue
      </Link>
    </Surface>
  )
}
