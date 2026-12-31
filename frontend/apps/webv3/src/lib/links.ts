import { rootRouteId, useLoaderData } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { useMemo } from 'react'

/** Where links lead for this request: the public web origin, the account app and the requested page itself. */
export const getPageUrls = createServerFn({ method: 'GET' }).handler(async () => {
  const { requestUrls } = await import('./urls.server')
  const { getRequest } = await import('@tanstack/react-start/server')
  const { webUrl, appOrigin, accountUrl } = requestUrls()
  const request = new URL(getRequest().url)
  return { webUrl, accountUrl, pageUrl: appOrigin + request.pathname + request.search }
})

export function useLinks() {
  const { webUrl } = useLoaderData({ from: rootRouteId })
  return useMemo(() => createLinks(webUrl), [webUrl])
}

function createLinks(base: string) {
  return {
    home: '/',
    contests: '/contests/official/1',
    newContest: '/contests/new',
    leaderboard: '/leaderboard/latest/1',
    guide: '/pages/manual',
    blog: '/blog/1',
    /** A CMS page, such as `about` or `faq`. */
    page: (slug: string) => `/pages/${encodeURIComponent(slug)}`,
    logs: '/logs/new',
    admin: '/admin',
    contest: (id: string, page = 1) => `/contests/${encodeURIComponent(id)}/leaderboard/${page}`,
    joinContest: (id: string) => `/contests/${encodeURIComponent(id)}/registration`,
    contestUpdates: (id: string, page = 1) => `/contests/${encodeURIComponent(id)}/updates/${page}`,
    contestScoring: (id: string) => `/contests/${encodeURIComponent(id)}/scoring`,
    contestModeration: (id: string) => `/contests/${encodeURIComponent(id)}/moderation`,
    profile: (id: string) => `/profile/${encodeURIComponent(id)}/statistics`,
    /** A profile's updates, optionally only one UTC day's (`YYYY-MM-DD`). */
    profileUpdates: (id: string, date?: string) =>
      `/profile/${encodeURIComponent(id)}/updates/1${date ? `?date=${date}` : ''}`,
    contestProfile: (contestId: string, userId: string, page = 1) =>
      `/contests/${encodeURIComponent(contestId)}/profile/${encodeURIComponent(userId)}/${page}`,
    /** A learner's Gravatar, proxied by the API gateway on the public web origin; 404 when they have none. */
    avatar: (userId: string) => new URL(`/api/internal/immersion/users/${encodeURIComponent(userId)}/avatar`, base).href,
    /** The signed-in account's own logs as a download, from the API gateway on the public web origin. */
    logExport: (format: 'csv' | 'json') => new URL(`/api/internal/immersion/logs/export?format=${format}`, base).href,
  }
}
