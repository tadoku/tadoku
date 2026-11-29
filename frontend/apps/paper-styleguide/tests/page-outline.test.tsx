import { render, screen, within } from '@testing-library/react'
import { catalogRegistry } from 'paper-ui/catalog'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { DocumentPage } from '../src/documentation/DocumentPage'
import { SetupPage } from '../src/documentation/SetupPage'

function documentById(id: string) {
  const document = catalogRegistry.documents.find(
    candidate => candidate.id === id,
  )
  if (!document) throw new Error(`Missing ${id}`)
  return document
}

function expectOutlineToMatchHeadings() {
  const sectionHeadings = within(screen.getByRole('article'))
    .getAllByRole('heading', { level: 2 })
    .map(heading => heading.textContent)

  const outlines = screen.getAllByRole('navigation', { name: 'On this page' })
  expect(outlines.length).toBeGreaterThan(0)
  for (const outline of outlines) {
    const links = within(outline).getAllByRole('link')
    expect(links.map(link => link.textContent)).toEqual(sectionHeadings)
    for (const link of links) {
      const target = document.getElementById(
        link.getAttribute('href')!.slice(1),
      )
      expect(
        target?.querySelector(':scope > h2')?.textContent,
        link.getAttribute('href')!,
      ).toBe(link.textContent)
    }
  }
}

describe('page outline', () => {
  it.each([
    'governance.changelog',
    'component.button',
    'foundation.color',
    'pattern.logging',
  ])('lists each section of %s by its heading', id => {
    render(
      <MemoryRouter>
        <DocumentPage document={documentById(id)} />
      </MemoryRouter>,
    )
    expectOutlineToMatchHeadings()
  })

  it('lists each Setup section by its heading', () => {
    render(
      <MemoryRouter>
        <SetupPage />
      </MemoryRouter>,
    )
    expectOutlineToMatchHeadings()
  })
})
