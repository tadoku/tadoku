// @vitest-environment jsdom

import React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

Reflect.set(globalThis, 'React', React)
Reflect.set(globalThis, 'ResizeObserver', class {
  observe() {}
  unobserve() {}
  disconnect() {}
})

vi.mock('next/config', () => ({
  default: () => ({
    publicRuntimeConfig: {
      homeUrl: 'https://tadoku.test',
      adminUrl: 'https://admin.tadoku.test',
      apiEndpoint: 'https://tadoku.test/api/internal',
    },
  }),
}))
vi.mock('@app/common/session', () => ({
  useSession: () => [{ id: 'a0000000-0000-4000-8000-000000000001' }],
  useUserRole: () => 'admin',
}))

import LogsList from './LogsList'
import { useContestLogs } from './contest-api'

const contestId = 'c0000000-0000-4000-8000-000000000001'

const log = (id: string, description: string) => ({
  id,
  user_id: 'b0000000-0000-4000-8000-000000000001',
  user_display_name: 'Reader',
  description,
  language: { code: 'jpn', name: 'Japanese' },
  activity: { id: 1, name: 'Reading' },
  unit_name: 'Page',
  tags: [],
  amount: 10,
  modifier: 1,
  score: 10,
  created_at: '2027-01-02T00:00:00Z',
  deleted: false,
})

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })

// A contest with two logs; detaching removes one from later list responses.
function stubContestApi() {
  let logs = [
    log('d0000000-0000-4000-8000-000000000001', 'Kept log'),
    log('d0000000-0000-4000-8000-000000000002', 'Detached log'),
  ]
  vi.stubGlobal('fetch', async (request: Request) => {
    const path = new URL(request.url).pathname

    if (request.method === 'POST' && path.includes('/moderation/detach/')) {
      logs = logs.filter(it => !path.endsWith(it.id))
      return new Response(null, { status: 200 })
    }
    if (path.endsWith(`/contests/${contestId}/logs`)) {
      return json({ total_size: logs.length, next_page_token: '', logs })
    }
    if (path.endsWith(`/contests/${contestId}`)) {
      return json({
        id: contestId,
        title: 'Round',
        contest_start: '2027-01-01',
        contest_end: '2027-01-31',
        registration_end: '2027-01-20',
        private: false,
        official: true,
        allowed_languages: null,
        allowed_activities: [{ id: 1, name: 'Reading' }],
      })
    }
    return new Response(null, { status: 404 })
  })
}

// The contest updates page lists 50 logs per page.
function ContestUpdates() {
  const logs = useContestLogs({
    contestId,
    page: 1,
    pageSize: 50,
    includeDeleted: false,
  })
  return <LogsList logs={logs} contestId={contestId} showUsername />
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('removing a log from a contest', () => {
  it('drops the log from the contest updates list', async () => {
    stubContestApi()
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <ContestUpdates />
      </QueryClientProvider>,
    )

    await screen.findByText('Detached log')
    const rows = screen.getAllByRole('row')
    const menu = rows
      .find(row => row.textContent?.includes('Detached log'))!
      .querySelector('button')!
    fireEvent.click(menu)
    fireEvent.click(await screen.findByText('Remove from contest'))
    fireEvent.change(await screen.findByPlaceholderText(/Duplicate entry/), {
      target: { value: 'Duplicate' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Yes, remove it' }))

    await waitFor(() =>
      expect(screen.queryByText('Remove log from contest')).toBeNull(),
    )
    await waitFor(() => expect(screen.queryByText('Detached log')).toBeNull())
    expect(screen.getByText('Kept log')).toBeTruthy()
  })
})
