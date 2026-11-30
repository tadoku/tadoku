import { cn, focusRing } from 'paper-ui'
import { catalogRegistry, parseCatalogText } from 'paper-ui/catalog'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

const LINK_CLASS = cn(focusRing(), 'text-link')

function documentHref(documentId: string, section?: string): string {
  const document = catalogRegistry.documents.find(
    candidate => candidate.id === documentId,
  )
  if (!document) throw new Error(`Unknown catalogue document "${documentId}"`)
  return section ? `${document.route}#${section}` : document.route
}

/** A router link to a catalogue document, or one of its sections, by document ID. */
export function DocumentLink({
  id,
  section,
  children,
}: {
  id: string
  section?: string
  children: ReactNode
}) {
  return (
    <Link className={LINK_CLASS} to={documentHref(id, section)}>
      {children}
    </Link>
  )
}

/** Renders catalogue prose as `parseCatalogText` splits it; document links become router links. */
export function CatalogText({ text }: { text: string }) {
  return (
    <>
      {parseCatalogText(text).map((part, index) => {
        switch (part.kind) {
          case 'text':
            return part.text
          case 'code':
            return <code key={index}>{part.text}</code>
          case 'external-link':
            return (
              <a key={index} className={LINK_CLASS} href={part.href}>
                {part.label}
              </a>
            )
          case 'document-link':
            return (
              <DocumentLink
                key={index}
                id={part.documentId}
                section={part.section}
              >
                {part.label}
              </DocumentLink>
            )
        }
      })}
    </>
  )
}
