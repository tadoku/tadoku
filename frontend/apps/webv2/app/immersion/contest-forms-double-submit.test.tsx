// @vitest-environment jsdom

import React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

Reflect.set(globalThis, 'React', React)

vi.mock('next/config', () => ({
  default: () => ({
    publicRuntimeConfig: {
      homeUrl: 'https://tadoku.test',
      adminUrl: 'https://admin.tadoku.test',
      apiEndpoint: 'https://tadoku.test/api/internal',
    },
  }),
}))
vi.mock('next/router', () => ({ useRouter: () => ({ replace: vi.fn() }) }))

import { ContestForm } from './ContestForm'
import { ContestRegistrationForm } from './ContestRegistration'

const japanese = { code: 'jpn', name: 'Japanese' }

const contestOptions = {
  languages: [japanese],
  activities: [{ id: 1, name: 'Reading', default: true }],
  can_create_official_round: false,
}

function fillContest() {
  fill('title', 'Double click contest')
  fill('contest_start', '2027-01-01')
  fill('contest_end', '2027-01-31')
  fill('registration_end', '2027-01-20')
}

// The API never answers, like a slow network while the user clicks again.
function stubPendingApi() {
  const writes: string[] = []
  vi.stubGlobal('fetch', (input: Request) => {
    if (input.method !== 'GET') writes.push(`${input.method} ${input.url}`)
    return new Promise<Response>(() => {})
  })
  return writes
}

// The API refuses every write, like an outage while creating a contest.
function stubFailingApi() {
  const writes: string[] = []
  vi.stubGlobal('fetch', async (input: Request) => {
    if (input.method !== 'GET') writes.push(`${input.method} ${input.url}`)
    return new Response(null, { status: 500 })
  })
  return writes
}

function renderWithQueryClient(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}

function fill(name: string, value: string) {
  fireEvent.change(document.querySelector(`input[name="${name}"]`)!, {
    target: { value },
  })
}

async function clickTwice(button: HTMLElement, writes: string[]) {
  fireEvent.click(button)
  await waitFor(() => expect(writes).toHaveLength(1))
  fireEvent.click(button)
  await new Promise(resolve => setTimeout(resolve, 50))
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('submitting a contest form while the request is in flight', () => {
  it('creates one contest', async () => {
    const writes = stubPendingApi()
    renderWithQueryClient(<ContestForm configurationOptions={contestOptions} />)
    fillContest()

    const create = screen.getByRole('button', { name: 'Create' })
    await clickTwice(create, writes)

    expect(writes).toHaveLength(1)
    expect(create).toHaveProperty('disabled', true)
  })

  it('shows a failed contest creation and lets the user retry', async () => {
    const writes = stubFailingApi()
    renderWithQueryClient(<ContestForm configurationOptions={contestOptions} />)
    fillContest()

    const create = screen.getByRole('button', { name: 'Create' })
    fireEvent.click(create)

    await screen.findByText('Could not create the contest, please try again later.')
    expect(create).toHaveProperty('disabled', false)
    fireEvent.click(create)
    await waitFor(() => expect(writes).toHaveLength(2))
  })

  it('sends one registration', async () => {
    const writes = stubPendingApi()
    renderWithQueryClient(
      <ContestRegistrationForm
        contest={{
          id: 'c0000000-0000-4000-8000-000000000001',
          title: 'Round',
          contest_start: '2027-01-01',
          contest_end: '2027-01-31',
          registration_end: '2027-01-20',
          private: false,
          official: true,
          allowed_languages: [japanese],
          allowed_activities: [{ id: 1, name: 'Reading' }],
        } as React.ComponentProps<typeof ContestRegistrationForm>['contest']}
        data={{ languages: [japanese] } as React.ComponentProps<
          typeof ContestRegistrationForm
        >['data']}
        isClosed={false}
      />,
    )

    const register = screen.getByRole('button', { name: 'Register' })
    await clickTwice(register, writes)

    expect(writes).toHaveLength(1)
    expect(register).toHaveProperty('disabled', true)
  })
})
