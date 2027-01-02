import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import type { ModerationAuditEvent, ModerationCorrectionChange, ModerationRegistrationChange } from 'api-client'
import { Button, EmptyState, Loading, PageHeader, Pagination, SectionHeading, cn } from 'paper-ui'
import { moderationAudit, moderationPageSize, useLanguageNames } from '../lib/contest-moderation'
import { countLabel, pointsUnit, scoreFormat, utcMinute } from '../lib/format'
import { stringifySearch } from '../lib/search'
import { Detail, ListDetail } from './ListDetail'
import { DelayedPendingView } from './StatusViews'
import { AppLink, renderLink } from './router-link'

const route = getRouteApi('/contests/$id/moderation')
type Target = ReturnType<typeof route.useSearch> & { contest: string }
const href = ({ contest, ...search }: Target) => `/contests/${contest}/moderation${stringifySearch(search)}`

const auditLabels: Record<ModerationAuditEvent['action'], string> = {
  detach_log: 'Log removed',
  update_registration: 'Registration updated',
  correct_log: 'Log corrected',
}

function subjectName(event: ModerationAuditEvent) {
  return event.subject ? event.subject.display_name ?? 'Deleted user' : 'Unknown participant'
}

function AuditPages({ label, page, total, to, loading, loadingLabel }: {
  label: string; page: number; total: number; to: (page: number) => Target; loading?: boolean; loadingLabel?: string
}) {
  const pages = Math.ceil(total / moderationPageSize)
  const pager = page > Math.max(1, pages)
    ? <AppLink href={href(to(1))}>Back to first page</AppLink>
    : pages > 1
      ? <Pagination label={label} currentPage={page} totalPages={pages} getHref={n => href(to(n))} renderLink={renderLink} compact />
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

export function ContestAudit({ base, page: requested, title }: { base: Target; page: number; title: string }) {
  const { event, history } = route.useSearch()
  const contestId = base.contest
  const result = useQuery(moderationAudit(contestId, requested))
  const page = result.data?.page ?? requested
  const data = result.data?.kind === 'found' && !result.isError ? result.data.data : undefined
  const refreshing = result.isPlaceholderData
  const selected = event ? data?.events.find(item => item.id === event) : data?.events[0]
  const selection = { ...base, audit: page, event: selected?.id }
  const empty = data?.total_size ? 'Event not on this page' : 'No changes in this contest.'
  const list = (
    <section aria-label="Contest history" className="grid min-w-0 content-start gap-4 px-gutter py-frame-top lg:px-4 lg:py-5">
      <PageHeader title={title} />
      {result.isPending ? <DelayedPendingView /> : !data ? <Failed retry={() => void result.refetch()} /> : (
        <>
          <div className="flex items-center justify-between gap-2">
            <SectionHeading level={2} title={countLabel(data.total_size, 'change')} />
            <Loading size="small" active={refreshing} label="Loading audit log" />
          </div>
          <div aria-busy={refreshing || undefined} className={cn('grid gap-4 transition-opacity', refreshing && 'opacity-faded')}>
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
            <AuditPages label="Contest audit pages" page={page} total={data.total_size} to={audit => ({ ...base, audit })} />
          </div>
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
            ? <ParticipantHistory key={selected.subject.id} contestId={contestId} userId={selected.subject.id} page={history} selection={selection} />
            : <section aria-label="Audit details"><AuditEntry event={selected} /></section>}
        </Detail>
      ) : data ? <EmptyState headingLevel={1} title={empty} /> : null}
    </ListDetail>
  )
}

export function ParticipantHistory({ contestId, userId, page, selection }: {
  contestId: string; userId: string; page: number; selection: Target
}) {
  const result = useQuery(moderationAudit(contestId, page, userId))
  if (result.isPending) return <DelayedPendingView />
  if (result.isError || result.data.kind !== 'found') return <Failed retry={() => void result.refetch()} />
  const refreshing = result.isPlaceholderData
  const { events, total_size: total } = result.data.data
  if (!total) return <EmptyState headingLevel={2} variant="plain" title="No changes for this participant." />
  return (
    <div className="grid gap-4">
      <ol aria-label="Participant audit events" aria-busy={refreshing || undefined}
        className={cn('m-0 grid list-none divide-y divide-rule-subtle p-0 transition-opacity', refreshing && 'opacity-faded')}>
        {events.map(event => <li key={event.id} className="py-4 first:pt-0"><AuditEntry event={event} /></li>)}
      </ol>
      <AuditPages label="Participant audit pages" page={result.data.page} total={total} to={history => ({ ...selection, history })}
        loading={refreshing} loadingLabel="Loading participant history" />
    </div>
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
      {event.correction ? <CorrectionSummary change={event.correction} /> : null}
      {event.reason ? <blockquote className="m-0 border-s-edge border-rule ps-3 whitespace-pre-line">{event.reason}</blockquote> : null}
      {event.log_id ? <span className="text-metadata text-muted">Log ID · {event.log_id}</span> : null}
    </div>
  )
}

const correctionFieldLabels: Record<NonNullable<ModerationCorrectionChange['changed_fields']>[number], string> = {
  amount: 'Amount',
  unit: 'Unit',
  duration: 'Duration',
  tags: 'Tags',
  description: 'Description',
}

function CorrectionSummary({ change }: { change: ModerationCorrectionChange }) {
  const { previous_score: previous, score, changed_fields: fields } = change
  return (
    <>
      <span className="tabular-nums">
        {scoreFormat.format(previous)} {pointsUnit(previous)} → {scoreFormat.format(score)} {pointsUnit(score)}
      </span>
      {fields && fields.length > 0 ? (
        <span className="text-sm text-muted">
          {fields.map(field => correctionFieldLabels[field]).join(', ')}
        </span>
      ) : null}
    </>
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
