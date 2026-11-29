import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { ResolvedCatalogueRoute } from '../src/app/routes'

describe('document surfaces', () => {
  it('uses a semantic Paper surface for the not-found state', () => {
    render(
      <MemoryRouter initialEntries={['/outside-the-catalogue']}>
        <ResolvedCatalogueRoute />
      </MemoryRouter>,
    )

    const notFound = screen
      .getByRole('heading', { name: 'This Paper page does not exist.' })
      .closest('section')
    expect(notFound).toHaveClass(
      'not-found',
      'paper-surface-card',
      'paper-elevation-flat',
      'paper-accent-rail',
    )
  })
})
