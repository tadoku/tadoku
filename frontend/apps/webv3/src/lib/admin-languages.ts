import { queryOptions, useQueryClient } from '@tanstack/react-query'
import { createServerFn } from '@tanstack/react-start'
import type { ImmersionLanguage } from 'api-client'
import { adminOnly } from './admin-access'
import type { Read } from './leaderboard'
import { z } from './zod'

/** Adding a language, whose code can't change afterwards, or renaming one. */
export type LanguageSave =
  | { kind: 'add'; code: string; name: string }
  | { kind: 'rename'; code: string; name: string }

export type LanguageSaveResult = { ok: true } | { ok: false; reason: 'exists' | 'rejected' | 'forbidden' | 'unavailable' }

export const languageLimits = { code: 10, name: 100 }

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
    code: z.string().trim().min(1).max(languageLimits.code),
    name: z.string().trim().min(1).max(languageLimits.name),
  }))
  .handler(async ({ data }) => {
    const { writeLanguage } = await import('./admin-languages.server')
    return writeLanguage(data)
  })

/** Every language learners can log, in the API's order. */
export const languagesQuery = () => queryOptions({
  queryKey: ['admin', 'languages'],
  queryFn: (): Promise<Read<ImmersionLanguage[]>> => getLanguages(),
  staleTime: 30_000,
  retry: false,
})

/** Adds or renames a language, then rereads the list. */
export function useSaveLanguage() {
  const queryClient = useQueryClient()
  return async (save: LanguageSave): Promise<LanguageSaveResult> => {
    const result = await saveLanguage({ data: save }).catch((): LanguageSaveResult => ({ ok: false, reason: 'unavailable' }))
    if (result.ok) await queryClient.invalidateQueries({ queryKey: languagesQuery().queryKey })
    return result
  }
}
