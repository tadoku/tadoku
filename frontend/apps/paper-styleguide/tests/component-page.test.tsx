import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { catalogRegistry, parseCatalogText } from 'paper-ui/catalog'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { DocumentPage } from '../src/documentation/DocumentPage'

const buttonDocument = catalogRegistry.documents.find(
  document => document.id === 'component.button',
)!
const componentDocuments = catalogRegistry.documents.filter(
  document => document.kind === 'component',
)

describe('Stable component documentation', () => {
  it('keeps the masthead to category, name, status and summary', () => {
    render(<DocumentPage document={buttonDocument} />, {
      wrapper: MemoryRouter,
    })

    const masthead = screen
      .getByRole('heading', { level: 1, name: 'Button' })
      .closest('header')
    expect(masthead).toHaveTextContent(
      /^ActionsButtonStableTriggers an immediate action/u,
    )
    expect(
      screen.getByText(
        `Reviewed ${buttonDocument.reviewDate} · paper-ui 0.1.0`,
      ),
    ).toBeInTheDocument()
  })

  it('shows a concise, user-facing outline instead of the registry schema', () => {
    render(<DocumentPage document={buttonDocument} />, {
      wrapper: MemoryRouter,
    })

    const [outline] = screen.getAllByRole('navigation', {
      name: 'On this page',
    })
    expect(
      within(outline!)
        .getAllByRole('link')
        .map(link => link.textContent),
    ).toEqual([
      'Examples',
      'Usage',
      'Variants and states',
      'Behavior',
      'Content guidance',
      'Accessibility',
      'Related patterns',
    ])
    expect(
      screen.getByRole('heading', { level: 2, name: 'Related patterns' }),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/for focused confirmation and/u),
    ).toBeInTheDocument()
  })

  it('switches Preview, Code and API with arrow keys', async () => {
    const user = userEvent.setup()
    render(<DocumentPage document={buttonDocument} />, {
      wrapper: MemoryRouter,
    })

    const tabs = screen.getByRole('tablist', { name: 'Example views' })
    expect(
      within(tabs)
        .getAllByRole('tab')
        .map(tab => tab.textContent),
    ).toEqual(['Preview', 'Code', 'API'])
    const preview = within(tabs).getByRole('tab', { name: 'Preview' })
    preview.focus()
    await user.keyboard('{ArrowRight}')
    expect(within(tabs).getByRole('tab', { name: 'Code' })).toHaveFocus()
    expect(screen.getByRole('tabpanel', { name: 'Code' })).toHaveTextContent(
      /import\s+\{[^}]*\bButton/u,
    )

    await user.keyboard('{ArrowRight}')
    expect(within(tabs).getByRole('tab', { name: 'API' })).toHaveFocus()
    expect(
      screen.getByRole('heading', { name: 'Public types' }),
    ).toBeInTheDocument()
  })

  it.each(componentDocuments)(
    'shows the guidance and accessibility text the registry has for $name',
    document => {
      render(<DocumentPage document={document} />, { wrapper: MemoryRouter })

      const page = screen.getByRole('article')
      for (const text of [
        ...Object.values(document.sections!.required).flatMap(
          section => section.content,
        ),
        ...document.guidance.commonMistakes,
        ...document.accessibility.requirements,
        ...document.accessibility.keyboard,
        ...document.accessibility.knownConstraints,
      ]) {
        const shown = parseCatalogText(text)
          .map(part => ('label' in part ? part.label : part.text))
          .join('')
        expect(page).toHaveTextContent(shown.replace(/\s+/gu, ' ').trim())
      }
    },
  )
})
