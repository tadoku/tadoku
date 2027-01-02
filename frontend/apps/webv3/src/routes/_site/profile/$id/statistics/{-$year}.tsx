import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link, notFound } from '@tanstack/react-router'
import { EmptyState } from 'paper-ui'
import { z } from '../../../../../lib/zod'
import { ProfileStatistics } from '../../../../../components/ProfileStatistics'
import { PendingView } from '../../../../../components/StatusViews'
import { prefetchOwnLogs, profileStatisticsQuery, profileStatisticsInput, profileSummaryQuery } from '../../../../../lib/profile'
import { filterCount, noFilters, parseFilters, toLogFilters } from '../../../../../lib/contest-filters'
import { activityDaysSearch } from '../../../../../lib/recent-activity'
import { viewerQueryOptions } from '../../../../../lib/session'
import { pageUnavailable } from '../../../../../lib/page-status'
import { pagedTitle, sharingMeta } from '../../../../../lib/page-meta'

export const Route = createFileRoute('/_site/profile/$id/statistics/{-$year}')({
  validateSearch: (search: Record<string, unknown>) => ({
    contests: z.int().min(1).optional().catch(undefined).parse(search.contests),
    days: activityDaysSearch.parse(search.days),
    ...parseFilters(search),
  }),
  loaderDeps: ({ search: { contests, days: _days, ...filters } }) => ({ page: contests ?? 1, filters }),
  loader: async ({ context: { queryClient }, params, deps }) => {
    const input = statisticsInput(params, deps.page, new Date().getUTCFullYear())
    const [result] = await Promise.all([
      queryClient.ensureQueryData(profileStatisticsQuery(input)),
      queryClient.ensureQueryData(profileSummaryQuery({ ...input, filters: toLogFilters(deps.filters) })),
      filterCount(deps.filters) ? queryClient.ensureQueryData(profileSummaryQuery({ ...input, filters: toLogFilters(noFilters) })) : null,
      prefetchOwnLogs(queryClient, params.id),
    ])
    if (result.status === 'not-found') throw notFound()
    if (result.status === 'unavailable') pageUnavailable(queryClient, profileStatisticsQuery(input))
    const name = result.profile.display_name
    return { year: input.year, name, description: `${name}’s Tadoku stats for ${input.year === 'all' ? 'all time' : input.year}.` }
  },
  head: ({ loaderData, match }) => ({
    meta: loaderData
      ? sharingMeta(loaderData.name, loaderData.description, pagedTitle(`Profile statistics · ${loaderData.name}`, match.loaderDeps.page))
      : [{ title: 'Profile · Tadoku' }],
  }),
  notFoundComponent: () => (
    <EmptyState
      headingLevel={1}
      title="Profile not found"
      description="No Tadoku account has this address."
      actions={<Link to="/" className="text-link hover:text-link-hover">Return home</Link>}
    />
  ),
  component: ProfileStatisticsPage,
})

/**
 * The requested profile and year; the year defaults to `currentYear`, the UTC year the loader read, as the API counts
 * years in UTC.
 */
function statisticsInput(params: { id: string; year?: string }, page: number, currentYear: number | 'all') {
  const year = params.year === undefined ? currentYear : params.year === 'all' ? 'all' : /^\d{4}$/.test(params.year) ? Number(params.year) : NaN
  const input = profileStatisticsInput.safeParse({ userId: params.id, year, page })
  if (!input.success) throw notFound()
  return input.data
}

function ProfileStatisticsPage() {
  const { page, filters } = Route.useLoaderDeps()
  const input = statisticsInput(Route.useParams(), page, Route.useLoaderData().year)
  const { data: viewer } = useQuery(viewerQueryOptions())
  const { data: result } = useQuery(profileStatisticsQuery(input))

  if (!result) return <PendingView />
  if (result.status !== 'found') {
    return <EmptyState headingLevel={1} title="Profile unavailable" description="Try reloading this page." />
  }
  const owner = viewer?.status === 'signed-in' && viewer.userId === result.profile.id
  return <ProfileStatistics statistics={result} year={input.year} page={page} filters={filters} owner={owner} />
}
