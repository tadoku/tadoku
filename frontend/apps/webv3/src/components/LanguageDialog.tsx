import { useStore } from '@tanstack/react-form'
import { Button, Flash, Modal, usePaperForm } from 'paper-ui'
import { useState } from 'react'
import { languageLimits, useSaveLanguage, type LanguageSaveResult } from '../lib/admin-languages'
import { iso639_3 } from '../lib/iso639-3'
import type { LanguageDialogTarget } from './AdminLanguages'

type IsoLanguage = (typeof iso639_3)[number]

const isoCodes = new Set(iso639_3.map(language => language.code))

const failures: Record<Extract<LanguageSaveResult, { ok: false }>['reason'], string> = {
  exists: 'A language with this code already exists.',
  rejected: 'The API rejected this language. Check the code and name.',
  forbidden: 'Every tenant shares the language list, so only an administrator in production can change it. Nothing changed.',
  unavailable: 'The language couldn’t be saved. Try again.',
}

const required = (label: string, limit: number) => ({ value }: { value: string }) => {
  if (!value.trim()) return `Enter a ${label}.`
  return value.trim().length > limit ? `The ${label} can be at most ${limit} characters.` : undefined
}

/** Adds a language, picked from ISO 639-3 or typed, or renames one; a code never changes once added. */
export default function LanguageDialog({ target, existingCodes, onClose }: {
  target: LanguageDialogTarget
  existingCodes: ReadonlySet<string>
  onClose: () => void
}) {
  const saveLanguage = useSaveLanguage()
  const [failure, setFailure] = useState<string | null>(null)
  const adding = target.kind === 'add'
  const form = usePaperForm({
    defaultValues: {
      iso: null as IsoLanguage | null,
      code: adding ? '' : target.language.code,
      name: adding ? '' : target.language.name,
    },
    onSubmit: async ({ value }) => {
      setFailure(null)
      const result = await saveLanguage({ kind: target.kind, code: value.code.trim(), name: value.name.trim() })
      if (result.ok) onClose()
      else setFailure(failures[result.reason])
    },
  })
  const pending = useStore(form.store, state => state.isSubmitting)
  const code = useStore(form.store, state => state.values.code.trim())

  return (
    <Modal open onOpenChange={next => { if (!next && !pending) onClose() }} title={adding ? 'Add language' : 'Edit language'} footer={{ kind: 'none' }}>
      <form.AppForm>
        <form.Form className="grid gap-5">
          {adding ? (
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
                  options={iso639_3.filter(language => !existingCodes.has(language.code))}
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
          ) : null}
          <form.AppField name="code" validators={adding ? { onSubmit: required('code', languageLimits.code) } : undefined}>
            {field => (
              <field.Input
                label="Code (ISO 639-3)"
                hint={adding && code && !isoCodes.has(code) ? 'This code is not in the ISO 639-3 list. Make sure this is intentional.' : undefined}
                required={adding}
                maxLength={languageLimits.code}
                readOnly={!adding}
                disabled={pending}
              />
            )}
          </form.AppField>
          {adding && code ? (
            <p className="m-0 text-metadata text-muted">
              Check the code on Wikipedia:{' '}
              <a className="text-link hover:text-link-hover" href={`https://en.wikipedia.org/wiki/ISO_639:${encodeURIComponent(code)}`} target="_blank" rel="noopener noreferrer">
                ISO 639:{code}
              </a>
            </p>
          ) : null}
          <form.AppField name="name" validators={{ onSubmit: required('name', languageLimits.name) }}>
            {field => <field.Input label="Display name" required maxLength={languageLimits.name} disabled={pending} />}
          </form.AppField>
          {failure ? <Flash variant="danger" role="alert">{failure}</Flash> : null}
          <div className="flex flex-wrap justify-end gap-inline">
            <Button variant="ghost" disabled={pending} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={pending}>{pending ? 'Saving…' : adding ? 'Add language' : 'Save'}</Button>
          </div>
        </form.Form>
      </form.AppForm>
    </Modal>
  )
}
