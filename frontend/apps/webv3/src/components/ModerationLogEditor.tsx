import { useQuery } from '@tanstack/react-query'
import { getRouteApi, useHydrated, useRouter } from '@tanstack/react-router'
import { Button, EmptyState, Flash, PageHeader, Surface, cn, formFooter, usePaperForm, useStore, useToast } from 'paper-ui'
import { useMemo, useRef, useState } from 'react'
import { correctionScore, entrySnapshot, useCorrectLog } from '../lib/contest-moderation'
import { useDebouncedValue } from '../lib/debounced-value'
import { scoreFormat } from '../lib/format'
import { draftFromLog, logDraftSchema, toScorePreview, unitsFor } from '../lib/log-draft'
import { logOptionsQuery, type ImmersionLog, type LogOptions } from '../lib/logs'
import { Detail } from './ListDetail'
import { LogFields } from './LogForm'
import { DelayedPendingView } from './StatusViews'

const route = getRouteApi('/contests/$id/moderation')
type Target = { log: ImmersionLog; viewerId: string; contestId: string; page: number }

export function ModerationLogEditor(props: Target) {
  const options = useQuery(logOptionsQuery(props.viewerId))
  if (options.isPending) return <DelayedPendingView />
  if (!options.data?.ok) return (
    <EmptyState headingLevel={1} title="Couldn’t load the log editor"
      actions={<Button onClick={() => void options.refetch()}>Try again</Button>} />
  )
  return <CorrectionForm {...props} options={options.data.data} />
}

function CorrectionForm({ log, viewerId, contestId, page, options }: Target & { options: LogOptions }) {
  const navigate = route.useNavigate()
  const { history } = useRouter()
  function close() {
    if (history.location.state.fromModerationLog) return history.back()
    return navigate({ search: previous => ({ ...previous, editLog: undefined }), replace: true, resetScroll: false })
  }
  const hydrated = useHydrated()
  const correct = useCorrectLog()
  const toast = useToast()
  const save = useRef<HTMLButtonElement>(null)
  const [failure, setFailure] = useState<string>()
  const [original] = useState(() => entrySnapshot(log))
  // Contest lists supply the unit name, while the profile detail also supplies its key.
  const [initial] = useState(() => {
    const units = unitsFor(options, log.language.code, String(log.activity.id))
    const unit = units.find(item => item.name === log.unit_name)
    return draftFromLog(options, { ...log, unit_key: unit?.unit_key })
  })
  const schema = useMemo(() => logDraftSchema(options), [options])
  const form = usePaperForm({
    defaultValues: initial,
    validators: { onChange: schema, onSubmit: schema },
    onSubmit: async ({ value }) => {
      if (!score || !input || !ready) return
      const result = await correct({
        ...input, viewerId, page, original, revision: score.revision,
        description: value.description.trim(),
      })
      if (result.ok) {
        toast.add({ title: 'Contest log updated', variant: 'success' })
        if (save.current) await close()
      } else if (result.reason === 'conflict' || result.reason === 'blocked') {
        setFailure('Nothing saved. The entry changed or is no longer editable.')
      } else if (result.reason === 'unavailable' || result.reason === 'account-unavailable') {
        setFailure('Couldn’t confirm the change.')
      } else {
        setFailure('Nothing saved. This contest log couldn’t be changed.')
      }
    },
  })
  const draft = useStore(form.store, state => state.values)
  const pending = useStore(form.store, state => state.isSubmitting)
  const changed = useStore(form.store, state => !state.isDefaultValue)
  const { measure, tags } = toScorePreview(draft, options)
  const input = schema.safeParse(draft).success ? { contestId, userId: log.user_id, logId: log.id, measure, tags } : undefined
  const tracking = JSON.stringify(input)
  const settled = useDebouncedValue(tracking, 300)
  const preview = useQuery({
    ...correctionScore(input),
    enabled: !!input && tracking === settled && !failure,
  })
  const score = input && tracking === settled && !preview.isError && !preview.isFetching && preview.data?.kind === 'found'
    ? preview.data.data : undefined
  const ready = changed && !failure && hydrated
  const disabled = !hydrated || pending
  return (
    <Detail label="Contest log">
      <PageHeader title="Edit contest log" lead={[log.user_display_name, log.language.name, log.activity.name].join(' · ')} />
      <form.AppForm>
        <form.Form className="grid min-w-0 max-w-panel" aria-busy={pending}>
          <Surface className="min-w-0 overflow-hidden p-0 wrap-anywhere">
            <fieldset className="m-0 grid min-w-0 gap-6 border-0 p-0 p-record-inset" disabled={disabled}>
              <LogFields form={form} options={options} viewerId={viewerId} disabled={disabled} compact
                showLanguage={false} showActivity={false} />
              {failure ? (
                <Flash variant="danger" action={<Button type="button" variant="outline" onClick={() => window.location.reload()}>Reload</Button>}>
                  {failure}
                </Flash>
              ) : null}
              {!failure && input && tracking === settled && (preview.isError || preview.data?.kind === 'unavailable') ? (
                <Flash variant="danger" action={<Button type="button" variant="outline" onClick={() => void preview.refetch()}>Try again</Button>}>
                  Couldn’t preview the contest score.
                </Flash>
              ) : null}
            </fieldset>
            <div className={cn(formFooter().root(), 'mx-record-inset mt-0 pb-record-inset')}>
              <div className={formFooter().actions()}>
                <Button ref={save} type="submit" disabled={pending || !ready || !score} loading={pending} loadingLabel="Saving">Save changes</Button>
                <Button type="button" variant="ghost" disabled={disabled} onClick={() => void close()}>Cancel</Button>
              </div>
              <p className="m-0 tabular-nums" aria-live="polite">Contest score: <strong>{score ? scoreFormat.format(score.score) : '—'}</strong></p>
            </div>
          </Surface>
        </form.Form>
      </form.AppForm>
    </Detail>
  )
}
