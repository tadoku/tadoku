import { useQuery } from '@tanstack/react-query'
import { getRouteApi, useRouter } from '@tanstack/react-router'
import type { ImmersionLanguage, ModerationParticipant, ModerationRegistrationPreviewResponse } from 'api-client'
import { Button, EmptyState, Flash, formFooter, PageHeader, usePaperForm, useStore, useToast } from 'paper-ui'
import { useId, useRef, useState } from 'react'
import { moderationParticipant, registrationImpact, useUpdateRegistration } from '../lib/contest-moderation'
import { countLabel, pointsUnit, scoreFormat } from '../lib/format'
import { contestLanguagesQuery } from '../lib/registration'
import { Detail } from './ListDetail'
import { RegistrationLanguages } from './RegistrationLanguages'
import { DelayedPendingView } from './StatusViews'

const route = getRouteApi('/contests/$id/moderation')

export type ModerationContest = { id: string; title: string; languages: string[] | null; minLanguages: number; maxLanguages?: number }

// Keep the editor usable even when the leaderboard pages or the participant moves to another page.
export function ModerationRegistration({ contest, participant, page, initial, registrationOpen, wait }: {
  contest: ModerationContest
  participant: string
  page: number
  initial?: ModerationParticipant
  registrationOpen?: boolean
  wait?: boolean
}) {
  const navigate = route.useNavigate()
  const { history } = useRouter()
  function close() {
    // Only pop when the previous entry already selects this participant.
    if (history.location.state.fromModerationParticipant) return history.back()
    void navigate({ search: previous => ({ ...previous, page, registration: undefined }), replace: true, resetScroll: false })
  }
  const languages = useQuery(contestLanguagesQuery())
  const lookup = useQuery({ ...moderationParticipant(contest.id, participant), refetchOnMount: false, enabled: !initial && !wait })
  const lookupData = lookup.data?.kind === 'found' && !lookup.isError ? lookup.data.data : undefined
  const user = initial ?? lookupData?.participants.find(row => row.user_id === participant)
  const open = initial ? registrationOpen : lookupData?.registration_changes_open
  // Keep the draft mounted if a refresh fails or moves the participant to another page.
  const editable = open ? user : undefined
  const [original, setOriginal] = useState(editable)
  if (editable && !original) setOriginal(editable)
  if (((wait || (!initial && lookup.isPending)) && !original) || languages.isPending) return <DelayedPendingView />
  if (!languages.data?.ok || (!initial && !lookupData && !original) || lookup.data?.kind === 'not-found') return (
    <EmptyState headingLevel={1} title="Couldn’t load registration"
      actions={<Button onClick={() => void (languages.data?.ok ? lookup.refetch() : languages.refetch())}>Try again</Button>} />
  )
  const target = user ?? original
  if (!target || open === false) return (
    <EmptyState headingLevel={1} title={target ? 'Registration closed' : 'Participant not in this contest'}
      actions={<Button onClick={close}>Back to leaderboard</Button>} />
  )
  return <RegistrationForm contest={contest} user={target} languages={languages.data.data} close={close} />
}

function RegistrationForm({ contest, user, languages, close }: {
  contest: ModerationContest; user: ModerationParticipant; languages: ImmersionLanguage[]; close: () => void
}) {
  const update = useUpdateRegistration()
  const toast = useToast()
  const impactId = useId()
  const save = useRef<HTMLButtonElement>(null)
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
        // A late save must not navigate away from a different participant.
        if (save.current) close()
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
    <Detail label="Registration">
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
              <Button ref={save} type="submit" disabled={!impact || pending} aria-describedby={impact ? impactId : undefined}>Save changes</Button>
            </div>
          </div>
        </form.Form>
      </form.AppForm>
    </Detail>
  )
}
