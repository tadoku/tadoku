import { useState, type ReactNode } from 'react'
import { Button, cluster, cn, typography } from 'paper-ui'
import type { CatalogDocument } from 'paper-ui/catalog'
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
  const [status, setStatus] = useState('')
  return (
    <div className="my-6 min-w-0 [&_h3]:m-0 [&_h3]:grow [&_h3]:basis-60 [&_pre]:max-w-full [&_pre]:overflow-auto [&_pre]:border [&_pre]:border-rule [&_pre]:bg-canvas [&_pre]:p-4 [&_pre]:text-fine [&_pre]:leading-165 [&_pre]:text-ink [&_pre_code]:wrap-normal [&_[role=status]]:text-sm">
      <div className={cluster()}>
        <h3>{label}</h3>
        <Button
          variant="outline"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(code)
              setStatus('Copied.')
            } catch {
              setStatus('Select the code below and copy it manually.')
            }
          }}
        >
          Copy code
        </Button>
        <span role="status">{status}</span>
      </div>
      <CodeBlock code={code} label={label} language={language} />
    </div>
  )
}

/**
 * A captioned reference table. `stack` turns each row into a block of label and values below the md breakpoint;
 * `scroll` keeps the grid and scrolls inside a focusable region, for data that is wide by nature.
 */
export function ReferenceTable({
  label,
  layout = 'stack',
  children,
  className,
}: {
  label: string
  layout?: 'stack' | 'scroll'
  children: ReactNode
  className?: string
}) {
  const table = (
    <table
      className={cn(
        'w-full border-collapse text-start text-sm [&_caption]:mb-3 [&_caption]:text-start [&_caption]:font-bold [&_:is(th,td)]:border-b [&_:is(th,td)]:border-rule [&_:is(th,td)]:p-3 [&_:is(th,td)]:text-start [&_:is(th,td)]:align-top [&_:is(th,td)]:wrap-break-word [&_th]:font-semibold [&_th_code]:whitespace-nowrap [&_td_code]:wrap-break-word',
        layout === 'stack'
          ? 'max-md:block max-md:[&_:is(caption,tbody,tr,th,td)]:block max-md:[&_thead]:sr-only max-md:[&_tr]:border-b max-md:[&_tr]:border-rule max-md:[&_tr]:py-3 max-md:[&_:is(th,td)]:border-0 max-md:[&_:is(th,td)]:px-0 max-md:[&_:is(th,td)]:py-1'
          : 'min-w-reference-table [&_th]:min-w-32 max-xs:[&_:is(th,td)]:px-1 max-xs:[&_:is(th,td)]:py-2',
        className,
      )}
    >
      <caption>{label}</caption>
      {children}
    </table>
  )
  if (layout === 'stack') return <div className="my-6 min-w-0">{table}</div>
  return (
    <div
      className="my-6 overflow-x-auto"
      role="region"
      aria-label={label}
      tabIndex={0}
    >
      <p className="hidden max-md:sticky max-md:start-0 max-md:block max-md:text-xs max-md:text-muted">
        Scroll horizontally to see all columns.
      </p>
      {table}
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
                <th key={i} scope="row">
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
            return <h3 key={index}>{block.text}</h3>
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
