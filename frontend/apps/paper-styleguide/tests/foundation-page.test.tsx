import { render, screen, within } from '@testing-library/react'
import {
  catalogRegistry,
  parseCatalogText,
  type CatalogDocument,
} from 'paper-ui/catalog'
import { theme } from 'paper-ui/tokens'
import cutMeterUrl from 'paper-ui/assets/brand/cut-meter.svg?no-inline'
import wordmarkUrl from 'paper-ui/assets/brand/wordmark-accent.svg?no-inline'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { DocsShell } from '../src/app/DocsShell'
import { CatalogIndex } from '../src/app/routes'
import { DocumentPage } from '../src/documentation/DocumentPage'

const withoutCodeMarks = (text: string) =>
  parseCatalogText(text)
    .map(part => ('label' in part ? part.label : part.text))
    .join('')

const foundationDocuments = catalogRegistry.documents.filter(
  document => document.kind === 'foundation',
)

function foundation(id: string): CatalogDocument {
  const document = foundationDocuments.find(candidate => candidate.id === id)
  if (!document) throw new Error(`Missing foundation catalogue document: ${id}`)
  return document
}

describe('foundation documents', () => {
  it.each(
    catalogRegistry.documents.filter(
      document =>
        document.kind !== 'component' && document.kind !== 'governance',
    ),
  )(
    'renders $name guidance and accessibility as authored lists rather than flattening the registry object',
    document => {
      render(<DocumentPage document={document} />, { wrapper: MemoryRouter })

      const guidance = screen.getByRole('region', { name: 'Guidance' })
      expect(
        within(guidance)
          .getAllByRole('listitem')
          .map(item => item.textContent),
      ).toEqual(
        [
          ...document.guidance.whenToUse,
          ...document.guidance.whenNotToUse,
          ...document.guidance.content,
          ...document.guidance.commonMistakes,
        ].map(withoutCodeMarks),
      )

      const accessibility = screen.getByRole('region', {
        name: 'Accessibility',
      })
      expect(
        within(accessibility)
          .getAllByRole('listitem')
          .map(item => item.textContent),
      ).toEqual(
        [
          ...document.accessibility.requirements,
          ...document.accessibility.keyboard,
          ...document.accessibility.knownConstraints,
        ].map(withoutCodeMarks),
      )
    },
  )

  it.each(foundationDocuments)(
    'renders a dedicated canonical specimen for $id',
    document => {
      render(<DocumentPage document={document} />, { wrapper: MemoryRouter })

      const specimen = screen.getByRole('region', {
        name: `${document.name} specimen`,
      })
      expect(specimen.querySelector('code')).toBeInTheDocument()
    },
  )

  it('uses the canonical packaged Cut Meter and wordmark in the Brand specimen', () => {
    render(<DocumentPage document={foundation('foundation.brand')} />, {
      wrapper: MemoryRouter,
    })

    const specimen = screen.getByRole('region', { name: 'Brand specimen' })
    expect(specimen.querySelector(`img[src="${cutMeterUrl}"]`)).toHaveAttribute(
      'alt',
      '',
    )
    expect(
      within(specimen).getAllByRole('img', { name: 'Tadoku' })[0],
    ).toHaveAttribute('src', wordmarkUrl)
  })

  it('uses the same curated foundation order on the index and in the sidebar', () => {
    const registryDocuments = catalogRegistry.documents as CatalogDocument[]
    const originalDocuments = [...registryDocuments]
    registryDocuments.reverse()

    try {
      render(
        <MemoryRouter>
          <DocsShell documents={registryDocuments}>
            <CatalogIndex />
          </DocsShell>
        </MemoryRouter>,
      )
    } finally {
      registryDocuments.splice(
        0,
        registryDocuments.length,
        ...originalDocuments,
      )
    }

    const indexSection = within(screen.getByRole('main'))
      .getByRole('heading', { name: 'Foundations' })
      .closest('section')
    if (!indexSection) throw new Error('Missing Foundations index section')
    const indexNames = within(indexSection)
      .getAllByRole('link')
      .map(link => link.textContent)

    const sidebar = screen.getByRole('navigation', { name: 'Paper catalogue' })
    const sidebarSection = within(sidebar)
      .getByRole('heading', { name: 'Foundations' })
      .closest('section')
    if (!sidebarSection) throw new Error('Missing Foundations sidebar section')
    const sidebarNames = within(sidebarSection)
      .getAllByRole('link')
      .map(link => link.textContent)

    expect(indexNames).toEqual(sidebarNames)
  })
})

it('keeps foundation documentation outside the themed visual canvas', () => {
  render(<DocumentPage document={foundation('foundation.layout')} />, {
    wrapper: MemoryRouter,
  })
  const reference = screen.getByRole('table', {
    name: 'Public composition utilities',
  })
  expect(reference.closest('[data-theme]')).toBeNull()
})

it('lists every colour token once in the colour reference', () => {
  render(<DocumentPage document={foundation('foundation.color')} />, {
    wrapper: MemoryRouter,
  })
  const colors = screen.getByRole('table', { name: 'Semantic color reference' })
  const listed = within(colors)
    .getAllByText(/^--color-/u, { selector: 'code' })
    .map(code => code.textContent)
  expect(listed.sort()).toEqual(
    Object.keys(theme.color)
      .map(token => `--color-${token}`)
      .sort(),
  )
})

it.each(['governance.contributing', 'governance.changelog'])(
  'renders %s as its guide without component-shaped sections',
  id => {
    const document = catalogRegistry.documents.find(
      candidate => candidate.id === id,
    )!
    render(<DocumentPage document={document} />, { wrapper: MemoryRouter })

    expect(
      within(screen.getByRole('article'))
        .getAllByRole('heading', { level: 2 })
        .map(heading => heading.textContent),
    ).toEqual([document.guide!.heading])
  },
)

it('renders a governance guide from the catalogue, with its links and code', () => {
  const changelog = catalogRegistry.documents.find(
    document => document.id === 'governance.changelog',
  )!
  render(<DocumentPage document={changelog} />, { wrapper: MemoryRouter })

  expect(
    screen.getByRole('link', { name: 'Package commit history' }),
  ).toHaveAttribute(
    'href',
    'https://github.com/tadoku/tadoku/commits/main/frontend/packages/paper-ui',
  )
  expect(
    screen.getAllByText('0.1.0', { selector: 'code' }).length,
  ).toBeGreaterThan(0)
})
