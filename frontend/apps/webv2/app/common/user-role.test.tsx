// @vitest-environment jsdom

import React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Provider } from 'jotai'
import { cleanup, render, screen } from '@testing-library/react'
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

import { sessionAtom, useUserRole } from './session'

function stubRoleApi() {
  const roleRequests: string[] = []
  vi.stubGlobal('fetch', async (request: Request) => {
    roleRequests.push(request.url)
    return new Response(JSON.stringify({ role: 'admin' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  })
  return roleRequests
}

function RoleBadge({ label }: { label: string }) {
  return <span>{`${label}: ${useUserRole() ?? 'loading'}`}</span>
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the signed-in user role', () => {
  it('is fetched once for every component that reads it', async () => {
    const roleRequests = stubRoleApi()
    const session = { id: 'a0000000-0000-4000-8000-000000000001' }

    render(
      <Provider initialValues={[[sessionAtom, session]] as const}>
        <QueryClientProvider client={new QueryClient()}>
          <RoleBadge label="app" />
          <RoleBadge label="navigation" />
          <RoleBadge label="page" />
        </QueryClientProvider>
      </Provider>,
    )

    await screen.findByText('app: admin')
    await screen.findByText('page: admin')
    expect(roleRequests).toHaveLength(1)
  })
})
