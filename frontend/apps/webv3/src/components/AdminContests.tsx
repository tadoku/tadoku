import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import type { ModerationAuditEvent, ModerationParticipant, ModerationRegistrationChange } from 'api-client'
import { Button, EmptyState, PageHeader, Pagination, SectionHeading, Tabbar, type TabbarItem, cn, usePaperForm } from 'paper-ui'
import { ChevronLeftIcon, MagnifyingGlassIcon, XMarkIcon, iconClassName } from 'paper-ui/icons'
import { useState } from 'react'
import { languagesQuery } from '../lib/admin-languages'
import { moderationAudit, moderationContests, moderationLogs, moderationPageSize, moderationParticipants } from '../lib/admin-moderation'
import { countLabel, formatDate, formatTracking, logDay, logName, pointsUnit, scoreFormat, utcMinute } from '../lib/format'
import { stringifySearch } from '../lib/search'
import { AdminContestLog } from './AdminContestLog'
import { AdminDetail, AdminListDetail } from './AdminListDetail'
import { AdminRegistration, type ModerationContest } from './AdminRegistration'
import { Avatar } from './Avatar'
import { NotFoundView, PendingView } from './StatusViews'
import { AppLink, renderLink } from './router-link'

const route = getRouteApi('/admin/contests')
type Selection = ReturnType<typeof route.useSearch>
const href = (selection: Selection) => `/admin/contests${stringifySearch(selection)}`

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

export function AdminContests() {
  const access = useQuery(moderationContests())
  if (access.isError || access.data?.kind === 'not-found') return <NotFoundView />
  if (access.data?.kind === 'unavailable') return <Failed retry={() => void access.refetch()} />
  return access.data ? <ContestSelection /> : <PendingView />
}

function ContestSelection() {
  const { type, contests, contest, q, page, participant, audit } = route.useSearch()
  const choices = useQuery(moderationContests(!type, contests))
  if (choices.data?.kind === 'not-found') return <NotFoundView />
  if (choices.isError || choices.data?.kind === 'unavailable') return <Failed retry={() => void choices.refetch()} />
  if (!choices.data) return <PendingView />

  const { contests: items, total } = choices.data.data
  const current = contest ? items.find(item => item.id === contest) : items[0]
  const picker = (
    <>
      <ContestPicker key={current?.id ?? type} selected={current?.id ?? ''} items={items} />
      <Pages label="Contest pages" page={contests ?? 1} total={total} to={contests => ({ type, contests })} />
    </>
  )
  if (!current) return (
    <div className="grid gap-5 px-gutter py-frame-top">
      {picker}
      <EmptyState headingLevel={1} title={contest ? 'Contest not on this page' : 'No contests on this page'} />
    </div>
  )
  const base = { type, contests, contest: current.id, q, page, participant }
  const controls = (
    <>
      {picker}
      <Tabbar label="Contest sections" renderLink={renderLink} links={[
        { id: 'rank', label: 'Leaderboard', href: href(base), current: !audit },
        { id: 'audit', label: 'Audit log', href: href({ ...base, audit: 1 }), current: Boolean(audit) },
      ]} />
    </>
  )
  return audit
    ? <ContestAudit base={base} page={audit} picker={controls} />
    : <Leaderboard key={current.id} contest={current} picker={controls} />
}

function ContestPicker({ selected, items }: { selected: string; items: { id: string; title: string; private: boolean }[] }) {
  const { type, contests } = route.useSearch()
  const navigate = route.useNavigate()
  const form = usePaperForm({ defaultValues: { type: type ?? 'official', contest: selected } })
  return (
    <form.AppForm>
      <form.Form aria-label="Contest selection" className="grid min-w-0 gap-2">
        <form.AppField name="type" listeners={{ onChange: ({ value }) =>
          void navigate({ search: value === 'community' ? { type: 'community' } : {} }) }}>
          {field => <field.Select label="Contest type" labelVisibility="screen-reader" options={[
            { value: 'official', label: 'Official contests' }, { value: 'community', label: 'Community contests' },
          ]} />}
        </form.AppField>
        {items.length ? (
          <form.AppField name="contest" listeners={{ onChange: ({ value }) =>
            void navigate({ search: { type, contests, contest: value } }) }}>
            {field => <field.Select label="Switch contest" labelVisibility="screen-reader" placeholder={selected ? undefined : 'Choose a contest'}
              options={items.map(item => ({ value: item.id, label: item.title + (item.private ? ' · Private' : '') }))} />}
          </form.AppField>
        ) : null}
      </form.Form>
    </form.AppForm>
  )
}

function Leaderboard({ contest, picker }: { contest: ModerationContest; picker: React.ReactNode }) {
  const { type, contests, q = '', page = 1, participant } = route.useSearch()
  const base = { type, contests, contest: contest.id }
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
      search: previous => ({ ...previous, ...base, participant: user.user_id }),
      replace: true,
      resetScroll: false,
    })
    setEditing(user)
  }
  const empty = participant ? 'Participant not on this page' : q ? 'No matching participants' : 'No participants'
  const list = (
    <section aria-label="Leaderboard" className="grid min-w-0 content-start gap-4 px-gutter py-frame-top lg:px-4 lg:py-5">
      {picker}
      <div className="flex items-center justify-between gap-2">
        <SectionHeading level={2} title="Leaderboard" />
        {data ? <span className="text-metadata text-muted">{data.total_size} total</span> : null}
      </div>
      <ParticipantSearch key={q} query={q} base={base} />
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
    <AdminListDetail list={list} open={Boolean(participant && (selected || editing))}>
      {editing && languages ? (
        <AdminRegistration contest={contest} user={selected ?? editing} languages={languages}
          close={() => setEditing(open => open === editing ? undefined : open)} />
      ) : selected ? <Participant key={selected.user_id} user={selected} selection={{ ...filter, page, participant: selected.user_id }}
        contestId={contest.id} edit={editable ? () => edit(selected) : undefined} />
        : data ? <EmptyState headingLevel={1} title={empty} />
        : null}
    </AdminListDetail>
  )
}

function ParticipantSearch({ query, base }: { query: string; base: Selection }) {
  const navigate = route.useNavigate()
  const search = (q: string) => navigate({ search: { ...base, q: q.trim() || undefined } })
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
  const languages = useQuery(languagesQuery()).data
  const name = (code: string) => languages?.ok ? languages.data.find(item => item.code === code)?.name ?? code : code
  return { languages: languages?.ok ? languages.data : undefined, languageNames: (codes: string[]) => codes.map(name).join(', ') }
}

function Participant({ user, selection, contestId, edit }: {
  user: ModerationParticipant; selection: Selection; contestId: string; edit?: () => void
}) {
  const { history } = route.useSearch()
  const { languageNames } = useLanguageNames()
  const header = (
    <>
      <AppLink href={href({ ...selection, participant: undefined })} className="mb-4 inline-flex items-center gap-1 text-link lg:hidden">
        <ChevronLeftIcon className={iconClassName('compact')} />Leaderboard
      </AppLink>
      <PageHeader title={<span className="flex min-w-0 items-center gap-3"><Avatar userId={user.user_id} name={user.display_name} size="lg" /><span className="min-w-0 break-words">{user.display_name}</span></span>}
        actions={edit ? <Button variant="outline" onClick={edit}>Update registration</Button> : null}
        lead={[`#${user.rank}`, `${scoreFormat.format(user.score)} ${pointsUnit(user.score)}`, countLabel(user.log_count, 'log'), languageNames(user.language_codes)].join(' · ')} />
    </>
  )
  const tabs = [
    { id: 'logs', label: 'Logs', href: href(selection), current: !history },
    { id: 'audit', label: 'Audit log', href: href({ ...selection, history: 1 }), current: Boolean(history) },
  ]
  return history ? (
    <AdminDetail label="Participant" header={header} tabs={tabs}>
      <ParticipantHistory contestId={contestId} userId={user.user_id} page={history} selection={selection} />
    </AdminDetail>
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
    <AdminDetail label="Participant" header={header} tabs={tabs} inspector={selected ? {
      label: 'Log details',
      rows: <AdminContestLog key={contestId + selected.id} contestId={contestId} log={selected} close={close} />,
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
    </AdminDetail>
  )
}

const auditLabels = { detach_log: 'Log removed', update_registration: 'Registration updated' }

function subjectName(event: ModerationAuditEvent) {
  return event.subject ? event.subject.display_name ?? 'Deleted user' : 'Unknown participant'
}

function ContestAudit({ base, page, picker }: { base: Selection & { contest: string }; page: number; picker: React.ReactNode }) {
  const { event, history } = route.useSearch()
  const contestId = base.contest
  const result = useQuery(moderationAudit(contestId, page))
  const data = result.data?.kind === 'found' && !result.isError ? result.data.data : undefined
  const selected = event ? data?.events.find(item => item.id === event) : data?.events[0]
  const selection = { ...base, audit: page, event: selected?.id }
  const empty = data?.total_size ? 'Event not on this page' : 'No changes in this contest.'
  const list = (
    <section aria-label="Contest history" className="grid min-w-0 content-start gap-4 px-gutter py-frame-top lg:px-4 lg:py-5">
      {picker}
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
    <AdminListDetail list={list} open={Boolean(event && selected)}>
      {selected ? (
        <AdminDetail label="Audit event" header={
          <PageHeader title={subjectName(selected)} backLink={{ href: href({ ...base, audit: page }), label: 'Contest audit log' }}
            renderLink={renderLink} classNames={{ back: 'lg:hidden' }} />
        } tabs={selected.subject ? [
          { id: 'event', label: 'Details', href: href(selection), current: !history },
          { id: 'history', label: 'Participant history', href: href({ ...selection, history: 1 }), current: Boolean(history) },
        ] : []}>
          {history && selected.subject
            ? <ParticipantHistory contestId={contestId} userId={selected.subject.id} page={history} selection={selection} />
            : <section aria-label="Audit details"><AuditEntry event={selected} /></section>}
        </AdminDetail>
      ) : data ? <EmptyState headingLevel={1} title={empty} /> : null}
    </AdminListDetail>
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
