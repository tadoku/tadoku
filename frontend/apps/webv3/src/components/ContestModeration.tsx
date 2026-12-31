import { useQuery } from '@tanstack/react-query'
import { getRouteApi, useRouterState } from '@tanstack/react-router'
import type { ModerationAuditEvent, ModerationParticipant, ModerationRegistrationChange } from 'api-client'
import { Button, EmptyState, Navbar, SkipLink, adminFrame, buttonClassName, PageHeader, Pagination, SectionHeading, Tabbar, type TabbarItem, ToastProvider, cn, usePaperForm } from 'paper-ui'
import { ChevronLeftIcon, MagnifyingGlassIcon, XMarkIcon, iconClassName } from 'paper-ui/icons'
import { useState } from 'react'
import { routeAnnouncerId } from '../lib/arrival'
import { moderationAudit, moderationLogs, moderationPageSize, moderationParticipants } from '../lib/contest-moderation'
import { countLabel, formatDate, formatTracking, logDay, logName, pointsUnit, scoreFormat, utcMinute } from '../lib/format'
import { contestBoardQuery } from '../lib/leaderboard'
import { useLinks } from '../lib/links'
import { contestLanguagesQuery } from '../lib/registration'
import { stringifySearch } from '../lib/search'
import { viewerQueryOptions } from '../lib/session'
import { AccountMenu, LogoutForm } from './AccountMenu'
import { HeaderBrand, MobileAccount } from './AppShell'
import { Avatar } from './Avatar'
import { Detail, ListDetail } from './ListDetail'
import { ModerationLog } from './ModerationLog'
import { ModerationRegistration, type ModerationContest } from './ModerationRegistration'
import { NotFoundView, PendingView } from './StatusViews'
import { AppLink, renderLink } from './router-link'

const route = getRouteApi('/contests/$id/moderation')
type Selection = ReturnType<typeof route.useSearch> & { contest: string }
const href = ({ contest, ...search }: Selection) => `/contests/${contest}/moderation${stringifySearch(search)}`

function Pages({ label, page, total, to }: {
  label: string; page: number; total: number; to: (page: number) => Selection
}) {
  const pages = Math.ceil(total / moderationPageSize)
  if (page > Math.max(1, pages)) return <AppLink href={href(to(1))}>Back to first page</AppLink>
  return pages > 1 ? (
    <Pagination label={label} currentPage={page} totalPages={pages} getHref={n => href(to(n))} renderLink={renderLink} compact />
  ) : null
}

function Failed({ retry }: { retry: () => void }) {
  return <EmptyState headingLevel={2} title="Couldn’t load contest data" actions={<Button onClick={retry}>Try again</Button>} />
}

export function ContestModeration() {
  const { id } = route.useParams()
  const { q, page, participant, audit } = route.useSearch()
  const links = useLinks()
  const viewer = useQuery({ ...viewerQueryOptions(), refetchOnWindowFocus: 'always' })
  const access = useQuery(moderationParticipants(id, '', 1))
  const board = useQuery(contestBoardQuery(id))
  const navigating = useRouterState({ select: state => state.status === 'pending' })
  if (viewer.isError || viewer.data?.status !== 'signed-in' || access.data?.kind === 'not-found' || board.data?.kind === 'none') return <NotFoundView />
  if (access.isError || access.data?.kind === 'unavailable') return <Failed retry={() => void access.refetch()} />
  if (board.isError || board.data?.kind === 'unavailable') return <Failed retry={() => void board.refetch()} />
  if (!access.data || !board.data) return <PendingView />
  const { title, allowed_languages: allowed } = board.data.board.contest
  const languages = allowed?.map(language => language.code) ?? null
  const { minLanguages, maxLanguages } = access.data.data
  const base = { contest: id, q, page, participant }
  const frame = adminFrame()
  const controls = (
    <>
      <PageHeader title={title} />
      <Tabbar label="Contest sections" renderLink={renderLink} links={[
        { id: 'rank', label: 'Leaderboard', href: href(base), current: !audit },
        { id: 'audit', label: 'Audit log', href: href({ ...base, audit: 1 }), current: Boolean(audit) },
      ]} />
    </>
  )
  const account = viewer.data
  return (
    <div className={frame.root({ class: 'isolate' })}>
      <SkipLink href="#main-content">Skip to content</SkipLink>
      <header className={frame.header()}>
        <Navbar contained label="Contest moderation" brand={<HeaderBrand />} brandHref="/" navigation={[]}
          isLoading={navigating} currentPath={href({ contest: id })} renderLink={renderLink}
          classNames={{ root: 'max-w-none', actions: 'min-w-0' }}
          actions={<div className="flex items-center gap-3">
            <AppLink href={links.contest(id)} className={buttonClassName({ variant: 'outline' })}>Back to site</AppLink>
            <AccountMenu viewer={account} className="max-lg:hidden" />
          </div>}
          mobileFooter={closeMenu => <MobileAccount viewer={account} closeMenu={closeMenu} />} />
        <LogoutForm viewer={account} />
      </header>
      <p id={routeAnnouncerId} role="status" className="sr-only" />
      <main id="main-content" className={frame.content({ class: 'p-0' })} tabIndex={-1} aria-busy={navigating}>
        <ToastProvider key={account.userId}>
          {audit
            ? <ContestAudit base={base} page={audit} controls={controls} />
            : <Leaderboard key={id} contest={{ id, title, languages, minLanguages, maxLanguages }} controls={controls} />}
        </ToastProvider>
      </main>
    </div>
  )
}

function Leaderboard({ contest, controls }: { contest: ModerationContest; controls: React.ReactNode }) {
  const { q = '', page = 1, participant } = route.useSearch()
  const base = { contest: contest.id }
  const filter = { ...base, q: q || undefined }
  const result = useQuery(moderationParticipants(contest.id, q, page))
  const data = result.data?.kind === 'found' && !result.isError ? result.data.data : undefined
  const selected = participant ? data?.participants.find(user => user.user_id === participant) : data?.participants[0]
  const [editing, setEditing] = useState<ModerationParticipant>()
  const { languages } = useLanguageNames()
  const navigate = route.useNavigate()
  const editable = data?.registration_changes_open && !!languages
  if (editing && ((!result.isPending && !editable) || editing.user_id !== (participant ?? selected?.user_id))) setEditing(undefined)
  function edit(user: ModerationParticipant) {
    if (!participant) void navigate({
      search: previous => ({ ...previous, participant: user.user_id }),
      replace: true,
      resetScroll: false,
    })
    setEditing(user)
  }
  const empty = participant ? 'Participant not on this page' : q ? 'No matching participants' : 'No participants'
  const list = (
    <section aria-label="Leaderboard" className="grid min-w-0 content-start gap-4 px-gutter py-frame-top lg:px-4 lg:py-5">
      {controls}
      <div className="flex items-center justify-between gap-2">
        <SectionHeading level={2} title="Leaderboard" />
        {data ? <span className="text-metadata text-muted">{data.total_size} total</span> : null}
      </div>
      <ParticipantSearch key={q} query={q} />
      {result.isPending ? <PendingView /> : !data ? <Failed retry={() => void result.refetch()} /> : (
        <>
          {!selected ? <p className="text-sm text-muted lg:hidden">{empty}</p> : null}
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
          <Pages label="Participant pages" page={page} total={data.total_size} to={page => ({ ...filter, page, participant: editing?.user_id })} />
        </>
      )}
    </section>
  )
  return (
    <ListDetail list={list} open={Boolean(participant && (selected || editing))}>
      {editing && languages ? (
        <ModerationRegistration contest={contest} user={selected ?? editing} languages={languages}
          close={() => setEditing(open => open === editing ? undefined : open)} />
      ) : selected ? <Participant key={selected.user_id} user={selected} selection={{ ...filter, page, participant: selected.user_id }}
        contestId={contest.id} edit={editable ? () => edit(selected) : undefined} />
        : data ? <EmptyState headingLevel={1} title={empty} />
        : null}
    </ListDetail>
  )
}

function ParticipantSearch({ query }: { query: string }) {
  const navigate = route.useNavigate()
  const search = (q: string) => navigate({ search: { q: q.trim() || undefined } })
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

function useLanguageNames() {
  const languages = useQuery(contestLanguagesQuery()).data
  const name = (code: string) => languages?.ok ? languages.data.find(item => item.code === code)?.name ?? code : code
  return { languages: languages?.ok ? languages.data : undefined, languageNames: (codes: string[]) => codes.map(name).join(', ') }
}

function Participant({ user, selection, contestId, edit }: {
  user: ModerationParticipant; selection: Selection; contestId: string; edit?: () => void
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
  ) : <ParticipantLogs contestId={contestId} userId={user.user_id} selection={selection} header={header} tabs={tabs} />
}

function ParticipantLogs({ contestId, userId, selection, header, tabs }: {
  contestId: string; userId: string; selection: Selection; header: React.ReactNode; tabs: TabbarItem[]
}) {
  const { logs = 1, log } = route.useSearch()
  const result = useQuery(moderationLogs(contestId, userId, logs))
  const data = result.data?.kind === 'found' && !result.isError ? result.data.data : undefined
  const selected = data?.logs.find(item => item.id === log)
  const close = href({ ...selection, logs })
  return (
    <Detail label="Participant" header={header} tabs={tabs} inspector={selected ? {
      label: 'Log details',
      rows: <ModerationLog key={contestId + selected.id} contestId={contestId} log={selected} close={close} />,
    } : undefined}>
      {result.isPending ? <PendingView /> : !data ? <Failed retry={() => void result.refetch()} /> : (
        <>
          {data.total_size === 0 ? <EmptyState headingLevel={3} variant="plain" title="No logs in this contest." /> : null}
          <ul aria-label="Contest logs" className="m-0 mb-4 grid list-none divide-y divide-rule-subtle p-0">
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
          <Pages label="Log pages" page={logs} total={data.total_size} to={logs => ({ ...selection, logs })} />
        </>
      )}
    </Detail>
  )
}

const auditLabels = { detach_log: 'Log removed', update_registration: 'Registration updated' }

function subjectName(event: ModerationAuditEvent) {
  return event.subject ? event.subject.display_name ?? 'Deleted user' : 'Unknown participant'
}

function ContestAudit({ base, page, controls }: { base: Selection; page: number; controls: React.ReactNode }) {
  const { event, history } = route.useSearch()
  const contestId = base.contest
  const result = useQuery(moderationAudit(contestId, page))
  const data = result.data?.kind === 'found' && !result.isError ? result.data.data : undefined
  const selected = event ? data?.events.find(item => item.id === event) : data?.events[0]
  const selection = { ...base, audit: page, event: selected?.id }
  const empty = data?.total_size ? 'Event not on this page' : 'No changes in this contest.'
  const list = (
    <section aria-label="Contest history" className="grid min-w-0 content-start gap-4 px-gutter py-frame-top lg:px-4 lg:py-5">
      {controls}
      {result.isPending ? <PendingView /> : !data ? <Failed retry={() => void result.refetch()} /> : (
        <>
          <SectionHeading level={2} title={countLabel(data.total_size, 'change')} />
          {!selected ? <p className="text-sm text-muted lg:hidden">{empty}</p> : null}
          <ol aria-label="Contest audit events" className="-mx-2 m-0 grid list-none gap-1 p-0">
            {data.events.map(item => (
              <li key={item.id}>
                <AppLink href={href({ ...base, audit: page, event: item.id })} aria-current={item === selected ? 'page' : undefined}
                  className="grid gap-1 px-2 py-3 text-sm text-ink no-underline hover:bg-raised aria-[current=page]:bg-action-soft">
                  <span className="font-semibold wrap-anywhere">{subjectName(item)} · {auditLabels[item.action]}</span>
                  <span className="text-metadata text-muted">
                    <time dateTime={item.occurred_at}>{utcMinute(item.occurred_at)}</time>
                    {item.log_id ? ` · ${item.log_id.slice(0, 8)}` : null}
                  </span>
                </AppLink>
              </li>
            ))}
          </ol>
          <Pages label="Contest audit pages" page={page} total={data.total_size} to={audit => ({ ...base, audit })} />
        </>
      )}
    </section>
  )
  return (
    <ListDetail list={list} open={Boolean(event && selected)}>
      {selected ? (
        <Detail label="Audit event" header={
          <PageHeader title={subjectName(selected)} backLink={{ href: href({ ...base, audit: page }), label: 'Contest audit log' }}
            renderLink={renderLink} classNames={{ back: 'lg:hidden' }} />
        } tabs={selected.subject ? [
          { id: 'event', label: 'Details', href: href(selection), current: !history },
          { id: 'history', label: 'Participant history', href: href({ ...selection, history: 1 }), current: Boolean(history) },
        ] : []}>
          {history && selected.subject
            ? <ParticipantHistory contestId={contestId} userId={selected.subject.id} page={history} selection={selection} />
            : <section aria-label="Audit details"><AuditEntry event={selected} /></section>}
        </Detail>
      ) : data ? <EmptyState headingLevel={1} title={empty} /> : null}
    </ListDetail>
  )
}

function ParticipantHistory({ contestId, userId, page, selection }: {
  contestId: string; userId: string; page: number; selection: Selection
}) {
  const result = useQuery(moderationAudit(contestId, page, userId))
  if (result.isPending) return <PendingView />
  if (result.isError || result.data.kind !== 'found') return <Failed retry={() => void result.refetch()} />
  const { events, total_size: total } = result.data.data
  if (!total) return <EmptyState headingLevel={2} variant="plain" title="No changes for this participant." />
  return (
    <>
      <ol aria-label="Participant audit events" className="m-0 grid list-none divide-y divide-rule-subtle p-0">
        {events.map(event => <li key={event.id} className="py-4 first:pt-0"><AuditEntry event={event} /></li>)}
      </ol>
      <Pages label="Participant audit pages" page={page} total={total} to={history => ({ ...selection, history })} />
    </>
  )
}

function AuditEntry({ event }: { event: ModerationAuditEvent }) {
  return (
    <div className="grid gap-2 wrap-anywhere">
      <h2 className="m-0 text-base font-semibold">{auditLabels[event.action]}</h2>
      <span className="text-sm text-muted">
        By {event.actor.display_name ?? 'Deleted user'} · <time dateTime={event.occurred_at}>{utcMinute(event.occurred_at)}</time>
      </span>
      {event.registration ? <RegistrationSummary change={event.registration} /> : null}
      {event.reason ? <blockquote className="m-0 border-s-edge border-rule ps-3 whitespace-pre-line">{event.reason}</blockquote> : null}
      {event.log_id ? <span className="text-metadata text-muted">Log ID · {event.log_id}</span> : null}
    </div>
  )
}

function RegistrationSummary({ change }: { change: ModerationRegistrationChange }) {
  const { languageNames } = useLanguageNames()
  const { removed_log_count: count, removed_score: points } = change
  return (
    <>
      <span>{languageNames(change.previous_languages)} → {languageNames(change.language_codes)}</span>
      {count > 0 ? (
        <span className="text-sm">{countLabel(count, 'log')} withdrawn · {scoreFormat.format(points)} {pointsUnit(points)}</span>
      ) : null}
    </>
  )
}
