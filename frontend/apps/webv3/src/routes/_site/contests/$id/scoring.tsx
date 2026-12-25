import { useQuery } from '@tanstack/react-query'
import { createFileRoute, notFound } from '@tanstack/react-router'
import { Button, EmptyState, buttonClassName } from 'paper-ui'
import { z } from '../../../../lib/zod'
import { ContestNotFound } from '../../../../components/ContestPage'
import { ContestScoring } from '../../../../components/ContestScoring'
import { utcToday } from '../../../../lib/format'
import { pageUnavailable } from '../../../../lib/page-status'
import { contestScoringQuery } from '../../../../lib/scoring'
import { loginRedirect, useLoginUrl, viewerQueryOptions } from '../../../../lib/session'
import { noindex } from '../../../../lib/page-meta'

const isContestId = (id: string) => z.guid().safeParse(id).success

/** Contest scoring is an administrator tool. Anonymous visitors are sent to log in. */
export const Route = createFileRoute('/_site/contests/$id/scoring')({
  head: () => ({ meta: [{ title: 'Contest scoring · Tadoku' }, noindex] }),
  loader: async ({ context, params, location }) => {
    if (!isContestId(params.id)) throw notFound()
    const viewer = await context.queryClient.ensureQueryData(viewerQueryOptions())
    if (viewer.status === 'anonymous') {
      throw await loginRedirect(location)
    }
    if (viewer.status === 'signed-in' && viewer.role === 'admin') {
      const scoring = await context.queryClient.ensureQueryData(contestScoringQuery(params.id, viewer.userId))
      if (!scoring.ok && scoring.reason === 'not-found') throw notFound()
      if (!scoring.ok && scoring.reason === 'unavailable') {
        pageUnavailable(context.queryClient, contestScoringQuery(params.id, viewer.userId))
      }
    }
    return { today: utcToday() }
  },
  notFoundComponent: ContestNotFound,
  component: Scoring,
})

function Scoring() {
  const { id } = Route.useParams()
  const { today } = Route.useLoaderData()
  const viewerQuery = useQuery(viewerQueryOptions())
  const loginUrl = useLoginUrl()
  const viewer = viewerQuery.data

  if (viewer?.status === 'signed-in' && viewer.role === 'admin') {
    return <ContestScoring key={viewer.userId} contestId={id} viewerId={viewer.userId} today={today} />
  }
  switch (viewer?.status) {
    case 'signed-in':
    case 'banned':
      return <EmptyState headingLevel={1} title="This feature is not yet available." />
    case 'anonymous':
      return (
        <EmptyState
          headingLevel={1}
          title="Sign in to manage contest scoring"
          actions={<a className={buttonClassName()} href={loginUrl}>Log in</a>}
        />
      )
    case 'unavailable':
    case undefined:
    default:
      return (
        <EmptyState
          headingLevel={1}
          title="Account service unavailable"
          description="We couldn’t check your session."
          actions={<Button onClick={() => void viewerQuery.refetch()}>Try again</Button>}
        />
      )
  }
}
