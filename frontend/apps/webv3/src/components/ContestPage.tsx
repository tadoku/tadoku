import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Button, EmptyState, PageHeader, StatusTag, buttonClassName } from 'paper-ui'
import { canModerateContestQuery, contestsHref } from '../lib/contests'
import { formatDate, formatPeriod } from '../lib/format'
import { contestBoardQuery, contestPhase, readDay, type ContestBoard } from '../lib/leaderboard'
import { useLinks } from '../lib/links'
import { noFilters, type ProfileFilters } from '../lib/contest-filters'
import { stringifySearch } from '../lib/search'
import { useParticipation } from '../lib/registration'
import { ContestBoardBody, RoundStatus } from './ContestLeaderboard'
import { ContestUpdates } from './ContestUpdates'
import { PageActions } from './PageActions'
import { PendingView } from './StatusViews'
import { PageTabs } from './PageTabs'
import { renderLink } from './router-link'
export type ContestView = 'standings' | 'updates'

/** A contest's page: its standings or its updates, with the actions this viewer may take. Filters narrow the standings. */
export function ContestPage({ contestId, view, page, filters = noFilters }: { contestId: string; view: ContestView; page: number; filters?: ProfileFilters }) {
  const board = useQuery(contestBoardQuery(contestId))

  if (board.isPending) return <PendingView />
  if (board.data?.kind === 'board') {
    return <ContestBoardPage board={board.data.board} readAt={board.dataUpdatedAt} view={view} page={page} filters={filters} />
  }
  if (board.data?.kind === 'none') return <ContestNotFound />
  return (
    <EmptyState
      headingLevel={1}
      title="This contest could not be loaded"
      actions={<Button variant="outline" loading={board.isFetching} onClick={() => void board.refetch()}>Try again</Button>}
    />
  )
}

export function ContestNotFound() {
  return (
    <EmptyState
      headingLevel={1}
      title="Contest not found"
      description="This link doesn’t match a contest."
      actions={<Link className={buttonClassName()} to={contestsHref.official()}>Browse contests</Link>}
    />
  )
}

/**
 * Joining is the primary action. `PageActions` moves the rest into the Contest
 * options menu when the header is too narrow for them. Anonymous visitors who join are sent to log in first.
 */
function ContestBoardPage({ board, readAt, view, page, filters }: { board: ContestBoard; readAt: number; view: ContestView; page: number; filters: ProfileFilters }) {
  const links = useLinks()
  const { contest } = board
  const longTitle = [...contest.title].length > 80
  const phase = contestPhase(contest, readDay(readAt))
  const { viewer, registered } = useParticipation(contest.id)
  const banned = viewer?.status === 'banned'
  const admin = viewer?.status === 'signed-in' && viewer.role === 'admin'
  const moderatorId = viewer?.status === 'signed-in'
    && (admin || (!contest.official && viewer.userId === contest.owner_user_id))
    ? viewer.userId
    : undefined
  const moderation = useQuery(canModerateContestQuery(contest.id, moderatorId))

  const options = [
    ...(registered && !phase.ended ? [{ id: 'registration', label: 'Update registration', href: links.joinContest(contest.id) }] : []),
    ...(admin ? [{ id: 'scoring', label: 'Scoring rules', href: links.contestScoring(contest.id) }] : []),
    ...(moderation.data ? [{ id: 'moderation', label: 'Moderation', href: links.contestModeration(contest.id) }] : []),
  ]
  const join = phase.registrationOpen && !registered && !banned
  const actions = join || options.length > 0
    ? (
      <PageActions
        label="Contest options"
        primary={join ? [{ id: 'join', label: 'Join contest', variant: 'default', href: links.joinContest(contest.id) }] : []}
        secondary={options}
      />
    )
    : null

  return (
    <div>
      <PageHeader
        backLink={contest.official
          ? { href: contestsHref.official(), label: 'Official contests' }
          : { href: contestsHref.community(), label: 'Community contests' }}
        renderLink={renderLink}
        title={contest.title}
        lead={`${formatPeriod(contest)}${phase.registrationOpen ? ` · Registration closes ${formatDate(contest.registration_end)}` : ''}`}
        status={<><RoundStatus phase={phase} />{contest.private ? <StatusTag>Unlisted</StatusTag> : null}</>}
        className="mb-5"
        classNames={{
          main: 'flex-nowrap',
          title: longTitle ? 'max-tablet:text-section max-tablet:leading-section max-tablet:tracking-section' : undefined,
          actions: 'max-md:my-page-actions-trim',
          lead: 'tablet:hidden',
        }}
        actions={actions}
      />
      <PageTabs
        label="Contest views"
        links={[
          { id: 'standings', label: 'Leaderboard', href: links.contest(contest.id), current: view === 'standings' },
          { id: 'updates', label: 'Activity', href: links.contestUpdates(contest.id), current: view === 'updates' },
        ]}
      />
      {view === 'standings' ? (
        <ContestBoardBody
          board={board}
          phase={phase}
          readAt={readAt}
          page={page}
          filters={filters}
          href={(next, applied) => `${links.contest(contest.id, next)}${stringifySearch(applied)}`}
        />
      ) : <ContestUpdates contest={contest} page={page} />}
    </div>
  )
}

