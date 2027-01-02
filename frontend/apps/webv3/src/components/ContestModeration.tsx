import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { getRouteApi, useRouter, useRouterState } from '@tanstack/react-router'
import type { ModerationParticipant } from 'api-client'
import { Button, EmptyState, Loading, buttonClassName, PageHeader, Pagination, SectionHeading, type NavigationLinkProps, type TabbarItem, cn, usePaperForm } from 'paper-ui'
import { ChevronLeftIcon, ClockIcon, MagnifyingGlassIcon, TrophyIcon, XMarkIcon, iconClassName } from 'paper-ui/icons'
import { moderationLogs, moderationPageSize, moderationParticipant, moderationParticipants, useLanguageNames } from '../lib/contest-moderation'
import { countLabel, formatDate, formatTracking, logDay, logName, pointsUnit, scoreFormat } from '../lib/format'
import { contestBoardQuery } from '../lib/leaderboard'
import { useLinks } from '../lib/links'
import { stringifySearch } from '../lib/search'
import { viewerQueryOptions } from '../lib/session'
import { useSidebarRail } from '../lib/sidebar'
import { Avatar } from './Avatar'
import { Detail, ListDetail } from './ListDetail'
import { ManagementShell } from './ManagementShell'
import { ContestAudit, ParticipantHistory } from './ModerationAudit'
import { ModerationLogEditor } from './ModerationLogEditor'
import { ModerationLog } from './ModerationLog'
import { ModerationRegistration, type ModerationContest } from './ModerationRegistration'
import { DelayedPendingView, NotFoundView } from './StatusViews'
import { AppLink, renderLink } from './router-link'

declare module '@tanstack/react-router' {
  interface HistoryState {
    fromModerationParticipant?: boolean
    fromModerationLog?: boolean
    previousParticipant?: string
  }
}

const route = getRouteApi('/contests/$id/moderation')
type Target = ReturnType<typeof route.useSearch> & { contest: string }
const href = ({ contest, ...search }: Target) => `/contests/${contest}/moderation${stringifySearch(search)}`

function Pages({ label, page, total, to, replace, loading, loadingLabel }: {
  label: string; page: number; total: number; to: (page: number) => Target; replace?: boolean; loading?: boolean; loadingLabel?: string
}) {
  const pages = Math.ceil(total / moderationPageSize)
  const link = replace
    ? (props: NavigationLinkProps) => renderLink({ ...props, replace: true, state: true })
    : renderLink
  const pager = page > Math.max(1, pages)
    ? <AppLink href={href(to(1))} replace={replace} state={replace ? true : undefined}>Back to first page</AppLink>
    : pages > 1
      ? <Pagination label={label} currentPage={page} totalPages={pages} getHref={n => href(to(n))} renderLink={link} compact />
      : null
  if (!pager && !loadingLabel) return null
  return (
    <div className={pager || loading ? 'flex items-center gap-3' : 'sr-only'}>
      {pager ? <div className={cn('transition-opacity', loading && 'opacity-faded')}>{pager}</div> : null}
      {loadingLabel ? <Loading size="small" active={Boolean(loading)} label={loadingLabel} /> : null}
    </div>
  )
}

function Failed({ retry }: { retry: () => void }) {
  return <EmptyState headingLevel={2} title="Couldn’t load contest data" actions={<Button onClick={retry}>Try again</Button>} />
}

export function ContestModeration() {
  const rail = useSidebarRail()
  const { id } = route.useParams()
  const { q, page, participant, audit } = route.useSearch()
  const links = useLinks()
  const viewer = useQuery({ ...viewerQueryOptions(), refetchOnWindowFocus: 'always' })
  const access = useQuery(moderationParticipants(id, '', 1))
  const board = useQuery(contestBoardQuery(id))
  if (viewer.isError || viewer.data?.status !== 'signed-in' || access.data?.kind === 'not-found' || board.data?.kind === 'none') return <NotFoundView />
  if (access.isError || access.data?.kind === 'unavailable') return <Failed retry={() => void access.refetch()} />
  if (board.isError || board.data?.kind === 'unavailable') return <Failed retry={() => void board.refetch()} />
  if (!access.data || !board.data) return <DelayedPendingView />
  const { title, allowed_languages: allowed, owner_user_id: owner } = board.data.board.contest
  const editor = viewer.data.role === 'admin' || viewer.data.userId === owner ? viewer.data.userId : undefined
  const languages = allowed?.map(language => language.code) ?? null
  const { minLanguages, maxLanguages } = access.data.data
  const base = { contest: id, q, page, participant }
  const sections = [{
    id: 'moderation', title: 'Moderation', links: [
      { id: 'rank', label: 'Leaderboard', icon: <TrophyIcon className={iconClassName()} />, href: href(base), current: !audit },
      { id: 'audit', label: 'Audit log', icon: <ClockIcon className={iconClassName()} />, href: href({ ...base, audit: 1 }), current: Boolean(audit) },
    ],
  }]
  return (
    <ManagementShell
      key={viewer.data.userId + id}
      viewer={viewer.data}
      label="Contest moderation"
      rail={rail}
      sidebarLabel="Contest sections"
      sections={sections}
      listDetail
      action={<AppLink href={links.contest(id)} className={buttonClassName({ variant: 'outline' })}>Back to site</AppLink>}
    >
      {audit
        ? <ContestAudit base={base} page={audit} title={title} />
        : <Leaderboard editor={editor} contest={{ id, title, languages, minLanguages, maxLanguages }} />}
    </ManagementShell>
  )
}

function Leaderboard({ contest, editor }: { contest: ModerationContest; editor?: string }) {
  const { q = '', page: requested = 1, participant, registration } = route.useSearch()
  const previous = useRouterState({ select: state => state.location.state.previousParticipant })
  const result = useQuery({ ...moderationParticipants(contest.id, q, requested), placeholderData: keepPreviousData })
  const page = result.data?.page ?? requested
  const filter = { contest: contest.id, q: result.data?.query || undefined }
  const data = result.data?.kind === 'found' && !result.isError ? result.data.data : undefined
  const refreshing = result.isPlaceholderData
  const searching = refreshing && q !== (result.data?.query ?? '')
  const listed = participant ? data?.participants.find(user => user.user_id === participant) : undefined
  const editingRegistration = Boolean(participant && registration)
  const needsLookup = Boolean(participant && !editingRegistration && data && !listed)
  const lookup = useQuery({ ...moderationParticipant(contest.id, participant ?? ''), enabled: needsLookup })
  const lookupData = lookup.data?.kind === 'found' && !lookup.isError ? lookup.data.data : undefined
  const found = listed ?? (participant ? lookupData?.participants.find(user => user.user_id === participant) : undefined)
  const fallback = (refreshing && previous ? data?.participants.find(user => user.user_id === previous) : undefined) ?? data?.participants[0]
  const selected = participant ? found : fallback
  const lookupPending = needsLookup && lookup.isPending
  const lookupFailed = needsLookup && !lookup.isPending && !lookupData
  const registrationOpen = (needsLookup ? lookupData : data)?.registration_changes_open
  const { languages } = useLanguageNames()
  const navigate = route.useNavigate()
  const router = useRouter()
  const editable = registrationOpen && !!languages
  async function edit(user: ModerationParticipant) {
    const base = (previous: ReturnType<typeof route.useSearch>) => ({
      ...previous,
      q: filter.q,
      page,
      participant: user.user_id,
    })
    if (participant !== user.user_id) {
      await navigate({ search: base, replace: true, resetScroll: false })
      router.history.flush()
      const params = new URLSearchParams(router.state.location.searchStr)
      if (
        router.state.location.pathname !== `/contests/${contest.id}/moderation`
        || router.state.matches.some(match => match.status !== 'success' || ('globalNotFound' in match && Boolean(match.globalNotFound)))
        || params.get('participant') !== user.user_id
        || params.has('audit')
      ) return
    }
    await navigate({
      search: previous => ({ ...base(previous), registration: page }),
      state: { fromModerationParticipant: true },
      resetScroll: false,
    })
  }
  const empty = participant ? 'Participant not in this contest' : filter.q ? 'No matching participants' : 'No participants'
  const list = (
    <section aria-label="Leaderboard" className="grid min-w-0 content-start gap-4 px-gutter py-frame-top lg:px-4 lg:py-5">
      <PageHeader title={contest.title} />
      <div className="flex items-center justify-between gap-2">
        <SectionHeading level={2} title="Leaderboard" />
        <div className="flex items-center gap-2 text-metadata text-muted">
          <Loading size="small" active={refreshing} label={searching ? 'Searching participants' : 'Loading participants'} />
          {data ? <span className={cn('transition-opacity', refreshing && 'opacity-faded')}>{data.total_size} total</span> : null}
        </div>
      </div>
      <ParticipantSearch key={q} query={q} selected={selected?.user_id} />
      {result.isPending ? <DelayedPendingView /> : !data ? <Failed retry={() => void result.refetch()} /> : (
        <div aria-busy={refreshing || undefined} className={cn('grid gap-4 transition-opacity', refreshing && 'opacity-faded')}>
          {!selected && !lookupPending && !lookupFailed ? <p className="text-sm text-muted lg:hidden">{empty}</p> : null}
          <ul aria-label="Participants" className="-mx-2 m-0 grid list-none gap-1 p-0">
            {data.participants.map(user => (
              <li key={user.user_id}>
                <AppLink
                  href={href({ ...filter, page, participant: user.user_id })}
                  aria-current={user === selected ? 'page' : undefined}
                  className={cn('flex items-center gap-3 px-2 py-2 text-sm text-ink no-underline',
                    'not-aria-[current=page]:hover:bg-raised aria-[current=page]:bg-action-soft')}
                >
                  <span className="font-semibold tabular-nums text-muted">{user.rank}</span>
                  <Avatar userId={user.user_id} name={user.display_name} size="nav" />
                  <span className="grid min-w-0 flex-1">
                    <span className="truncate font-semibold">{user.display_name}</span>
                    <span className="text-metadata text-muted">{countLabel(user.log_count, 'log')}</span>
                  </span>
                  <span className="tabular-nums">{scoreFormat.format(user.score)} pts</span>
                </AppLink>
              </li>
            ))}
          </ul>
          <Pages label="Participant pages" page={page} total={data.total_size} replace={editingRegistration}
            to={page => editingRegistration
              ? { ...filter, page, participant, registration }
              : { ...filter, page, participant: undefined }} />
        </div>
      )}
    </section>
  )
  return (
    <ListDetail list={list} open={Boolean(participant && (selected || registration || lookupPending || lookupFailed))}>
      {participant && registration ? (
        <ModerationRegistration key={participant} contest={contest} participant={participant} page={registration}
          initial={listed} registrationOpen={data?.registration_changes_open} wait={result.isPending} />
      ) : lookupPending ? <DelayedPendingView />
        : lookupFailed ? <Failed retry={() => void lookup.refetch()} />
        : selected ? <Participant key={selected.user_id} user={selected} selection={{ ...filter, page, participant: selected.user_id }}
          contestId={contest.id} editor={registrationOpen ? editor : undefined} edit={editable ? () => void edit(selected) : undefined} />
        : data ? <EmptyState headingLevel={1} title={empty} />
        : null}
    </ListDetail>
  )
}

function ParticipantSearch({ query, selected }: { query: string; selected?: string }) {
  const navigate = route.useNavigate()
  const search = (q: string) => navigate({
    search: { q: q.trim() || undefined },
    state: selected ? { previousParticipant: selected } : undefined,
  })
  const form = usePaperForm({ defaultValues: { q: query }, onSubmit: ({ value }) => search(value.q) })
  return (
    <form.AppForm>
      <form.Form role="search" aria-label="Leaderboard">
        <form.AppField name="q">
          {field => <field.Input type="search" label="Participant name" labelVisibility="screen-reader" placeholder="Participant name"
            maxLength={255} icon={<MagnifyingGlassIcon className={iconClassName('compact')} />}
            action={field.state.value ? {
              label: 'Clear search', icon: <XMarkIcon className={iconClassName('compact')} />,
              onClick: () => { field.handleChange(''); if (query) void search('') },
            } : undefined} />}
        </form.AppField>
      </form.Form>
    </form.AppForm>
  )
}

function Participant({ user, selection, contestId, edit, editor }: {
  user: ModerationParticipant; selection: Target; contestId: string; edit?: () => void; editor?: string
}) {
  const { history } = route.useSearch()
  const navigating = useRouterState({ select: state => state.status === 'pending' })
  const { languageNames } = useLanguageNames()
  const header = (
    <>
      <AppLink href={href({ ...selection, participant: undefined })} className="mb-4 inline-flex items-center gap-1 text-link lg:hidden">
        <ChevronLeftIcon className={iconClassName('compact')} />Leaderboard
      </AppLink>
      <PageHeader title={<span className="flex min-w-0 items-center gap-3"><Avatar userId={user.user_id} name={user.display_name} size="lg" /><span className="min-w-0 break-words">{user.display_name}</span></span>}
        actions={edit ? <Button variant="outline" disabled={navigating} onClick={edit}>Update registration</Button> : null}
        lead={[`#${user.rank}`, `${scoreFormat.format(user.score)} ${pointsUnit(user.score)}`, countLabel(user.log_count, 'log'), languageNames(user.language_codes)].join(' · ')} />
    </>
  )
  const tabs = [
    { id: 'logs', label: 'Logs', href: href(selection), current: !history },
    { id: 'audit', label: 'Audit log', href: href({ ...selection, history: 1 }), current: Boolean(history) },
  ]
  return history ? (
    <Detail label="Participant" header={header} tabs={tabs}>
      <ParticipantHistory contestId={contestId} userId={user.user_id} page={history} selection={selection} />
    </Detail>
  ) : <ParticipantLogs editor={editor} contestId={contestId} userId={user.user_id} selection={selection} header={header} tabs={tabs} />
}

function ParticipantLogs({ contestId, userId, selection, header, tabs, editor }: {
  contestId: string; userId: string; selection: Target; header: React.ReactNode; tabs: TabbarItem[]; editor?: string
}) {
  const { logs: requested = 1, log, editLog } = route.useSearch()
  const result = useQuery(moderationLogs(contestId, userId, requested))
  const logs = result.data?.page ?? requested
  const data = result.data?.kind === 'found' && !result.isError ? result.data.data : undefined
  const refreshing = result.isPlaceholderData
  const selected = data?.logs.find(item => item.id === log)
  const close = href({ ...selection, logs })
  if (editLog && selected && editor && logs === requested) {
    return <ModerationLogEditor key={selected.id} log={selected} viewerId={editor} contestId={contestId} page={logs} />
  }
  return (
    <Detail label="Participant" header={header} tabs={tabs} inspector={selected ? {
      label: 'Log details',
      rows: <ModerationLog key={contestId + selected.id} log={selected} close={close}
        edit={editor ? href({ ...selection, logs, log, editLog: true }) : undefined} />,
    } : undefined}>
      {result.isPending ? <DelayedPendingView /> : !data ? <Failed retry={() => void result.refetch()} /> : (
        <>
          {data.total_size === 0 ? <EmptyState headingLevel={3} variant="plain" title="No logs in this contest." /> : null}
          <ul aria-label="Contest logs" aria-busy={refreshing || undefined}
            className={cn('m-0 mb-4 grid list-none divide-y divide-rule-subtle p-0 transition-opacity', refreshing && 'opacity-faded')}>
            {data.logs.map(item => (
              <li key={item.id}>
                <AppLink id={item.id} href={selected === item ? close : href({ ...selection, logs, log: item.id })}
                  aria-current={selected === item ? 'page' : undefined} resetScroll={false}
                  className="grid grid-cols-content-end items-center gap-3 px-2 py-4 text-ink no-underline hover:bg-raised aria-[current=page]:bg-action-soft">
                  <span className="grid min-w-0 gap-1">
                    <time className="text-metadata text-muted" dateTime={item.created_at}>{formatDate(logDay(item.created_at))}</time>
                    <span className="truncate font-semibold">{logName(item)}</span>
                    <span className="text-sm text-muted">{item.language.name} · {item.activity.name} · {formatTracking(item)}</span>
                  </span>
                  <span className="font-semibold tabular-nums">{scoreFormat.format(item.score)} <span className="text-metadata text-muted">pts</span></span>
                </AppLink>
              </li>
            ))}
          </ul>
          <Pages label="Log pages" page={logs} total={data.total_size} to={logs => ({ ...selection, logs })}
            loading={refreshing} loadingLabel="Loading logs" />
        </>
      )}
    </Detail>
  )
}
