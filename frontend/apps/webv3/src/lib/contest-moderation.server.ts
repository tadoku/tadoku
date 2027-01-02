import {
  moderationContestAudit, moderationLogCorrection, moderationScorePreview, moderationParticipantList, moderationParticipantLogs,
  moderationRegistrationPreview, moderationRegistrationUpdate, zImmersionErrorResponse, zModerationRegistrationPreviewQuery,
} from 'api-client'
import { draftOwnerCookie, measureBody } from './logs.server'
import { entrySnapshot, moderationPageSize, type Correction, type CorrectionSave, type RegistrationChange } from './contest-moderation'
import type { Content } from './result'
import { sessionCookie, sessionRequest } from './session.server'

async function read<T>(request: Promise<{ data?: T; response?: Response }>): Promise<Content<T>> {
  const { data, response } = await request
  if (data) return { kind: 'found', data }
  return response && [401, 403, 404].includes(response.status) ? { kind: 'not-found' } : { kind: 'unavailable' }
}

const paging = (page: number) => ({ page: page - 1, page_size: moderationPageSize })
const { minItems: minLanguages = 0, maxItems: maxLanguages } = zModerationRegistrationPreviewQuery.shape.language.toJSONSchema()

export async function readParticipants({ contestId, query, page, userId }: {
  contestId: string; query: string; page: number; userId?: string
}) {
  const result = await read(moderationParticipantList({
    ...sessionRequest('moderationParticipantList', sessionCookie()),
    path: { contestId },
    query: { query, user_id: userId, ...paging(page) },
  }))
  if (result.kind !== 'found') return result
  return { kind: 'found' as const, data: { ...result.data, minLanguages, maxLanguages } }
}

export function readLogs({ contestId, userId, page }: { contestId: string; userId: string; page: number }) {
  return read(moderationParticipantLogs({
    ...sessionRequest('moderationParticipantLogs', sessionCookie()),
    path: { contestId, userId },
    query: paging(page),
  }))
}

export function readAudit({ contestId, userId, page }: { contestId: string; userId?: string; page: number }) {
  return read(moderationContestAudit({
    ...sessionRequest('moderationContestAudit', sessionCookie()),
    path: { contestId },
    query: {
      user_id: userId,
      include_registration_updates: true,
      include_log_corrections: true,
      ...paging(page),
    },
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
  return moderationResult(response, error)
}

function moderationResult(response: Response | undefined, error: unknown) {
  if (response?.status === 204) return { ok: true } as const
  if (response?.status === 400) return { ok: false, reason: 'rejected' } as const
  if (response?.status === 409) {
    const blocked = zImmersionErrorResponse.safeParse(error).data?.error === 'account_deletion_in_progress'
    return { ok: false, reason: blocked ? 'blocked' : 'conflict' } as const
  }
  if (response && [401, 403, 404].includes(response.status)) return { ok: false, reason: 'forbidden' } as const
  return { ok: false, reason: 'unavailable' } as const
}

export function readCorrectionScore({ measure, tags, ...path }: Correction) {
  return read(moderationScorePreview({
    ...sessionRequest('moderationScorePreview', sessionCookie()),
    path,
    body: { ...measureBody(measure), tags },
  }))
}

export async function writeCorrection({ viewerId, page, original, measure, description, tags, revision, ...path }: CorrectionSave) {
  const session = await draftOwnerCookie(viewerId)
  if (!session.ok) return session
  // The API revision covers changes after preview. Also catch edits between opening the form and previewing.
  const current = await readLogs({ contestId: path.contestId, userId: path.userId, page })
  if (current.kind === 'not-found') return { ok: false, reason: 'forbidden' } as const
  if (current.kind === 'unavailable') return { ok: false, reason: 'unavailable' } as const
  const entry = current.data.logs.find(log => log.id === path.logId)
  if (!entry || entrySnapshot(entry) !== original) return { ok: false, reason: 'conflict' } as const
  const { response, error } = await moderationLogCorrection({
    ...sessionRequest('moderationLogCorrection', session.data),
    path,
    body: { ...measureBody(measure), tags, revision, description: description || undefined },
  })
  return moderationResult(response, error)
}
