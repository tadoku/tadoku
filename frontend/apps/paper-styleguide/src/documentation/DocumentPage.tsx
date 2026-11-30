import {
  catalogRegistry,
  type CatalogDocument,
  type CatalogDocumentationSection,
  type ComponentPageSectionKey,
} from 'paper-ui/catalog'
import { CatalogText } from './CatalogText'
import { ComponentWorkbench } from './ComponentWorkbench'
import { FoundationSpecimen } from './FoundationSpecimen'
import { DocumentGuide } from './FoundationGuide'
import { ItemList } from './ItemList'
import { DocumentLayout, DocumentSection, Eyebrow } from './DocumentLayout'
import { accentRail, cn, focusRing, StatusTag, typography } from 'paper-ui'
import { CATEGORY_LABELS, LIFECYCLE_TONES } from '../app/catalogue'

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

function Hero({ document }: { document: CatalogDocument }) {
  const showsLifecycle =
    document.kind !== 'foundation' && document.kind !== 'governance'
  return (
    <header className={cn(accentRail(), 'mb-12 ps-4')}>
      <Eyebrow>{CATEGORY_LABELS[document.category]}</Eyebrow>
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
    <DocumentSection id={id}>
      <h2 className={typography({ role: 'section' })}>{section.heading}</h2>
      {section.content.map(paragraph => (
        <p key={paragraph}>
          <CatalogText text={paragraph} />
        </p>
      ))}
    </DocumentSection>
  )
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
    <DocumentSection id="usage">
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
    </DocumentSection>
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
    <DocumentSection id="examples" wide>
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
    </DocumentSection>
  )
}

function VariantsAndStatesSection({ document }: { document: CatalogDocument }) {
  const sections = document.sections?.required
  return (
    <DocumentSection id="variantsAndStates">
      <h2 className={typography({ role: 'section' })}>Variants and states</h2>
      <h3>Variants</h3>
      <SectionParagraphs section={sections?.variants} />
      <h3>States and adaptation</h3>
      <SectionParagraphs section={sections?.statesAndAdaptation} />
    </DocumentSection>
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

  return (
    <DocumentLayout masthead={<Hero document={document} />}>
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
    </DocumentLayout>
  )
}

function GuidanceSection({ document }: { document: CatalogDocument }) {
  return (
    <DocumentSection
      id="guidance"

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
    </DocumentSection>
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
    <DocumentSection
      id="accessibility"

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
    </DocumentSection>
  )
}

function ContractSection({ document }: { document: CatalogDocument }) {
  const { api } = document
  return (
    <DocumentSection id="contract">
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
    </DocumentSection>
  )
}

function MetadataSection({ document }: { document: CatalogDocument }) {
  return (
    <DocumentSection id="metadata">
      <h2 className={typography({ role: 'section' })}>Metadata</h2>
      <Metadata document={document} />
    </DocumentSection>
  )
}

function FoundationDocumentPage({ document }: { document: CatalogDocument }) {
  return (
    <DocumentLayout masthead={<Hero document={document} />}>
      <DocumentSection id="specimen" wide>
        <h2 className={typography({ role: 'section' })}>Examples and usage</h2>
        <FoundationSpecimen document={document} />
      </DocumentSection>
      <GuidanceSection document={document} />
      <AccessibilitySection document={document} />
      <ContractSection document={document} />
      <MetadataSection document={document} />
      <DocumentFooter document={document} />
    </DocumentLayout>
  )
}

function GeneralDocumentPage({ document }: { document: CatalogDocument }) {
  const fixture = catalogRegistry.fixtures.find(candidate =>
    document.fixtureIds.includes(candidate.id),
  )

  return (
    <DocumentLayout masthead={<Hero document={document} />}>
      {fixture ? (
        <DocumentSection id="preview" wide>
          <ComponentWorkbench document={document} fixtures={[fixture]} />
        </DocumentSection>
      ) : null}
      <GuidanceSection document={document} />
      <AccessibilitySection document={document} />
      <DocumentGuide document={document} />
      <ContractSection document={document} />
      <MetadataSection document={document} />
      <DocumentFooter document={document} />
    </DocumentLayout>
  )
}

function GovernanceDocumentPage({ document }: { document: CatalogDocument }) {
  return (
    <DocumentLayout masthead={<Hero document={document} />}>
      <DocumentGuide document={document} />
      <DocumentFooter document={document} />
    </DocumentLayout>
  )
}

export function DocumentPage({ document }: { document: CatalogDocument }) {
  if (document.kind === 'component') {
    return <ComponentDocumentPage document={document} />
  }
  if (document.kind === 'foundation') {
    return <FoundationDocumentPage document={document} />
  }
  if (document.kind === 'governance') {
    return <GovernanceDocumentPage document={document} />
  }
  return <GeneralDocumentPage document={document} />
}
