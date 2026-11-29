import { profileUsersList } from 'api-client'
import type { Read } from './leaderboard'
import { sessionCookie, sessionRequest } from './session.server'

export async function readUserCount(): Promise<Read<number>> {
  const { data } = await profileUsersList({
    ...sessionRequest('profileUsersList', sessionCookie()),
    query: { page_size: 1, page: 0 },
  }).catch(() => ({ data: undefined }))
  return data ? { ok: true, data: data.total_size } : { ok: false }
}
