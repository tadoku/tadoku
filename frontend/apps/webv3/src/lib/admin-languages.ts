import { queryOptions, useQueryClient } from '@tanstack/react-query'
import { createServerFn } from '@tanstack/react-start'
import type { ImmersionLanguage } from 'api-client'
import { adminKeys, adminOnly } from './admin-access'
import { settleMutation } from './mutation'
import type { Read } from './result'
import { stringifySearch } from './search'
import { z } from './zod'

/** Adding a language, whose code can't change afterwards, or renaming one. */
export type LanguageSave =
  | { kind: 'add'; code: string; name: string }
  | { kind: 'rename'; code: string; name: string }

export type LanguageSaveResult = { ok: true } | { ok: false; reason: 'exists' | 'rejected' | 'forbidden' | 'unavailable' }

export const languageLimits = { code: 10, name: 100 }

/** Why a language change failed, as the page shows it beside what was entered. */
export const languageFailures: Record<Extract<LanguageSaveResult, { ok: false }>['reason'], string> = {
  exists: 'A language with this code already exists.',
  rejected: 'The API rejected this language. Check the code and name.',
  forbidden: 'Every tenant shares the language list, so only an administrator in production can change it. Nothing changed.',
  unavailable: 'Couldn’t confirm the language change. Reload to check before trying again.',
}

/** The API counts Unicode code points. An input's maxLength counts UTF-16 code units. */
export const languageName = z.string().trim().min(1, 'Enter a name.')
  .refine(name => [...name].length <= languageLimits.name, `The name can be at most ${languageLimits.name} characters.`)

const isDotSegment = (code: string) => code === '.' || code === '..'

/** A form validator for a language code, which becomes a path segment of the language's address. */
export const languageCode = ({ value }: { value: string }) => {
  const code = value.trim()
  if (!code) return 'Enter a code.'
  if (isDotSegment(code)) return 'A code can’t be “.” or “..”.'
  return code.length > languageLimits.code ? `The code can be at most ${languageLimits.code} characters.` : undefined
}

/** A language's address in the admin, keeping the list's search. */
export const languageHref = (code: string, q?: string) =>
  `/admin/languages/${encodeURIComponent(code)}${stringifySearch(q ? { q } : {})}`

/** ISO 639's page on Wikipedia for a code, which links to the official tables. */
export const isoReferenceHref = (code: string) => `https://en.wikipedia.org/wiki/ISO_639:${encodeURIComponent(code)}`

const getLanguages = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .handler(async () => {
    const { readLanguages } = await import('./admin-languages.server')
    return readLanguages()
  })

const saveLanguage = createServerFn({ method: 'POST' })
  .middleware([adminOnly])
  .inputValidator(z.object({
    kind: z.enum(['add', 'rename']),
    code: z.string().trim().min(1).max(languageLimits.code).refine(code => !isDotSegment(code)),
    name: languageName,
  }))
  .handler(async ({ data }) => {
    const { writeLanguage } = await import('./admin-languages.server')
    return writeLanguage(data)
  })

/** Every language learners can log, in the API's order. */
export const languagesQuery = () => queryOptions({
  queryKey: [...adminKeys.all, 'languages'],
  queryFn: (): Promise<Read<ImmersionLanguage[]>> => getLanguages(),
  staleTime: 30_000,
  retry: false,
})

/** Adds or renames a language, then rereads the list. */
export function useSaveLanguage() {
  const queryClient = useQueryClient()
  return async (save: LanguageSave): Promise<LanguageSaveResult> =>
    settleMutation(queryClient, saveLanguage({ data: save }), { refetch: [languagesQuery().queryKey] })
}
