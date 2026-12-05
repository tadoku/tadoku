import { useQuery } from '@tanstack/react-query'
import { useStore } from '@tanstack/react-form'
import { getRouteApi, useNavigate } from '@tanstack/react-router'
import { Button, Flash, PageHeader, usePaperForm, useToast } from 'paper-ui'
import { useEffect, useId, useRef, useState } from 'react'
import { languageCode, languageFailures, languageHref, languageLimits, languagesQuery, requiredText, useSaveLanguage } from '../lib/admin-languages'
import { iso639_3 } from '../lib/iso639-3'
import { stringifySearch } from '../lib/search'
import { IsoReference } from './AdminLanguage'
import { AdminDetail } from './AdminListDetail'
import { renderLink } from './router-link'

type IsoLanguage = (typeof iso639_3)[number]

const route = getRouteApi('/admin/languages')

const isoCodes = new Set(iso639_3.map(language => language.code))

/**
 * Adds a language, picked from ISO 639-3 or typed, whose code can't change afterwards. The form fills the detail and
 * its Add language button tops the inspector; once added, the language opens with a toast.
 */
export function AdminLanguageNew() {
  const { q } = route.useSearch()
  const navigate = useNavigate()
  const toast = useToast()
  const saveLanguage = useSaveLanguage()
  const languages = useQuery(languagesQuery())
  const formId = useId()
  const [failure, setFailure] = useState<string | null>(null)
  const mounted = useRef(true)
  // oxlint-disable-next-line paper/no-effect -- An add that finishes after the form was left stays where the admin went.
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const form = usePaperForm({
    defaultValues: { iso: null as IsoLanguage | null, code: '', name: '' },
    onSubmit: async ({ value }) => {
      setFailure(null)
      const code = value.code.trim()
      const name = value.name.trim()
      const result = await saveLanguage({ kind: 'add', code, name })
      if (!mounted.current) {
        toast.add(result.ok
          ? { title: `${name} added`, variant: 'success' }
          : { title: languageFailures[result.reason], variant: 'danger' })
        return
      }
      if (!result.ok) return setFailure(languageFailures[result.reason])
      toast.add({ title: `${name} added`, variant: 'success' })
      // Without the list's search, which could hide the language just added.
      await navigate({ href: languageHref(code) })
    },
  })
  const pending = useStore(form.store, state => state.isSubmitting)
  const code = useStore(form.store, state => state.values.code.trim())
  const existing = new Set(languages.data?.ok ? languages.data.data.map(language => language.code) : [])

  return (
    <AdminDetail
      label="New language sections"
      inspector={{
        label: 'Language settings',
        rows: (
          <div className="grid min-w-0 gap-3">
            <Button type="submit" form={formId} fullWidth disabled={pending}>{pending ? 'Adding…' : 'Add language'}</Button>
            {failure ? <Flash variant="danger" role="alert">{failure}</Flash> : null}
          </div>
        ),
      }}
    >
      <PageHeader
        title="New language"
        backLink={{ href: `/admin/languages${stringifySearch(q ? { q } : {})}`, label: 'Languages' }}
        renderLink={renderLink}
        classNames={{ back: 'lg:hidden', heading: 'my-0', title: 'text-section leading-section tracking-section' }}
      />
      <form.AppForm>
        <form.Form id={formId} aria-label="New language" className="grid max-w-form gap-5">
          <form.AppField
            name="iso"
            listeners={{
              onChange: ({ value }) => {
                if (!value) return
                form.setFieldValue('code', value.code)
                form.setFieldValue('name', value.name)
              },
            }}
          >
            {field => (
              <field.AutocompleteInput
                label="Search ISO 639-3 languages"
                hint="Choose a result to fill in the code and display name."
                options={iso639_3.filter(language => !existing.has(language.code))}
                format={language => `${language.name} (${language.code})`}
                getId={language => language.code}
                match={(language, query) => {
                  const normalized = query.trim().toLowerCase()
                  return language.name.toLowerCase().includes(normalized) || language.code.includes(normalized)
                }}
                disabled={pending}
              />
            )}
          </form.AppField>
          <div className="grid gap-2">
            <form.AppField name="code" validators={{ onSubmit: languageCode }}>
              {field => (
                <field.Input
                  label="Code (ISO 639-3)"
                  hint={code && !isoCodes.has(code)
                    ? 'This code is not in the ISO 639-3 list. Make sure this is intentional.'
                    : 'Can’t be changed once added.'}
                  required
                  maxLength={languageLimits.code}
                  autoCapitalize="off"
                  spellCheck={false}
                  readOnly={pending}
                />
              )}
            </form.AppField>
            {code ? <p className="m-0 text-metadata text-muted">Check the code on Wikipedia: <IsoReference code={code} /></p> : null}
          </div>
          <form.AppField name="name" validators={{ onSubmit: requiredText('name', languageLimits.name) }}>
            {field => <field.Input label="Display name" required maxLength={languageLimits.name} readOnly={pending} />}
          </form.AppField>
        </form.Form>
      </form.AppForm>
    </AdminDetail>
  )
}
