import { useHydrated } from '@tanstack/react-router'
import DOMPurify from 'dompurify'
import { cn, prose } from 'paper-ui'
import { lazy, Suspense, useId } from 'react'

const Markdown = lazy(() => import('./Markdown'))

/**
 * A CMS body as the public site shows it: page HTML through DOMPurify's defaults, post Markdown through the blog's
 * renderer. It renders after hydration, where the browser's DOMPurify is available.
 */
export function AdminContentBody({ body, format }: { body: string; format: 'html' | 'markdown' }) {
  const hydrated = useHydrated()
  if (!hydrated) return null
  return format === 'html'
    ? <div className={prose({ className: 'content-prose' })} dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(body) }} />
    : <div className={prose({ className: 'content-prose' })}><Suspense fallback={null}><Markdown>{body}</Markdown></Suspense></div>
}

/** The live preview pane shown beside a wide editor or on its own tab when narrow. */
export function AdminContentPreview({ title, body, format, split }: {
  title: string
  body: string
  format: 'html' | 'markdown'
  split: boolean
}) {
  const previewId = useId()
  return (
    <section aria-labelledby={previewId} className={cn('grid min-w-0 content-start gap-4 bg-paper px-gutter py-6', split && 'border-s border-rule-subtle')}>
      <h2 id={previewId} className={cn('m-0 font-body text-label leading-label text-muted uppercase', !split && 'sr-only')}>Preview</h2>
      {title.trim() || body.trim() ? (
        <>
          {title.trim() ? <p className="m-0 font-display text-section font-bold leading-section">{title}</p> : null}
          <AdminContentBody body={body} format={format} />
        </>
      ) : <p className="m-0 text-muted">Start typing to see a preview.</p>}
    </section>
  )
}
