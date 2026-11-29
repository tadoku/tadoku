import {
  catalogRegistry,
  type CatalogDocument,
  type CatalogDocumentationSection,
  type ComponentPageSectionKey,
} from 'paper-ui/catalog'
import { CatalogText } from './CatalogText'
import { ComponentWorkbench } from './ComponentWorkbench'
import { FoundationSpecimen } from './FoundationSpecimen'
import { GovernanceGuide } from './FoundationGuide'
import { ItemList } from './ItemList'
import { type OutlineItem, TableOfContents } from './TableOfContents'
import { accentRail, cn, focusRing, StatusTag, typography } from 'paper-ui'
import { CATEGORY_LABELS } from '../app/catalogue'
const documentSection =
  'max-w-docs-section scroll-mt-24 [&+&]:mt-12 [&>h2]:mb-5 [&>h2]:mt-0 [&>h3]:mb-2.5 [&>h3]:mt-7 [&>h2+h3]:mt-0 [&>p]:mb-4 [&>p]:mt-0 [&>p]:max-w-measure'
const wideDocumentSection = cn(documentSection, 'max-w-none')

const FOUNDATION_OUTLINE: readonly OutlineItem[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'specimen', label: 'Examples and usage' },
  { id: 'guidance', label: 'Guidance' },
  { id: 'accessibility', label: 'Accessibility' },
  { id: 'contract', label: 'Public contract' },
  { id: 'metadata', label: 'Metadata' },
]

function sourceHref(sourcePath: string): string {
  const repositoryPath = sourcePath.startsWith('docs/')
    ? sourcePath
    : `frontend/packages/paper-ui/${sourcePath}`
  return `https://github.com/tadoku/tadoku/blob/main/${repositoryPath}`
}

function Metadata({ document }: { document: CatalogDocument }) {
  return (
    <dl className="[&>div]:grid [&>div]:grid-cols-metadata-list [&>div]:gap-4 [&>div]:border-b [&>div]:border-rule-subtle [&>div]:py-3 max-tablet:[&>div]:grid-cols-1 max-tablet:[&>div]:gap-0 [&_dt]:text-metadata [&_dt]:text-muted [&_dd]:mb-0 [&_dd]:ms-0 [&_dd]:mt-1">
      <div>
        <dt>Canonical route</dt>
        <dd>
          <code>{document.route}</code>
        </dd>
      </div>
      <div>
        <dt>Source</dt>
        <dd>
          <a
            className={cn(focusRing(), 'text-link')}
            href={sourceHref(document.sourcePath)}
          >
            <code>{document.sourcePath}</code>
          </a>
        </dd>
      </div>
      <div>
        <dt>Dependencies</dt>
        <dd>
          {[
            ...document.dependencies.documents,
            ...document.dependencies.packages,
          ].join(', ') || 'None'}
        </dd>
      </div>
    </dl>
  )
}

const LIFECYCLE_TONES = {
  Experimental: 'warning',
  Stable: 'success',
  Deprecated: 'danger',
} as const

function Hero({ document }: { document: CatalogDocument }) {
  const showsLifecycle =
    document.kind !== 'foundation' && document.kind !== 'governance'
  return (
    <header className={cn(accentRail(), 'mb-12 ps-4')}>
      <p className="m-0 text-metadata font-semibold tracking-caps text-link uppercase">
        {CATEGORY_LABELS[document.category]}
      </p>
      <div className="mb-4 mt-1 flex flex-wrap items-center gap-x-3 gap-y-2">
        <h1 className={cn(typography({ role: 'page' }), 'm-0')}>
          {document.name}
        </h1>
        {showsLifecycle ? (
          <StatusTag tone={LIFECYCLE_TONES[document.lifecycle]}>
            {document.lifecycle}
          </StatusTag>
        ) : null}
      </div>
      <p className="m-0 max-w-measure text-component leading-165 text-muted">
        {document.summary}
      </p>
    </header>
  )
}

function DocumentFooter({ document }: { document: CatalogDocument }) {
  return (
    <p className="mb-0 mt-16 max-w-docs-section border-t border-rule-subtle pt-4 text-metadata text-muted">
      Reviewed {document.reviewDate} · paper-ui {document.packageVersion}
    </p>
  )
}

function ComponentSection({
  id,
  section,
}: {
  id: string
  section: CatalogDocumentationSection
}) {
  return (
    <section
      id={id}
      className="max-w-docs-section scroll-mt-24 [&+&]:mt-12 [&>h2]:mb-5 [&>h2]:mt-0 [&>h3]:mb-2.5 [&>h3]:mt-7 [&>h2+h3]:mt-0 [&>p]:mb-4 [&>p]:mt-0 [&>p]:max-w-measure"
    >
      <h2 className={typography({ role: 'section' })}>{section.heading}</h2>
      {section.content.map(paragraph => (
        <p key={paragraph}>
          <CatalogText text={paragraph} />
        </p>
      ))}
    </section>
  )
}

const COMPONENT_PAGE_HEADINGS: Readonly<
  Record<ComponentPageSectionKey, string>
> = {
  usage: 'Usage',
  examples: 'Examples',
  variantsAndStates: 'Variants and states',
  behavior: 'Behavior',
  contentGuidance: 'Content guidance',
  accessibility: 'Accessibility',
}

function SectionParagraphs({
  section,
}: {
  section?: CatalogDocumentationSection
}) {
  return section ? (
    <>
      {section.content.map(paragraph => (
        <p key={paragraph}>
          <CatalogText text={paragraph} />
        </p>
      ))}
    </>
  ) : null
}

function UsageSection({ document }: { document: CatalogDocument }) {
  const sections = document.sections?.required
  return (
    <section
      id="usage"
      className="max-w-docs-section scroll-mt-24 [&+&]:mt-12 [&>h2]:mb-5 [&>h2]:mt-0 [&>h3]:mb-2.5 [&>h3]:mt-7 [&>h2+h3]:mt-0 [&>p]:mb-4 [&>p]:mt-0 [&>p]:max-w-measure"
    >
      <h2 className={typography({ role: 'section' })}>Usage</h2>
      <h3>Use when</h3>
      <SectionParagraphs section={sections?.whenToUse} />
      <h3>Avoid when</h3>
      <SectionParagraphs section={sections?.whenNotToUse} />
      <h3>Choosing between components</h3>
      <SectionParagraphs section={sections?.choosingBetween} />
      <h3>How it is composed</h3>
      <SectionParagraphs section={sections?.anatomy} />
      <ItemList
        heading="Common mistakes"
        items={document.guidance.commonMistakes}
      />
    </section>
  )
}

function ExamplesSection({
  document,
  fixtures,
}: {
  document: CatalogDocument
  fixtures: Parameters<typeof ComponentWorkbench>[0]['fixtures']
}) {
  return (
    <section id="examples" className={wideDocumentSection}>
      <h2 className={typography({ role: 'section' })}>Examples</h2>
      <ComponentWorkbench document={document} fixtures={fixtures} />
      <div className="mt-6 max-w-measure [&>p]:mb-4 [&>p]:mt-0">
        <SectionParagraphs
          section={document.sections?.required.recommendedExample}
        />
        <SectionParagraphs
          section={document.sections?.required.implementation}
        />
      </div>
    </section>
  )
}

function VariantsAndStatesSection({ document }: { document: CatalogDocument }) {
  const sections = document.sections?.required
  return (
    <section
      id="variantsAndStates"
      className="max-w-docs-section scroll-mt-24 [&+&]:mt-12 [&>h2]:mb-5 [&>h2]:mt-0 [&>h3]:mb-2.5 [&>h3]:mt-7 [&>h2+h3]:mt-0 [&>p]:mb-4 [&>p]:mt-0 [&>p]:max-w-measure"
    >
      <h2 className={typography({ role: 'section' })}>Variants and states</h2>
      <h3>Variants</h3>
      <SectionParagraphs section={sections?.variants} />
      <h3>States and adaptation</h3>
      <SectionParagraphs section={sections?.statesAndAdaptation} />
    </section>
  )
}

function PublicComponentSection({
  keyName,
  document,
  fixtures,
}: {
  keyName: ComponentPageSectionKey
  document: CatalogDocument
  fixtures: Parameters<typeof ComponentWorkbench>[0]['fixtures']
}) {
  if (keyName === 'usage') return <UsageSection document={document} />
  if (keyName === 'examples') {
    return <ExamplesSection document={document} fixtures={fixtures} />
  }
  if (keyName === 'variantsAndStates') {
    return <VariantsAndStatesSection document={document} />
  }
  if (keyName === 'accessibility') {
    return <AccessibilitySection document={document} />
  }

  const sourceKey = keyName === 'contentGuidance' ? 'contentGuidance' : keyName
  const section = document.sections?.required[sourceKey]
  return section ? <ComponentSection id={keyName} section={section} /> : null
}

function ComponentDocumentPage({ document }: { document: CatalogDocument }) {
  const fixtures = catalogRegistry.fixtures.filter(fixture =>
    document.fixtureIds.includes(fixture.id),
  )
  const pageSections = document.sections?.pageSections ?? []
  const relatedPatterns = document.sections?.required.relatedPatterns
  const outline: OutlineItem[] = [
    ...pageSections.map(key => ({
      id: key,
      label: COMPONENT_PAGE_HEADINGS[key],
    })),
    ...(relatedPatterns
      ? [{ id: 'relatedPatterns', label: relatedPatterns.heading }]
      : []),
  ]

  return (
    <div className="grid grid-cols-document justify-center gap-docs-y max-lg:grid-cols-document-narrow">
      <article>
        <Hero document={document} />
        {pageSections.map(key => (
          <PublicComponentSection
            key={key}
            keyName={key}
            document={document}
            fixtures={fixtures}
          />
        ))}
        {relatedPatterns ? (
          <ComponentSection id="relatedPatterns" section={relatedPatterns} />
        ) : null}
        <DocumentFooter document={document} />
      </article>
      <TableOfContents items={outline} />
    </div>
  )
}

function GuidanceSection({ document }: { document: CatalogDocument }) {
  return (
    <section
      id="guidance"
      className={documentSection}
      aria-labelledby="guidance-heading"
    >
      <h2 id="guidance-heading" className={typography({ role: 'section' })}>
        Guidance
      </h2>
      <div className="grid grid-cols-1 gap-7">
        <ItemList heading="When to use" items={document.guidance.whenToUse} />
        <ItemList heading="Avoid when" items={document.guidance.whenNotToUse} />
        <ItemList heading="Rules" items={document.guidance.content} />
        <ItemList
          heading="Common mistakes"
          items={document.guidance.commonMistakes}
        />
      </div>
    </section>
  )
}

function AccessibilitySection({ document }: { document: CatalogDocument }) {
  const lead = document.sections?.required.accessibility?.content ?? []
  const { keyboard, knownConstraints } = document.accessibility
  const requirements = document.accessibility.requirements.filter(
    requirement => !lead.includes(requirement),
  )
  if (
    !lead.length &&
    !requirements.length &&
    !keyboard.length &&
    !knownConstraints.length
  ) {
    return null
  }

  return (
    <section
      id="accessibility"
      className={documentSection}
      aria-labelledby="accessibility-heading"
    >
      <h2
        id="accessibility-heading"
        className={typography({ role: 'section' })}
      >
        Accessibility
      </h2>
      {lead.map(paragraph => (
        <p key={paragraph}>
          <CatalogText text={paragraph} />
        </p>
      ))}
      <div className="grid grid-cols-1 gap-7">
        <ItemList heading="Requirements" items={requirements} />
        <ItemList heading="Keyboard" items={keyboard} />
        <ItemList heading="Known constraints" items={knownConstraints} />
      </div>
    </section>
  )
}

function ContractSection({ document }: { document: CatalogDocument }) {
  const { api } = document
  return (
    <section id="contract" className={documentSection}>
      <h2 className={typography({ role: 'section' })}>Public contract</h2>
      {api.defaults.map(paragraph => (
        <p key={paragraph}>
          <CatalogText text={paragraph} />
        </p>
      ))}
      <div className="grid grid-cols-1 gap-7">
        <ItemList heading="Controls" items={api.react} code />
        <ItemList heading="Types" items={api.publicTypes} code />
        <ItemList heading="CSS classes" items={api.cssClasses} code />
        <ItemList
          heading="Not part of the contract"
          items={api.invalidCombinations}
        />
      </div>
    </section>
  )
}

function MetadataSection({ document }: { document: CatalogDocument }) {
  return (
    <section id="metadata" className={documentSection}>
      <h2 className={typography({ role: 'section' })}>Metadata</h2>
      <Metadata document={document} />
    </section>
  )
}

function FoundationDocumentPage({ document }: { document: CatalogDocument }) {
  return (
    <div className="grid grid-cols-document justify-center gap-docs-y max-lg:grid-cols-document-narrow">
      <article>
        <div id="overview">
          <Hero document={document} />
        </div>
        <div id="specimen" className={wideDocumentSection}>
          <h2 className={typography({ role: 'section' })}>
            Examples and usage
          </h2>
          <FoundationSpecimen document={document} />
        </div>
        <GuidanceSection document={document} />
        <AccessibilitySection document={document} />
        <ContractSection document={document} />
        <MetadataSection document={document} />
        <DocumentFooter document={document} />
      </article>
      <TableOfContents items={FOUNDATION_OUTLINE} />
    </div>
  )
}

function GeneralDocumentPage({ document }: { document: CatalogDocument }) {
  const fixture = catalogRegistry.fixtures.find(candidate =>
    document.fixtureIds.includes(candidate.id),
  )
  const outline = FOUNDATION_OUTLINE.filter(item => item.id !== 'specimen')
  const generalOutline = fixture
    ? [
        ...outline.slice(0, 1),
        { id: 'preview', label: 'Preview canvas' },
        ...outline.slice(1),
      ]
    : outline
  const outlineWithUsage = [...generalOutline, { id: 'usage', label: 'Usage' }]

  return (
    <div className="grid grid-cols-document justify-center gap-docs-y max-lg:grid-cols-document-narrow">
      <article>
        <div id="overview">
          <Hero document={document} />
        </div>
        {fixture ? (
          <div id="preview" className={wideDocumentSection}>
            <ComponentWorkbench document={document} fixtures={[fixture]} />
          </div>
        ) : null}
        <GuidanceSection document={document} />
        <AccessibilitySection document={document} />
        <GovernanceGuide document={document} />
        <ContractSection document={document} />
        <MetadataSection document={document} />
        <DocumentFooter document={document} />
      </article>
      <TableOfContents items={outlineWithUsage} />
    </div>
  )
}

export function DocumentPage({ document }: { document: CatalogDocument }) {
  if (document.kind === 'component') {
    return <ComponentDocumentPage document={document} />
  }
  if (document.kind === 'foundation') {
    return <FoundationDocumentPage document={document} />
  }
  return <GeneralDocumentPage document={document} />
}
