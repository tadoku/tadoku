import type {
  CatalogCategory,
  CatalogDocument,
  CatalogRegistry,
} from 'paper-ui/catalog'

export type ResolvedCatalogRoute =
  | { kind: 'document'; document: CatalogDocument }
  | { kind: 'redirect'; to: string }
  | { kind: 'not-found' }

// The catalogue is a learning path, not an inventory: navigation and the index
// list these groups in this order, under these labels, so common foundations
// and primitives come ahead of increasingly contextual material.
export const CATEGORY_LABELS: Readonly<Record<CatalogCategory, string>> = {
  foundations: 'Foundations',
  actions: 'Actions',
  forms: 'Forms',
  feedback: 'Feedback',
  navigation: 'Navigation',
  overlays: 'Overlays',
  'data-display': 'Data display',
  'page-structure': 'Page structure',
  patterns: 'Patterns',
  experiments: 'Experiments',
  governance: 'Governance',
}

export const LIFECYCLE_TONES = {
  Experimental: 'warning',
  Stable: 'success',
  Deprecated: 'danger',
} as const satisfies Record<CatalogDocument['lifecycle'], string>

export interface NavigationGroup {
  id: CatalogCategory
  label: string
  documents: CatalogDocument[]
}

// Documents missing from their group's list sort alphabetically after it, so
// additions stay deterministic until their teaching position is chosen.
const NAVIGATION_DOCUMENT_ORDER: Readonly<
  Partial<Record<CatalogCategory, readonly string[]>>
> = {
  foundations: [
    'Principles',
    'Color',
    'Typography',
    'Spacing and density',
    'Layout',
    'Shape and borders',
    'Elevation',
    'Iconography',
    'Motion',
    'Brand',
  ],
  actions: ['Button', 'ButtonGroup', 'ActionMenu'],
  forms: [
    'Input',
    'TextArea',
    'Select',
    'Checkbox',
    'RadioSelect',
    'ToggleSelect',
    'RadioGroup',
    'Autocomplete',
    'MultiAutocomplete',
    'TagsInput',
    'AmountWithUnit',
    'FilterMenu',
    'AppliedFilters',
  ],
  feedback: ['Flash', 'Loading', 'Toast', 'StatusTag', 'EmptyState'],
  navigation: [
    'Navbar',
    'Sidebar',
    'Breadcrumb',
    'Tabbar',
    'Tabs',
    'Pagination',
    'VerticalTabbar',
  ],
  overlays: ['Modal', 'Drawer'],
  'data-display': [
    'Surface',
    'Table',
    'HeatmapChart',
    'StackedBarChart',
    'StatGrid',
    'DescriptionList',
  ],
  'page-structure': ['PageHeader', 'SectionHeading'],
  patterns: ['Logging', 'Filter bar'],
  experiments: ['Logging v2'],
  governance: ['Contributing', 'Changelog'],
}

function compareByCuratedOrder(
  left: string,
  right: string,
  order: readonly string[],
): number {
  const leftIndex = order.indexOf(left)
  const rightIndex = order.indexOf(right)

  if (leftIndex !== -1 || rightIndex !== -1) {
    if (leftIndex === -1) return 1
    if (rightIndex === -1) return -1
    return leftIndex - rightIndex
  }

  return left.localeCompare(right)
}

function normalizePath(path: string): string {
  const withoutQuery = path.split(/[?#]/u, 1)[0] || '/'
  const withLeadingSlash = withoutQuery.startsWith('/')
    ? withoutQuery
    : `/${withoutQuery}`

  return withLeadingSlash.length > 1
    ? withLeadingSlash.replace(/\/+$/u, '')
    : withLeadingSlash
}

export function resolveCatalogRoute(
  pathname: string,
  registry: CatalogRegistry,
): ResolvedCatalogRoute {
  const path = normalizePath(pathname)
  const document = registry.documents.find(
    candidate => normalizePath(candidate.route) === path,
  )

  if (document) return { kind: 'document', document }

  for (const redirect of registry.redirects) {
    if (normalizePath(redirect.from) === path) {
      return { kind: 'redirect', to: normalizePath(redirect.to) }
    }
  }

  const aliasOwner = registry.documents.find(candidate =>
    candidate.aliases.some(alias => normalizePath(alias) === path),
  )

  return aliasOwner
    ? { kind: 'redirect', to: normalizePath(aliasOwner.route) }
    : { kind: 'not-found' }
}

export function buildNavigationGroups(
  documents: readonly CatalogDocument[],
): NavigationGroup[] {
  return Object.entries(CATEGORY_LABELS)
    .map(([id, label]) => {
      const category = id as CatalogCategory
      return {
        id: category,
        label,
        documents: documents
          .filter(document => document.category === category)
          .sort((left, right) =>
            compareByCuratedOrder(
              left.name,
              right.name,
              NAVIGATION_DOCUMENT_ORDER[category] ?? [],
            ),
          ),
      }
    })
    .filter(group => group.documents.length > 0)
}

export const SETUP_PAGE = {
  name: 'Setup',
  route: '/setup',
  summary:
    'Install once, add Tailwind CSS with Paper’s theme, then compose pages from token utilities and Paper components.',
} as const

export interface SearchResult {
  id: string
  name: string
  summary: string
  route: string
  lifecycle?: CatalogDocument['lifecycle']
}

interface SearchEntry {
  result: SearchResult
  terms: readonly string[]
}

function searchEntries(
  documents: readonly CatalogDocument[],
): readonly SearchEntry[] {
  return [
    {
      result: { id: 'setup', ...SETUP_PAGE },
      terms: [
        'getting started',
        'install',
        'pnpm',
        'tailwind',
        'vite',
        'forms',
      ],
    },
    ...documents.map(document => ({
      result: {
        id: document.id,
        name: document.name,
        summary: document.summary,
        route: document.route,
        lifecycle: document.lifecycle,
      },
      terms: [
        document.route,
        document.category,
        document.kind,
        document.lifecycle,
        ...document.aliases,
        ...document.keywords,
      ],
    })),
  ]
}

export function searchCatalog(
  documents: readonly CatalogDocument[],
  query: string,
): SearchResult[] {
  const entries = searchEntries(documents)
  const terms = query.trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean)

  if (terms.length === 0) {
    return entries.slice(0, 8).map(({ result }) => result)
  }

  const phrase = terms.join(' ')
  return entries
    .map(({ result, terms: entryTerms }) => {
      const haystack = [result.name, result.summary, ...entryTerms]
        .join(' ')
        .toLocaleLowerCase()
      const name = result.name.toLocaleLowerCase()
      const matches = terms.every(term => haystack.includes(term))

      return {
        result,
        score: matches
          ? name === phrase
            ? 3
            : name.startsWith(phrase)
              ? 2
              : 1
          : 0,
      }
    })
    .filter(({ score }) => score > 0)
    .sort(
      (left, right) =>
        right.score - left.score ||
        left.result.name.localeCompare(right.result.name),
    )
    .map(({ result }) => result)
}
