import { moderationContestAudit, moderationContestList, moderationOriginalLog, moderationParticipantList, moderationParticipantLogs } from 'api-client'
import { moderationPageSize } from './admin-moderation'
import type { Content } from './result'
import { sessionCookie, sessionRequest } from './session.server'

async function read<T>(request: Promise<{ data?: T; response?: Response }>): Promise<Content<T>> {
  const { data, response } = await request
  if (data) return { kind: 'found', data }
  return response && [401, 403, 404].includes(response.status) ? { kind: 'not-found' } : { kind: 'unavailable' }
}

const paging = (page: number) => ({ page: page - 1, page_size: moderationPageSize })

export async function readContests({ official, page }: { official: boolean; page: number }) {
  const result = await read(moderationContestList({
    ...sessionRequest('moderationContestList', sessionCookie()),
    query: { official, ...paging(page) },
  }))
  if (result.kind !== 'found') return result
  const contests = result.data.contests.flatMap(({ id, title, private: hidden }) => id ? [{ id, title, private: hidden }] : [])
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
