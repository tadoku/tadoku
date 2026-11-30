import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { catalogRegistry } from 'paper-ui/catalog'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { DocumentPage } from '../src/documentation/DocumentPage'

const buttonDocument = catalogRegistry.documents.find(
  document => document.id === 'component.button',
)!
const inputDocument = catalogRegistry.documents.find(
  document => document.id === 'component.input',
)!
const flashDocument = catalogRegistry.documents.find(
  document => document.id === 'component.flash',
)!
const tabsDocument = catalogRegistry.documents.find(
  document => document.id === 'component.tabs',
)!
const drawerDocument = catalogRegistry.documents.find(
  document => document.id === 'component.drawer',
)!

const componentDocuments = catalogRegistry.documents.filter(
  document => document.kind === 'component',
)
const acceptedPageSections = new Set([
  'examples',
  'usage',
  'variantsAndStates',
  'behavior',
  'contentGuidance',
  'accessibility',
])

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
    expect(screen.queryByText('Owner')).not.toBeInTheDocument()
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
    expect(
      screen.queryByRole('heading', { name: 'Overview' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: 'Implementation' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: 'API reference' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: 'Migration' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: 'Lifecycle' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: 'Metadata' }),
    ).not.toBeInTheDocument()
  })

  it('keeps every public component outline to at most six useful sections', () => {
    expect(componentDocuments.length).toBeGreaterThan(0)

    for (const document of componentDocuments) {
      const pageSections = document.sections!.pageSections

      expect(pageSections.length, document.id).toBeLessThanOrEqual(6)
      expect(
        pageSections.every(section => acceptedPageSections.has(section)),
        document.id,
      ).toBe(true)
    }
  })

  it('keeps the retained Button, Input, and Flash guidance actionable', () => {
    const { rerender } = render(<DocumentPage document={buttonDocument} />, {
      wrapper: MemoryRouter,
    })
    expect(
      screen.getByText(/Use one default button for the primary action/u),
    ).toBeInTheDocument()
    expect(screen.getByText('type=submit').tagName).toBe('CODE')

    rerender(<DocumentPage document={inputDocument} />)
    expect(
      screen.getByText(/read-only value remains focusable/u),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/error should explain how to fix the value/u),
    ).toBeInTheDocument()

    rerender(<DocumentPage document={flashDocument} />)
    expect(
      screen.getByText(/Danger is reserved for an urgent failure/u),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/visible=false removes the message/u),
    ).toBeInTheDocument()
  })

  it('teaches when Tabs and Drawer are the right primitives', () => {
    const { rerender } = render(<DocumentPage document={tabsDocument} />, {
      wrapper: MemoryRouter,
    })
    expect(screen.getByText(/same local context/u)).toBeInTheDocument()
    expect(
      screen.getByText(/for linked destinations with their own URLs/u),
    ).toBeInTheDocument()

    rerender(<DocumentPage document={drawerDocument} />)
    expect(
      screen.getByText(/^Use Drawer for a supporting task/u),
    ).toBeInTheDocument()
    expect(screen.getByText(/dedicated page/u)).toBeInTheDocument()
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

  it('keeps keyboard and labelling rules in the page Accessibility section', () => {
    render(<DocumentPage document={buttonDocument} />, {
      wrapper: MemoryRouter,
    })

    const accessibility = screen.getByRole('region', { name: 'Accessibility' })
    expect(accessibility).toHaveTextContent(
      'Enter and Space activate a button; anchors retain native Enter behavior.',
    )
    expect(accessibility).toHaveTextContent(
      'Icon-only actions need an explicit aria-label.',
    )
  })
})
