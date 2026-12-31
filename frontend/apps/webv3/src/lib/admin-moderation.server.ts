import {
  moderationContestAudit, moderationContestList, moderationOriginalLog, moderationParticipantList, moderationParticipantLogs,
  moderationRegistrationPreview, moderationRegistrationUpdate, zImmersionErrorResponse, zModerationRegistrationPreviewQuery,
} from 'api-client'
import { moderationPageSize, type RegistrationChange } from './admin-moderation'
import type { Content } from './result'
import { sessionCookie, sessionRequest } from './session.server'

async function read<T>(request: Promise<{ data?: T; response?: Response }>): Promise<Content<T>> {
  const { data, response } = await request
  if (data) return { kind: 'found', data }
  return response && [401, 403, 404].includes(response.status) ? { kind: 'not-found' } : { kind: 'unavailable' }
}

const paging = (page: number) => ({ page: page - 1, page_size: moderationPageSize })
const { minItems: minLanguages = 0, maxItems: maxLanguages } = zModerationRegistrationPreviewQuery.shape.language.toJSONSchema()

export async function readContests({ official, page }: { official: boolean; page: number }) {
  const result = await read(moderationContestList({
    ...sessionRequest('moderationContestList', sessionCookie()),
    query: { official, ...paging(page) },
  }))
  if (result.kind !== 'found') return result
  const contests = result.data.contests.flatMap(({ id, title, private: hidden, language_code_allow_list: languages }) =>
    id ? [{ id, title, private: hidden, languages, minLanguages, maxLanguages }] : [])
  return { kind: 'found' as const, data: { contests, total: result.data.total_size } }
}

export function readParticipants({ contestId, query, page }: { contestId: string; query: string; page: number }) {
  return read(moderationParticipantList({
    ...sessionRequest('moderationParticipantList', sessionCookie()),
    path: { contestId },
    query: { query, ...paging(page) },
  }))
}

export function readLogs({ contestId, userId, page }: { contestId: string; userId: string; page: number }) {
  return read(moderationParticipantLogs({
    ...sessionRequest('moderationParticipantLogs', sessionCookie()),
    path: { contestId, userId },
    query: paging(page),
  }))
}

export function readOriginalLog(path: { contestId: string; userId: string; logId: string }) {
  return read(moderationOriginalLog({
    ...sessionRequest('moderationOriginalLog', sessionCookie()),
    path,
  }))
}

export function readAudit({ contestId, userId, page }: { contestId: string; userId?: string; page: number }) {
  return read(moderationContestAudit({
    ...sessionRequest('moderationContestAudit', sessionCookie()),
    path: { contestId },
    query: { user_id: userId, include_registration_updates: true, ...paging(page) },
  }))
}

export function readRegistrationImpact({ languageCodes, ...path }: RegistrationChange) {
  return read(moderationRegistrationPreview({
    ...sessionRequest('moderationRegistrationPreview', sessionCookie()),
    path,
    query: { language: languageCodes },
  }))
}

export async function writeRegistration({ languageCodes, revision, ...path }: RegistrationChange & { revision: string }) {
  const { response, error } = await moderationRegistrationUpdate({
    ...sessionRequest('moderationRegistrationUpdate', sessionCookie()),
    path,
    body: { language_codes: languageCodes, revision },
  })
  if (response?.status === 204) return { ok: true } as const
  if (response?.status === 400) return { ok: false, reason: 'rejected' } as const
  if (response?.status === 409) {
    const blocked = zImmersionErrorResponse.safeParse(error).data?.error === 'account_deletion_in_progress'
    return { ok: false, reason: blocked ? 'blocked' : 'conflict' } as const
  }
  if (response && [401, 403, 404].includes(response.status)) return { ok: false, reason: 'forbidden' } as const
  return { ok: false, reason: 'unavailable' } as const
}
