import { getRouteApi } from '@tanstack/react-router'
import type { ImmersionLog } from 'api-client'
import { buttonClassName } from 'paper-ui'
import { ArrowTopRightOnSquareIcon, XMarkIcon, iconClassName } from 'paper-ui/icons'
import { formatTracking, logName, pointsUnit, scoreFormat, utcMinute } from '../lib/format'
import { InspectorRow } from './ListDetail'
import { LogDescription } from './LogDescription'
import { AppLink } from './router-link'

const route = getRouteApi('/contests/$id/moderation')

function focusDetails(node: HTMLDivElement | null) {
  node?.focus({ preventScroll: true })
  node?.scrollIntoView({ block: 'nearest' })
}

export function ModerationLog({ log, close, edit }: { log: ImmersionLog; close: string; edit?: string }) {
  const navigate = route.useNavigate()
  const { participant } = route.useSearch()
  const restoreFocus = () => document.getElementById(log.id)?.focus()
  return (
    <div ref={focusDetails} tabIndex={-1} className="min-w-0 break-words" onKeyDown={event => {
      if (event.key === 'Escape') {
        restoreFocus()
        void navigate({ search: previous => ({ ...previous, log: undefined }), resetScroll: false })
      }
    }}>
      <div className="flex items-center justify-between gap-3 pb-3">
        <a href={`/logs/${log.id}`} target="_blank" rel="noopener" className={buttonClassName({ variant: 'link' })}>
          View original<span className="sr-only"> in a new tab</span>
          <ArrowTopRightOnSquareIcon className={iconClassName('compact')} aria-hidden="true" />
        </a>
        <AppLink href={close} resetScroll={false} onClick={restoreFocus} aria-label="Close details" className="text-link">
          <XMarkIcon className={iconClassName()} />
        </AppLink>
      </div>
      {edit ? (
        <AppLink href={edit} state={participant ? { fromModerationLog: true } : undefined}
          className={buttonClassName({ variant: 'outline', className: 'mb-4' })}>
          Edit contest log
        </AppLink>
      ) : null}
      <InspectorRow label="Contest log">
        <p className="m-0 font-semibold">{log.description ? <LogDescription log={{ ...log, description: log.description }} /> : logName(log)}</p>
        <time dateTime={log.created_at} className="text-sm text-muted">{utcMinute(log.created_at)}</time>
      </InspectorRow>
      <InspectorRow label="Language">{log.language.name}</InspectorRow>
      <InspectorRow label="Activity">{log.activity.name}</InspectorRow>
      <InspectorRow label="Amount">{formatTracking(log)}</InspectorRow>
      <InspectorRow label="Score">{scoreFormat.format(log.score)} {pointsUnit(log.score)}</InspectorRow>
      {log.tags.length ? <InspectorRow label="Tags">{log.tags.join(', ')}</InspectorRow> : null}
    </div>
  )
}
