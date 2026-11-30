import { AutocompleteMultiInput, Flash, Loading } from 'ui'
import { FormProvider, useForm, useFormContext } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { zImmersionLanguage } from 'api-client'
import { z } from 'zod'
import {
  ContestRegistrationView,
  ContestView,
  useContestConfigurationOptions,
  useContestRegistrationUpdate,
} from '@app/immersion/contest-api'
import { useRouter } from 'next/router'
import { DateTime } from 'luxon'
import { routes } from '@app/common/routes'
import {
  ExclamationCircleIcon,
  ExclamationTriangleIcon,
} from '@heroicons/react/20/solid'

export const ContestRegistrationFormSchema = z.object({
  contest_id: z.string(),
  new_languages: z
    .array(zImmersionLanguage)
    .max(3, 'Cannot select more than 3 languages')
    .min(1, 'Must select at least 1 languages')
    .refine(
      languages =>
        new Set(languages.map(language => language.code)).size ===
        languages.length,
      'Cannot select the same language more than once',
    ),
  languages: z.array(zImmersionLanguage).optional(),
})

export type ContestRegistrationFormSchema = z.infer<
  typeof ContestRegistrationFormSchema
>

/** Whether the API refuses new and changed registrations: after the last UTC day of `contestEnd`. */
export const registrationChangesClosed = (contestEnd: string, now: DateTime) =>
  DateTime.fromISO(contestEnd, { zone: 'utc' }).endOf('day') < now

const registrationErrorMessage = (error: unknown, registered: boolean) => {
  if (!(error instanceof Error && error.message === '403')) {
    return 'Could not save your registration, please try again later.'
  }
  return registered
    ? 'This registration can no longer be changed.'
    : 'Registration for this contest has closed.'
}

interface Props {
  contest: ContestView
  isClosed: boolean
  data?: ContestRegistrationView
}

function RemovedLanguagesWarning({
  previousLanguages,
}: {
  previousLanguages?: { code: string; name: string }[]
}) {
  const { watch } = useFormContext<ContestRegistrationFormSchema>()
  const newLanguages = watch('new_languages') ?? []

  if (!previousLanguages || previousLanguages.length === 0) {
    return null
  }

  const newCodes = new Set(newLanguages.map(it => it.code))
  const removed = previousLanguages.filter(lang => !newCodes.has(lang.code))

  if (removed.length === 0) {
    return null
  }

  return (
    <Flash style="warning" IconComponent={ExclamationTriangleIcon}>
      Removing {removed.map(it => it.name).join(', ')} will also remove any
      contest logs you&apos;ve submitted in{' '}
      {removed.length === 1 ? 'that language' : 'those languages'}.
    </Flash>
  )
}

export const ContestRegistrationForm = ({ contest, data, isClosed }: Props) => {
  const allLanguages = contest.allowed_languages === null
  const options = useContestConfigurationOptions({ enabled: allLanguages })

  const defaultValues = {
    contest_id: contest.id ?? '',
    languages: data?.languages,
    new_languages: data?.languages ?? [],
  }

  const methods = useForm<ContestRegistrationFormSchema>({
    resolver: zodResolver(ContestRegistrationFormSchema),
    defaultValues,
  })

  const router = useRouter()

  const createRegistrationMutation = useContestRegistrationUpdate(() =>
    router.replace(routes.contestLeaderboard(contest.id!)),
  )

  const onSubmit = (data: ContestRegistrationFormSchema) => {
    createRegistrationMutation.mutate(data)
  }

  if (!contest.id) {
    return (
      <Flash style="error" IconComponent={ExclamationCircleIcon}>
        Could not load contest.
      </Flash>
    )
  }

  if (allLanguages && options.isError) {
    return (
      <Flash style="error" IconComponent={ExclamationCircleIcon}>
        Could not load contest configuration, please try again later.
      </Flash>
    )
  }

  if (allLanguages && !options.data) {
    return <Loading />
  }

  return (
    <FormProvider {...methods}>
      <form
        onSubmit={methods.handleSubmit(onSubmit, errors => console.log(errors))}
      >
        <fieldset
          disabled={isClosed}
          className="v-stack spaced max-w-screen-sm"
        >
          <div className="card v-stack spaced">
            <h2 className="subtitle">Contest registration: {contest.title}</h2>
            <AutocompleteMultiInput
              name="new_languages"
              label="Languages"
              hint="Select up to 3 languages"
              options={
                (contest.allowed_languages || options.data?.languages) ?? []
              }
              match={(option, query) =>
                option.name
                  .toLowerCase()
                  .replace(/[^a-zA-Z0-9]/g, '')
                  .includes(query.toLowerCase())
              }
              getIdForOption={option => option.code}
              format={option => option.name}
            />
            <RemovedLanguagesWarning previousLanguages={data?.languages} />
          </div>
          <Flash
            visible={createRegistrationMutation.isError}
            style="error"
            IconComponent={ExclamationCircleIcon}
          >
            {registrationErrorMessage(createRegistrationMutation.error, !!data)}
          </Flash>
          <div className="h-stack spaced justify-end">
            <a
              href={routes.contestLeaderboard(contest.id!)}
              className="btn ghost"
            >
              Cancel
            </a>
            <button
              type="submit"
              className="btn primary"
              disabled={
                methods.formState.isSubmitting ||
                createRegistrationMutation.isLoading ||
                createRegistrationMutation.isSuccess
              }
            >
              {defaultValues ? 'Register' : 'Update registration'}
            </button>
          </div>
        </fieldset>
      </form>
    </FormProvider>
  )
}
