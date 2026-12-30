import { queryOptions, useQueryClient } from '@tanstack/react-query'
import { createServerFn } from '@tanstack/react-start'
import type { ImmersionLanguage } from 'api-client'
import { adminKeys, adminOnly } from './admin-access'
import { settleMutation } from './mutation'
import { failureMessage, type Read } from './result'
import { stringifySearch } from './search'
import { z } from './zod'

/** Adding a language, whose code can't change afterwards, or renaming one. */
export type LanguageSave =
  | { kind: 'add'; code: string; name: string }
  | { kind: 'rename'; code: string; name: string }

type LanguageFailure =
  | { ok: false; reason: 'exists' | 'rejected' | 'forbidden' | 'unavailable' }
  | { ok: false; reason: 'rejected'; field: 'code' | 'name'; message: string }

export type LanguageSaveResult = { ok: true } | LanguageFailure

const languageFailures: Record<LanguageFailure['reason'], string> = {
  exists: 'A language with this code already exists.',
  rejected: 'The API rejected this language. Check the code and name.',
  forbidden: 'Every tenant shares the language list, so only an administrator in production can change it. Nothing changed.',
  unavailable: 'Couldn’t confirm the language change. Reload to check before trying again.',
}

export const languageFailure = (result: LanguageFailure) =>
  'field' in result ? result.message : failureMessage(languageFailures, result.reason)

/** Keep the entire name for the API. An input's maxLength would count UTF-16 units and truncate valid names. */
export const languageName = z.string().trim().min(1, 'Enter a name.')

/** A code becomes a path segment of the language's address. The API checks its length. */
export const languageCode = z.string().trim().min(1, 'Enter a code.')
  .refine(code => code !== '.' && code !== '..', 'A code can’t be “.” or “..”.')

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
    code: languageCode,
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
