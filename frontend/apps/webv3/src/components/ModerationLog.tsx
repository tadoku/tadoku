import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import type { ImmersionLog } from 'api-client'
import { Modal } from 'paper-ui'
import { XMarkIcon, iconClassName } from 'paper-ui/icons'
import { moderationOriginal } from '../lib/contest-moderation'
import { formatTracking, logName, pointsUnit, scoreFormat, utcMinute } from '../lib/format'
import { InspectorAction, InspectorRow } from './ListDetail'
import { LogDescription } from './LogDescription'
import { DelayedPendingView } from './StatusViews'
import { AppLink } from './router-link'

const route = getRouteApi('/contests/$id/moderation')

function focusDetails(node: HTMLDivElement | null) {
  node?.focus({ preventScroll: true })
  node?.scrollIntoView({ block: 'nearest' })
}

export function ModerationLog({ contestId, log, close }: { contestId: string; log: ImmersionLog; close: string }) {
  const navigate = route.useNavigate()
  const restoreFocus = () => document.getElementById(log.id)?.focus()
  return (
    <div ref={focusDetails} tabIndex={-1} className="min-w-0 break-words" onKeyDown={event => {
      if (event.key === 'Escape') {
        restoreFocus()
        void navigate({ search: previous => ({ ...previous, log: undefined }), resetScroll: false })
      }
    }}>
      <div className="flex items-center justify-between gap-3 pb-3">
        <Modal title="Original profile log" trigger={<InspectorAction>View original</InspectorAction>} footer={{ kind: 'none' }}>
          <OriginalLog contestId={contestId} log={log} />
        </Modal>
        <AppLink href={close} resetScroll={false} onClick={restoreFocus} aria-label="Close details" className="text-link">
          <XMarkIcon className={iconClassName()} />
        </AppLink>
      </div>
      <LogValues label="Contest log" log={log} />
    </div>
  )
}

function OriginalLog({ contestId, log }: { contestId: string; log: ImmersionLog }) {
  const result = useQuery(moderationOriginal(contestId, log.user_id, log.id))
  if (result.isPending) return <DelayedPendingView />
  if (result.isError || result.data.kind !== 'found') return (
    <InspectorRow label="Profile log">
      Couldn’t load the original log.
      <InspectorAction onClick={() => void result.refetch()}>Try again</InspectorAction>
    </InspectorRow>
  )
  return <div className="wrap-anywhere"><LogValues label="Entry" log={result.data.data} /></div>
}

function LogValues({ label, log }: { label: string; log: ImmersionLog }) {
  return (
    <>
      <InspectorRow label={label}>
        <p className="m-0 font-semibold">{log.description ? <LogDescription log={{ ...log, description: log.description }} /> : logName(log)}</p>
        <time dateTime={log.created_at} className="text-sm text-muted">{utcMinute(log.created_at)}</time>
      </InspectorRow>
      <InspectorRow label="Language">{log.language.name}</InspectorRow>
      <InspectorRow label="Activity">{log.activity.name}</InspectorRow>
      <InspectorRow label="Amount">{formatTracking(log)}</InspectorRow>
      <InspectorRow label="Score">{scoreFormat.format(log.score)} {pointsUnit(log.score)}</InspectorRow>
      {log.tags.length ? <InspectorRow label="Tags">{log.tags.join(', ')}</InspectorRow> : null}
    </>
  )
}
