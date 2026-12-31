import { useQuery } from '@tanstack/react-query'
import type { ImmersionLanguage, ModerationParticipant, ModerationRegistrationPreviewResponse } from 'api-client'
import { Button, Flash, formFooter, PageHeader, usePaperForm, useStore, useToast } from 'paper-ui'
import { useId, useState } from 'react'
import { registrationImpact, useUpdateRegistration } from '../lib/admin-moderation'
import { countLabel, pointsUnit, scoreFormat } from '../lib/format'
import { AdminDetail } from './AdminListDetail'
import { RegistrationLanguages } from './RegistrationLanguages'

export type ModerationContest = { id: string; title: string; languages: string[] | null; minLanguages: number; maxLanguages?: number }

export function AdminRegistration({ contest, user, languages, close }: {
  contest: ModerationContest; user: ModerationParticipant; languages: ImmersionLanguage[]; close: () => void
}) {
  const update = useUpdateRegistration()
  const toast = useToast()
  const impactId = useId()
  const [failure, setFailure] = useState<{ message: string; blocked?: boolean }>()
  const allowed = contest.languages
  const options = allowed?.length ? languages.filter(language => allowed.includes(language.code)) : languages
  const previous = user.language_codes.map(code => languages.find(language => language.code === code) ?? { code, name: code })
  const form = usePaperForm({
    defaultValues: { languages: previous },
    listeners: { onChange: () => setFailure(undefined) },
    onSubmit: async () => {
      if (!impact) return
      const result = await update({ ...change, revision: impact.revision })
      if (result.ok) {
        toast.add({ title: `Registration updated for ${user.display_name}`, variant: 'success' })
        close()
      } else if (result.reason === 'blocked') {
        setFailure({ message: 'This registration can’t be changed. Nothing was saved.', blocked: true })
      } else if (result.reason === 'conflict') {
        setFailure({ message: 'Nothing saved. Review the latest impact.' })
        await preview.refetch()
      } else if (result.reason === 'rejected') {
        setFailure({ message: 'The contest rejected these languages. Nothing changed.' })
      } else {
        setFailure({ message: 'Couldn’t confirm the update. Reload before trying again.' })
      }
    },
  })
  const pending = useStore(form.store, state => state.isSubmitting)
  const selected = useStore(form.store, state => state.values.languages)
  const languageCodes = selected.map(language => language.code)
  const changed = languageCodes.length !== previous.length || languageCodes.some((code, index) => code !== previous[index]?.code)
  const change = { contestId: contest.id, userId: user.user_id, languageCodes }
  const enabled = !failure?.blocked && changed && languageCodes.length >= contest.minLanguages
  const preview = useQuery({ ...registrationImpact(change), enabled })
  const impact: ModerationRegistrationPreviewResponse | undefined =
    enabled && !preview.isError && !preview.isFetching && preview.data?.kind === 'found' ? preview.data.data : undefined

  return (
    <AdminDetail label="Registration">
      <PageHeader title="Update registration" lead={`${user.display_name} · ${contest.title}`} />
      <form.AppForm>
        <form.Form className="grid max-w-form gap-5" aria-busy={pending}>
          <RegistrationLanguages form={form} options={options} minLanguages={contest.minLanguages} maxLanguages={contest.maxLanguages}
            disabled={pending || !!failure?.blocked} />
          {failure ? <Flash variant="danger">{failure.message}</Flash> : null}
          {impact ? (
            <Flash id={impactId} variant={impact.removed_log_count ? 'warning' : 'information'}>
              {impact.removed_log_count
                ? `${countLabel(impact.removed_log_count, 'log')} worth ${scoreFormat.format(impact.removed_score)} ${pointsUnit(impact.removed_score)} will be withdrawn from this contest.`
                : 'No logs will be withdrawn.'}
            </Flash>
          ) : enabled && (preview.isError || preview.data?.kind === 'unavailable') ? (
            <Flash variant="danger" action={<Button type="button" variant="outline" onClick={() => void preview.refetch()}>Try again</Button>}>
              Couldn’t check which logs would be withdrawn.
            </Flash>
          ) : null}
          <div className={formFooter().root()}>
            <div className={formFooter().actions()}>
              <Button type="button" variant="ghost" disabled={pending} onClick={close}>Cancel</Button>
              <Button type="submit" disabled={!impact || pending} aria-describedby={impact ? impactId : undefined}>Save changes</Button>
            </div>
          </div>
        </form.Form>
      </form.AppForm>
    </AdminDetail>
  )
}
