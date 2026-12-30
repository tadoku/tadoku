import { immersionLanguageCreate, immersionLanguageList, immersionLanguageUpdate, zImmersionLanguageErrorResponse, type ImmersionLanguage } from 'api-client'
import type { LanguageSave, LanguageSaveResult } from './admin-languages'
import type { Read } from './result'
import { sessionCookie, sessionRequest } from './session.server'

const failed = { data: undefined, response: undefined, error: undefined }

export async function readLanguages(): Promise<Read<ImmersionLanguage[]>> {
  const { data } = await immersionLanguageList(sessionRequest('immersionLanguageList', sessionCookie())).catch(() => failed)
  return data ? { ok: true, data: data.languages } : { ok: false }
}

export async function writeLanguage(save: LanguageSave): Promise<LanguageSaveResult> {
  const request = save.kind === 'add'
    ? immersionLanguageCreate({
      ...sessionRequest('immersionLanguageCreate', sessionCookie()),
      body: { code: save.code, name: save.name },
    })
    : immersionLanguageUpdate({
      ...sessionRequest('immersionLanguageUpdate', sessionCookie()),
      path: { code: save.code },
      body: { name: save.name },
    })
  const { response, error } = await request.catch(() => failed)

  if (response?.ok) return { ok: true }
  if (response?.status === 409) return { ok: false, reason: 'exists' }
  if (response?.status === 400) {
    const refusal = zImmersionLanguageErrorResponse.safeParse(error)
    if (!refusal.success) return { ok: false, reason: 'rejected' }
    return {
      ok: false,
      reason: 'rejected',
      field: refusal.data.code === 'invalid_code' ? 'code' : 'name',
      message: `${refusal.data.message} Nothing changed.`,
    }
  }
  if (response?.status === 403) return { ok: false, reason: 'forbidden' }
  return { ok: false, reason: 'unavailable' }
}
