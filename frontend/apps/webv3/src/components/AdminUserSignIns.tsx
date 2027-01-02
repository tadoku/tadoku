import { useQuery } from '@tanstack/react-query'
import { getRouteApi, useRouterState } from '@tanstack/react-router'
import { Button, EmptyState, Flash, Pagination, SectionHeading, Surface, listFooter } from 'paper-ui'
import { Fragment } from 'react'
import { userSignInsPageSize, userSignInsQuery, type UserSignIn } from '../lib/admin-users'
import { countLabel, numberFormat } from '../lib/format'
import { stringifySearch } from '../lib/search'
import { LiveStatus } from './StatusViews'
import { AppLink, renderLink } from './router-link'

const route = getRouteApi('/admin/users')

/**
 * The Sign-ins tab: a user's sign-ins in the last 90 days, newest first, each with its browser, OS, method, address and
 * a disclosure with the raw user agent. Narrower than the `panel` container each sign-in stacks as two lines.
 */
export function AdminUserSignIns({ id, page }: { id: string; page: number }) {
  const { q, page: listPage } = route.useSearch()
  const pathname = useRouterState({ select: state => state.location.pathname })
  const signIns = useQuery(userSignInsQuery(id, page))
  const pageHref = (target: number) => `${pathname}${stringifySearch({
    ...(q ? { q } : {}),
    ...(listPage ? { page: listPage } : {}),
    ...(target > 1 ? { tabPage: target } : {}),
  })}`

  const loading = !signIns.isError && !signIns.data

  return (
    <Surface as="section" aria-labelledby="admin-user-sign-ins" className="@container grid gap-4 p-record-inset">
      <SectionHeading level={2} id="admin-user-sign-ins" title="Sign-ins" />
      <LiveStatus message={loading ? 'Loading sign-ins' : undefined} />
      {signIns.isError || signIns.data?.ok === false ? (
        <Flash
          variant="danger"
          action={<Button variant="outline" loading={signIns.isFetching} onClick={() => void signIns.refetch()}>Try again</Button>}
        >
          Couldn’t load this user’s sign-ins.
        </Flash>
      ) : !signIns.data ? (
        <div aria-busy="true">
          <SignInTable rows={skeletonRows} />
          <SignInList rows={skeletonRows} />
        </div>
      ) : signIns.data.data.signIns.length > 0 ? (
        <>
          <SignInTable rows={signIns.data.data.signIns} />
          <SignInList rows={signIns.data.data.signIns} />
          <SignInPager page={signIns.data.data.page} shown={signIns.data.data.signIns.length} total={signIns.data.data.total} pageHref={pageHref} />
          <p className="m-0 text-metadata text-muted">Sign-ins are kept for 90 days.</p>
        </>
      ) : signIns.data.data.total > 0 ? (
        <EmptyState
          headingLevel={3}
          title="This page is past the end of the sign-ins"
          description={`This user has ${countLabel(signIns.data.data.total, 'sign-in')} in the last 90 days.`}
          actions={<AppLink href={pageHref(1)} className="text-link hover:text-link-hover">Back to first page</AppLink>}
        />
      ) : (
        <EmptyState headingLevel={3} title="No sign-ins in the last 90 days." />
      )}
    </Surface>
  )
}

type Row = UserSignIn | { skeleton: true }

const skeletonRows: Row[] = [{ skeleton: true }, { skeleton: true }, { skeleton: true }]

const utcMinute = (timestamp: string) => new Date(timestamp).toISOString().slice(0, 16).replace('T', ' ')

/** A placeholder bar in a loading row's cell. */
const bar = <span aria-hidden="true" className="inline-block h-3 w-16 rounded-pill bg-rule align-middle" />

function When({ signIn }: { signIn: UserSignIn }) {
  return <time dateTime={signIn.signedInAt}>{utcMinute(signIn.signedInAt)}</time>
}

function Address({ signIn }: { signIn: UserSignIn }) {
  return signIn.ipAddress ?? <span className="text-muted">Unknown</span>
}

/** The raw user agent behind a disclosure, wrapped in monospace; a request without one says so. */
function UserAgent({ signIn }: { signIn: UserSignIn }) {
  if (signIn.userAgent === null) return <span className="text-metadata text-muted">No user agent</span>
  return (
    <details className="text-metadata">
      <summary className="cursor-pointer text-link hover:text-link-hover">User agent</summary>
      <code className="mt-1 block font-mono wrap-anywhere">{signIn.userAgent}</code>
    </details>
  )
}

/**
 * From the `panel` width: the sign-ins, or loading rows, as a table whose second row per sign-in spans every column with
 * its user agent. Paper's `Table` has no row that spans its columns, so this is a native table in its styles.
 */
function SignInTable({ rows }: { rows: Row[] }) {
  return (
    <table className="w-full border-collapse border-y border-rule text-ink tabular-nums @max-panel:hidden">
      <caption className="sr-only">Sign-ins</caption>
      <thead>
        <tr>
          <th scope="col" className="border-b border-rule px-field-x py-field-y text-start align-bottom text-metadata leading-label font-semibold text-muted">When (UTC)</th>
          <th scope="col" className="border-b border-rule px-field-x py-field-y text-start align-bottom text-metadata leading-label font-semibold text-muted">Browser</th>
          <th scope="col" className="border-b border-rule px-field-x py-field-y text-start align-bottom text-metadata leading-label font-semibold text-muted">Device OS</th>
          <th scope="col" className="border-b border-rule px-field-x py-field-y text-start align-bottom text-metadata leading-label font-semibold text-muted">Method</th>
          <th scope="col" className="border-b border-rule px-field-x py-field-y text-start align-bottom text-metadata leading-label font-semibold text-muted">IP address</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => 'skeleton' in row ? (
          <tr key={index} className="border-b border-rule">
            {[1, 2, 3, 4, 5].map(cell => <td key={cell} className="px-field-x py-field-y">{bar}</td>)}
          </tr>
        ) : (
          <Fragment key={`${row.signedInAt}-${index}`}>
            <tr>
              <td className="px-field-x pt-field-y align-top"><When signIn={row} /></td>
              <td className="px-field-x pt-field-y align-top">{row.browser}</td>
              <td className="px-field-x pt-field-y align-top">{row.os}</td>
              <td className="px-field-x pt-field-y align-top">{row.method}</td>
              <td className="px-field-x pt-field-y align-top wrap-anywhere"><Address signIn={row} /></td>
            </tr>
            <tr className="border-b border-rule">
              <td colSpan={5} className="px-field-x pt-1 pb-field-y"><UserAgent signIn={row} /></td>
            </tr>
          </Fragment>
        ))}
      </tbody>
    </table>
  )
}

/** Below the `panel` width: each sign-in, or loading row, as its browser, OS and method over its time and address. */
function SignInList({ rows }: { rows: Row[] }) {
  return (
    <ol aria-label="Sign-ins" className="m-0 grid list-none divide-y divide-rule border-y border-rule p-0 @panel:hidden">
      {rows.map((row, index) => 'skeleton' in row ? (
        <li key={index} className="grid gap-2 py-3">{bar}{bar}</li>
      ) : (
        <li key={`${row.signedInAt}-${index}`} className="grid gap-0.5 py-3 wrap-anywhere">
          <span className="text-sm">{row.browser} · {row.os} · {row.method}</span>
          <span className="text-metadata text-muted"><When signIn={row} /> UTC · <Address signIn={row} /></span>
          <UserAgent signIn={row} />
        </li>
      ))}
    </ol>
  )
}

function SignInPager({ page, shown, total, pageHref }: { page: number; shown: number; total: number; pageHref: (page: number) => string }) {
  const first = (page - 1) * userSignInsPageSize + 1
  const pages = Math.ceil(total / userSignInsPageSize)
  const footer = listFooter()
  return (
    <div className={footer.root()}>
      <p className={footer.summary()}>{numberFormat.format(first)}–{numberFormat.format(first + shown - 1)} of {countLabel(total, 'sign-in')}</p>
      {pages > 1 ? <Pagination label="Sign-in pages" totalPages={pages} currentPage={page} getHref={pageHref} renderLink={renderLink} compact /> : null}
    </div>
  )
}
