import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { catalogRegistry } from 'paper-ui/catalog'
import { DocsShell } from '../src/app/DocsShell'

describe('docs shell wordmark', () => {
  it('renders the accent and reversed wordmarks as one labelled image', () => {
    render(
      <MemoryRouter>
        <DocsShell documents={catalogRegistry.documents}>Content</DocsShell>
      </MemoryRouter>,
    )

    const home = screen.getByRole('link', { name: 'Tadoku Paper' })
    const wordmark = screen.getByRole('img', { name: 'Tadoku' })
    const logoImages = home.querySelectorAll('.docs-wordmark__image')

    expect(wordmark).toHaveClass('docs-wordmark')
    expect(logoImages).toHaveLength(2)
    expect(home.querySelectorAll('img')).toHaveLength(4)
    expect(home).not.toHaveTextContent('Tadoku Paper')
    expect(logoImages[0]).toHaveAttribute(
      'src',
      expect.stringContaining('wordmark-accent.svg'),
    )
    expect(logoImages[1]).toHaveAttribute(
      'src',
      expect.stringContaining('wordmark-reversed.svg'),
    )

    for (const logo of logoImages) {
      expect(logo).toHaveAttribute('alt', '')
      expect(logo).toHaveAttribute('aria-hidden', 'true')
      expect(logo).toHaveAttribute('width', '126.4')
      expect(logo).toHaveAttribute('height', '23.2')
    }
  })
})
