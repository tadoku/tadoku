import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { catalogRegistry } from 'paper-ui/catalog'
import { DocsShell } from '../src/app/DocsShell'

describe('docs shell wordmark', () => {
  it('names the home link once, before Paper', () => {
    render(
      <MemoryRouter>
        <DocsShell documents={catalogRegistry.documents}>Content</DocsShell>
      </MemoryRouter>,
    )

    const home = screen.getByRole('link', { name: 'Tadoku Paper' })
    expect(within(home).getAllByRole('img')).toEqual([
      within(home).getByRole('img', { name: 'Tadoku' }),
    ])
  })
})
