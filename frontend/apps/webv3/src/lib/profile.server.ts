import {
  immersionProfileFindByUserId,
  immersionProfileListLogs,
  immersionProfileYearlyActivityByUserId,
  immersionProfileFetchSummary,
  immersionProfileYearlyContestRegistrationsByUserId,
  type ImmersionLogs,
} from 'api-client'
import {
  activityPageSize,
  contestPageSize,
  recentLogCount,
  type ContestHistory,
  type ProfileActivity,
  type ProfileStatistics,
} from './profile'
import { filterQuery, type LogFilters } from './contest-filters'
import type { Read } from './result'
import { readAsVisitor, sessionRequest } from './session.server'

/** A generated operation's validated answer; any refusal, failure or malformed answer leaves the section unavailable. */
async function section<T>(request: Promise<{ data?: T }>): Promise<Read<T>> {
  const { data } = await request.catch(() => ({ data: undefined }))
  return data === undefined ? { ok: false } : { ok: true, data }
}

/**
 * Contest history includes private contests for their participant and administrators, so it is read with the
 * visitor's session. A rejected session cookie falls back to the public history.
 */
export async function readContestHistory(userId: string, year: number, page: number): Promise<Read<ContestHistory>> {
  const answer = await readAsVisitor(cookie => immersionProfileYearlyContestRegistrationsByUserId({
    ...sessionRequest('immersionProfileYearlyContestRegistrationsByUserId', cookie),
    path: { userId, year },
    query: { page_size: contestPageSize, page: page - 1 },
  }).catch(() => ({ data: undefined, response: undefined })))
  const data = answer.data
  if (!data) return { ok: false }

  const contests = []
  for (const { contest, languages } of data.registrations) {
    // Request bodies share the registration schema, so its contest is optional there; history needs it.
    if (!contest?.id) return { ok: false }
    contests.push({
      id: contest.id,
      title: contest.title,
      private: contest.private,
      contest_start: contest.contest_start,
      contest_end: contest.contest_end,
      languages: languages.map(language => language.name),
    })
  }
  return { ok: true, data: { contests, total: data.total_size } }
}

export function readProfileSummary(userId: string, year: number | 'all', filters: LogFilters) {
  return section(immersionProfileFetchSummary({
    ...sessionRequest('immersionProfileFetchSummary'),
    path: { userId },
    query: { ...filterQuery(filters), ...(year === 'all' ? {} : { year }) },
  }))
}

export async function readProfileStatistics(userId: string, year: number | 'all', page: number): Promise<ProfileStatistics> {
  const [profile, activity, contests] = await Promise.all([
    immersionProfileFindByUserId({ ...sessionRequest('immersionProfileFindByUserId'), path: { userId } }),
    year === 'all' ? null : section(immersionProfileYearlyActivityByUserId({
      ...sessionRequest('immersionProfileYearlyActivityByUserId'), path: { userId, year },
    })),
    year === 'all' ? null : readContestHistory(userId, year, page),
  ])

  if (profile?.response?.status === 404) return { status: 'not-found' }
  if (!profile?.data) return { status: 'unavailable' }
  return {
    status: 'found',
    today: new Date().toISOString().slice(0, 10),
    profile: profile.data,
    activity,
    contests,
  }
}

/** The newest logs for the home page, without the profile the page's statistics already read. */
export function readRecentLogs(userId: string): Promise<Read<ImmersionLogs>> {
  return section(immersionProfileListLogs({
    ...sessionRequest('immersionProfileListLogs'),
    path: { user_id: userId },
    query: { page_size: recentLogCount, page: 0, include_deleted: false },
  }))
}

export async function readProfileActivity(userId: string, page: number, date?: string): Promise<ProfileActivity> {
  const [profile, logs] = await Promise.all([
    immersionProfileFindByUserId({ ...sessionRequest('immersionProfileFindByUserId'), path: { userId } }),
    section(immersionProfileListLogs({
      ...sessionRequest('immersionProfileListLogs'),
      path: { user_id: userId },
      query: { page_size: activityPageSize, page: page - 1, include_deleted: false, ...(date ? { date } : {}) },
    })),
  ])

  if (profile?.response?.status === 404) return { status: 'not-found' }
  if (!profile?.data) return { status: 'unavailable' }
  return { status: 'found', profile: profile.data, logs }
}
