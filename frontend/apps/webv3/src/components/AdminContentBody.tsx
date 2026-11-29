import { useHydrated } from '@tanstack/react-router'
import DOMPurify from 'dompurify'
import { prose } from 'paper-ui'
import { lazy, Suspense } from 'react'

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
