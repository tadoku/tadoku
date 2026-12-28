import { render, screen } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { CatalogText } from '../src/documentation/CatalogText'

function renderText(text: string) {
  return render(
    <MemoryRouter>
      <p>
        <CatalogText text={text} />
      </p>
    </MemoryRouter>,
  )
}

describe('catalogue text links', () => {
  it('resolves a document link to its canonical route and section', () => {
    renderText(
      'Use [a dialog](component.modal#examples) or [Drawer](component.drawer).',
    )

    expect(screen.getByRole('link', { name: 'a dialog' })).toHaveAttribute(
      'href',
      '/components/overlays/modal#examples',
    )
    expect(screen.getByRole('link', { name: 'Drawer' })).toHaveAttribute(
      'href',
      '/components/overlays/drawer',
    )
    expect(screen.getByRole('link', { name: 'Drawer' })).toHaveClass(
      'text-link',
    )
  })

  it('keeps external links and code spans', () => {
    const { container } = renderText(
      'See [MDN](https://developer.mozilla.org) and `[x](y)`.',
    )

    expect(screen.getByRole('link', { name: 'MDN' })).toHaveAttribute(
      'href',
      'https://developer.mozilla.org',
    )
    expect(container.querySelector('code')).toHaveTextContent('[x](y)')
  })

  it('fails loudly for a document the registry does not have', () => {
    expect(() =>
      renderToStaticMarkup(<CatalogText text="[Popover](component.popover)" />),
    ).toThrow(/^Unknown catalogue document "component\.popover"$/)
  })
})
