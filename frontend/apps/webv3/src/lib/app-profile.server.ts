import { immersionAppFindById, type ImmersionAppProfile } from 'api-client'
import type { Content } from './result'
import { sessionRequest } from './session.server'

export async function readAppProfile(id: string): Promise<Content<ImmersionAppProfile>> {
  const result = await immersionAppFindById({
    ...sessionRequest('immersionAppFindById'),
    path: { id },
  })
  if (result.response?.status === 404) return { kind: 'not-found' }
  return result.data ? { kind: 'found', data: result.data } : { kind: 'unavailable' }
}
