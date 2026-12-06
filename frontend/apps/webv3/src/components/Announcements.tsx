import { useQuery } from '@tanstack/react-query'
import { useHydrated, useRouterState } from '@tanstack/react-router'
import { Button, Flash, useToast } from 'paper-ui'
import { XMarkIcon, iconClassName } from 'paper-ui/icons'
import { lazy, Suspense, useState } from 'react'
import { announcementsQuery, learnMoreHref } from '../lib/content'

// The legacy key, so dismissals already saved on the same host carry over.
const storageKey = 'dismissed_announcements'

// Blocked or unreadable storage reads as nothing dismissed; the next dismissal tells the visitor if it can't be kept.
function readDismissed(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
    return Array.isArray(stored) ? stored.filter(id => typeof id === 'string') : []
  } catch {
    return []
  }
}

const dismissalLost = "We couldn't remember that you closed this announcement, so you may see it again later. Your browser might be blocking this site from saving data."

// Announcements render only after hydration, so the Markdown renderer loads then instead of in every page's entry.
const Markdown = lazy(() => import('./Markdown'))

function pathOf(href: string) {
  try { return new URL(href, location.origin).pathname } catch { return href }
}

/** The CMS's running announcements, each until this browser dismisses it. */
export function Announcements() {
  const hydrated = useHydrated()
  const toast = useToast()
  const { data: announcements = [] } = useQuery({ ...announcementsQuery(), enabled: hydrated })
  const currentPath = useRouterState({ select: state => state.location.pathname })
  // The query waits for hydration, so this browser-only read never changes server-rendered output.
  const [dismissed, setDismissed] = useState(readDismissed)

  const dismiss = (id: string) => {
    const next = [...dismissed, id]
    setDismissed(next)
    try {
      // Dismissals of announcements that have ended are forgotten here.
      localStorage.setItem(storageKey, JSON.stringify(next.filter(kept => announcements.some(item => item.id === kept))))
    } catch {
      toast.add({ variant: 'warning', description: dismissalLost })
    }
  }

  const visible = announcements.filter(announcement => !dismissed.includes(announcement.id))
  if (!visible.length) return null
  return (
    <div className="mb-8 grid gap-2">
      {visible.map(announcement => (
        <Flash
          key={announcement.id}
          variant={announcement.tone}
          action={
            <Button variant="ghost" aria-label="Dismiss announcement" title="Dismiss" onClick={() => dismiss(announcement.id)}>
              <XMarkIcon className={iconClassName()} aria-hidden="true" />
            </Button>
          }
        >
          <div className="grid gap-1 wrap-anywhere [&_p]:m-0">
            <Suspense fallback={null}>
              <Markdown>{announcement.content}</Markdown>
            </Suspense>
            <LearnMore href={learnMoreHref(announcement.href)} currentPath={currentPath} />
          </div>
        </Flash>
      ))}
    </div>
  )
}

function LearnMore({ href, currentPath }: { href: string | undefined; currentPath: string }) {
  if (!href || pathOf(href) === currentPath) return null
  return <a className="text-link hover:text-link-hover" href={href}>Learn more</a>
}
