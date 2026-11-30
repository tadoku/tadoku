import type { ReactNode } from 'react'
import { cn, typography } from 'paper-ui'
import { catalogSectionId, type CatalogDocument } from 'paper-ui/catalog'
import { CatalogText } from './CatalogText'
import { CodeBlock } from './CodeBlock'
export function GuideCode({
  code,
  label = 'Complete example',
  language = 'tsx',
}: {
  code: string
  label?: string
  language?: string
}) {
  return (
    <div className="my-6 min-w-0 [&_h3]:mb-3">
      <h3>{label}</h3>
      <CodeBlock code={code} label={label} language={language} />
    </div>
  )
}

/** A captioned reference table. Below the md breakpoint each row becomes a block of its label and values. */
export function ReferenceTable({
  label,
  children,
  className,
}: {
  label: string
  children: ReactNode
  className?: string
}) {
  return (
    <div className="my-6 min-w-0">
      <table
        className={cn(
          'w-full border-collapse text-start text-sm [&_caption]:mb-3 [&_caption]:text-start [&_caption]:font-bold [&_:is(th,td)]:border-b [&_:is(th,td)]:border-rule [&_:is(th,td)]:p-3 [&_:is(th,td)]:text-start [&_:is(th,td)]:align-top [&_:is(th,td)]:wrap-break-word [&_th]:font-semibold [&_th_code]:whitespace-nowrap [&_td_code]:wrap-break-word max-md:block max-md:[&_:is(caption,tbody,tr,th,td)]:block max-md:[&_thead]:sr-only max-md:[&_tr]:border-b max-md:[&_tr]:border-rule max-md:[&_tr]:py-3 max-md:[&_:is(th,td)]:border-0 max-md:[&_:is(th,td)]:px-0 max-md:[&_:is(th,td)]:py-1',
          className,
        )}
      >
        <caption>{label}</caption>
        {children}
      </table>
    </div>
  )
}

/** The column name above a value once a stacked reference table is a list of blocks; screen readers use the header. */
export function ColumnLabel({ children }: { children: string }) {
  return (
    <span aria-hidden="true" className="hidden text-xs text-muted max-md:block">
      {children}
    </span>
  )
}

export function GuideTable({
  columns,
  rows,
  label,
}: {
  columns: readonly string[]
  rows: readonly (readonly string[])[]
  label: string
}) {
  return (
    <ReferenceTable label={label}>
      <thead>
        <tr>
          {columns.map(c => (
            <th key={c} scope="col">
              {c}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => (
          <tr key={index}>
            {row.map((cell, i) =>
              i === 0 ? (
                <th key={i} scope="row" className="md:whitespace-nowrap">
                  <CatalogText text={cell} />
                </th>
              ) : (
                <td key={i}>
                  <ColumnLabel>{columns[i] ?? ''}</ColumnLabel>
                  <CatalogText text={cell} />
                </td>
              ),
            )}
          </tr>
        ))}
      </tbody>
    </ReferenceTable>
  )
}

export function DocumentGuide({ document }: { document: CatalogDocument }) {
  if (!document.guide) return null

  return (
    <section
      id="usage"
      className="max-w-docs-section scroll-mt-24 [&+&]:mt-12 [&>h2]:mb-5 [&>h2]:mt-0 [&>h3]:mb-3 [&>h3]:mt-8 [&>p]:mb-4 [&>p]:mt-0 [&>p]:max-w-measure [&>ol]:max-w-measure min-w-0 [&_code]:wrap-anywhere"
    >
      <h2 className={typography({ role: 'section' })}>
        {document.guide.heading}
      </h2>
      {document.guide.blocks.map((block, index) => {
        switch (block.kind) {
          case 'heading':
            return (
              <h3
                key={index}
                id={catalogSectionId(block.text)}
                className="scroll-mt-24"
              >
                {block.text}
              </h3>
            )
          case 'paragraph':
            return (
              <p key={index}>
                <CatalogText text={block.text} />
              </p>
            )
          case 'steps':
            return (
              <ol key={index}>
                {block.steps.map(step => (
                  <li key={step.title}>
                    <strong>{step.title}</strong>{' '}
                    <CatalogText text={step.text} />
                  </li>
                ))}
              </ol>
            )
          case 'table':
            return (
              <GuideTable
                key={index}
                label={block.caption}
                columns={block.columns}
                rows={block.rows}
              />
            )
          case 'code':
            return (
              <GuideCode
                key={index}
                label={block.label}
                language={block.language}
                code={block.code}
              />
            )
        }
      })}
    </section>
  )
}
