import { useQuery } from '@tanstack/react-query'
import type { ImmersionContestView } from 'api-client'
import { Button, DescriptionList, EmptyState, Flash, SectionHeading, StatusTag, typography, type DescriptionListItem, touchTarget } from 'paper-ui'
import { useEffect, useState, type ReactNode } from 'react'
import { countLabel, formatDate, formatPeriod, numberFormat } from '../lib/format'
import { latestBoardQuery, leaderboardHref, standingsQuery, contestPhase, readDay, type ContestBoard, type ContestPhase } from '../lib/leaderboard'
import { useLinks } from '../lib/links'
import { filterCount, type ProfileFilters } from '../lib/contest-filters'
import { stringifySearch } from '../lib/search'
import { useParticipation } from '../lib/registration'
import { Avatar } from './Avatar'
import { LeaderboardFrame } from './LeaderboardPage'
import { StandingsBoard } from './StandingsBoard'
import { AppLink } from './router-link'
import { PageActions } from './PageActions'
export function RoundStatus({ phase }: { phase: ContestPhase }) {
  if (phase.ended) return <StatusTag>Ended</StatusTag>
  return phase.started ? <StatusTag tone="success">Live now</StatusTag> : <StatusTag tone="information">Upcoming</StatusTag>
}

/** The latest official contest's board, or why there is none. */
export function LatestLeaderboard({ page, filters }: { page: number; filters: ProfileFilters }) {
  const latest = useQuery(latestBoardQuery())
  const today = readDay(latest.dataUpdatedAt)
  const currentYear = Number(today.slice(0, 4))

  if (latest.data?.kind === 'board') return <LatestBoard board={latest.data.board} readAt={latest.dataUpdatedAt} page={page} filters={filters} />
  return (
    <LeaderboardFrame period="latest" currentYear={currentYear}>
      {latest.data?.kind === 'none' ? (
        <EmptyState
          headingLevel={2}
          title="No official contest yet"
          description="The latest official round appears here once it’s scheduled. Yearly and all-time standings are still available."
        />
      ) : (
        <EmptyState
          headingLevel={2}
          title="The latest contest could not be loaded"
          actions={<Button variant="outline" loading={latest.isFetching} onClick={() => void latest.refetch()}>Try again</Button>}
        />
      )}
    </LeaderboardFrame>
  )
}

/** The latest contest's board, offering to join while registration is open. */
function LatestBoard({ board, readAt, page, filters }: { board: ContestBoard; readAt: number; page: number; filters: ProfileFilters }) {
  const links = useLinks()
  const { contest } = board
  const today = readDay(readAt)
  const phase = contestPhase(contest, today)
  const { viewer, registered } = useParticipation(contest.id)

  const actions = phase.registrationOpen && !registered && viewer?.status !== 'banned'
    ? <PageActions label="Leaderboard actions" primary={[{ id: 'join', label: 'Join contest', variant: 'default', href: links.joinContest(contest.id) }]} />
    : null

  return (
    <LeaderboardFrame period="latest" currentYear={Number(today.slice(0, 4))} actions={actions}>
      <ContestBoardBody
        board={board}
        phase={phase}
        readAt={readAt}
        page={page}
        filters={filters}
        href={(next, applied) => `${leaderboardHref.latest(next)}${stringifySearch(applied)}`}
        title={contest.title}
        status={<RoundStatus phase={phase} />}
        asideLink={<AppLink className={touchTarget({ className: 'mt-4 inline-block text-link hover:text-link-hover' })} href={links.contest(contest.id)}>Contest details</AppLink>}
      />
    </LeaderboardFrame>
  )
}

/** A contest's notices, standings under the address's filters and conditions. */
export function ContestBoardBody({ board, phase, readAt, page, filters, href, title, status, asideLink }: {
  board: ContestBoard
  phase: ContestPhase
  /** When the board was read, which starts the countdown so the server and hydration render the same time. */
  readAt: number
  page: number
  filters: ProfileFilters
  /** The board's page under some filters. */
  href: (page: number, filters: ProfileFilters) => string
  /** The standings sheet's visible heading; without one the page's tab names the standings. */
  title?: string
  status?: ReactNode
  /** The link that closes the conditions section. */
  asideLink?: ReactNode
}) {
  const links = useLinks()
  const { contest } = board
  // The conditions count the whole field, which the unfiltered board's first page already holds.
  const standings = useQuery(standingsQuery({ kind: 'contest', contestId: contest.id }, filterCount(filters) ? 1 : page))

  return (
    <>
      {phase.ended ? (
        <Flash className="mt-5" variant="warning">
          This contest has already ended and does not accept any new participants.
        </Flash>
      ) : null}
      <div className="mt-5 grid grid-cols-workspace items-start gap-8 *:min-w-0 max-lg:grid-cols-workspace-narrow max-lg:gap-6 max-tablet:grid-cols-single">
        <div>
          <StandingsBoard
            scope={{ kind: 'contest', contestId: contest.id }}
            page={page}
            filters={filters}
            label={title ?? 'Standings'}
            heading={title ? (
              <SectionHeading
                level={2}
                className="m-0 gap-y-0"
                classNames={{ title: 'text-heading max-md:text-lg' }}
                title={title}
                status={status}
              />
            ) : null}
            caption={`Standings in ${contest.title}`}
            href={href}
            profileHref={(userId, applied) => `${links.contestProfile(contest.id, userId)}${stringifySearch(applied)}`}
            count="participants"
            empty={{
              title: 'No participants yet',
              description: phase.started ? undefined : 'Scores begin when the round starts.',
            }}
          />
        </div>
        <aside className="min-w-0 pt-1 text-sm leading-170 wrap-anywhere [&_p]:mb-4 [&_p]:mt-0 [&>p]:text-muted [&>section+section]:mt-7 [&>section+section]:border-t [&>section+section]:border-rule [&>section+section]:pt-6 [&_h2]:mb-3 [&_h2]:mt-0 [&_h2]:font-display [&_h2]:text-component [&_h2]:leading-component [&_h2]:font-bold">
          <section aria-labelledby="standings-conditions">
            <h2 id="standings-conditions" className={typography({ role: 'component' })}>About this contest</h2>
            {contest.description ? <p className="whitespace-pre-line">{contest.description}</p> : null}
            <LiveContestFacts
              key={contest.id}
              contest={contest}
              phase={phase}
              readAt={readAt}
              participants={standings.data?.ok ? standings.data.data.total_size : undefined}
            />
            {asideLink}
          </section>
        </aside>
      </div>
    </>
  )
}

/**
 * The contest's facts with a countdown to its start or end, the UTC clock and the standings' participant count.
 * The clock starts at `readAt` and ticks each second after hydration until the contest's last UTC second has passed.
 */
function LiveContestFacts({ contest, phase, readAt, participants }: {
  contest: ImmersionContestView
  phase: ContestPhase
  readAt: number
  participants: number | undefined
}) {
  const start = Date.parse(`${contest.contest_start}T00:00:00Z`)
  const end = Date.parse(`${contest.contest_end}T00:00:00Z`) + 86_400_000
  const now = useClock(readAt, end)

  const clock = now < end
    ? [
      { label: now < start ? 'Starting in' : 'Ending in', value: countdown((now < start ? start : end) - now) },
      { label: 'Tadoku time', value: utcTime(now) },
    ]
    : []
  const count = participants === undefined ? [] : [{ label: 'Participants', value: numberFormat.format(participants) }]
  return <ContestFacts contest={contest} phase={phase} live={[...clock, ...count]} />
}

/**
 * The time from `readAt`, then the browser's clock: once right after mounting, which also replaces a cached read's
 * older time, and each second after that until `until`.
 */
function useClock(readAt: number, until: number) {
  const [now, setNow] = useState(readAt)
  const ended = now >= until
  // oxlint-disable-next-line paper/no-effect -- Synchronize the owned countdown with the browser clock; cleanup cancels its timer.
  useEffect(() => {
    if (ended) return
    let timer: ReturnType<typeof setTimeout>
    const tick = () => {
      const time = Date.now()
      setNow(time)
      // oxlint-disable-next-line paper/no-effect -- Owned timer; the enclosing effect cancels it on cleanup.
      timer = setTimeout(tick, 1000 - time % 1000)
    }
    // oxlint-disable-next-line paper/no-effect -- Owned timer; the enclosing effect cancels it on cleanup.
    timer = setTimeout(tick, 0)
    return () => clearTimeout(timer)
  }, [ended])
  return now
}

/** Whole days, hours and minutes left, for example `3 days, 4 hr, 12 min`. */
function countdown(milliseconds: number) {
  const minutes = Math.round(milliseconds / 60_000)
  const days = Math.floor(minutes / 1440)
  return `${countLabel(days, 'day')}, ${Math.floor(minutes % 1440 / 60)} hr, ${minutes % 60} min`
}

/** For example `15 Nov 2026, 14:03:09 UTC`. */
function utcTime(milliseconds: number) {
  const instant = new Date(milliseconds).toISOString()
  return `${formatDate(instant.slice(0, 10))}, ${instant.slice(11, 19)} UTC`
}

/**
 * A contest's dates, registration, eligibility, listing and organizer. Dates are UTC calendar days. `live` facts follow
 * the registration.
 */
export function ContestFacts({ contest, phase, live = [] }: { contest: ImmersionContestView; phase: ContestPhase; live?: DescriptionListItem[] }) {
  const links = useLinks()
  const organizer = contest.official
    ? 'Tadoku'
    : contest.owner_user_id
      ? (
        <span>
          <Avatar userId={contest.owner_user_id} name={contest.owner_user_display_name ?? '?'} size="sm" className="me-1.5" />
          <AppLink className="text-link hover:text-link-hover" href={links.profile(contest.owner_user_id)}>{contest.owner_user_display_name ?? 'Unknown user'}</AppLink>
        </span>
      )
      : contest.owner_user_display_name ?? 'Unknown user'
  return (
    <DescriptionList
      items={[
        { label: 'Dates', value: formatPeriod(contest) },
        { label: 'Registration', value: phase.registrationOpen ? `Open until ${formatDate(contest.registration_end)}` : 'Closed to new participants' },
        ...live,
        { label: 'Languages', value: contest.allowed_languages?.length ? contest.allowed_languages.map(language => language.name).join(', ') : 'No restrictions' },
        { label: 'Activities', value: contest.allowed_activities.map(activity => activity.name).join(', ') || 'No restrictions' },
        ...(contest.private ? [{ label: 'Listing', value: 'Unlisted: left out of contest lists, open to anyone with the link' }] : []),
        { label: 'Organized by', value: organizer },
      ]}
    />
  )
}
