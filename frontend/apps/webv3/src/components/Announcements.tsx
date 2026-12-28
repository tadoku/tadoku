import { useQuery } from '@tanstack/react-query'
import { rootRouteId, ScriptOnce, useHydrated, useLoaderData, useRouterState } from '@tanstack/react-router'
import { Button, Flash, touchTarget, useToast } from 'paper-ui'
import { XMarkIcon, iconClassName } from 'paper-ui/icons'
import { useState } from 'react'
import { reportClientError } from '../lib/client-errors'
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

const dismissalLost = 'Couldn’t save that you closed this. It may show up again.'

/**
 * Hides the announcements this browser dismissed, and their list when none is left, before the first paint: the server
 * cannot read localStorage, so its HTML holds every one. React leaves them out once the page hydrates.
 */
const hideDismissed = `try {
  const list = document.currentScript.previousElementSibling
  const dismissed = JSON.parse(localStorage.getItem('${storageKey}') ?? '[]')
  for (const item of list.children) item.hidden = dismissed.includes(item.dataset.announcement)
  list.hidden = [...list.children].every(item => item.hidden)
} catch {}`

/** The CMS's running announcements, each until this browser dismisses it. */
export function Announcements() {
  const hydrated = useHydrated()
  const toast = useToast()
  const { data: announcements = [] } = useQuery(announcementsQuery())
  const currentPath = useRouterState({ select: state => state.location.pathname })
  const [dismissed, setDismissed] = useState(readDismissed)

  const dismiss = (id: string, button: HTMLButtonElement) => {
    const next = [...new Set([...dismissed, ...readDismissed(), id])]
    // Another tab may already have dismissed the adjacent announcement.
    const neighbor = (direction: 'nextElementSibling' | 'previousElementSibling') => {
      let item = button.closest('[data-announcement]')?.[direction]
      while (item && next.includes(item.getAttribute('data-announcement') ?? '')) item = item[direction]
      return item?.querySelector('button')
    }
    const target = neighbor('nextElementSibling') ?? neighbor('previousElementSibling') ?? button.closest('main')
    target?.focus()
    setDismissed(next)
    try {
      // Dismissals of announcements that have ended are forgotten here.
      localStorage.setItem(storageKey, JSON.stringify(next.filter(kept => announcements.some(item => item.id === kept))))
    } catch (error) {
      toast.add({ variant: 'warning', description: dismissalLost })
      reportClientError('handled', `Announcement dismissal not saved: ${String(error)}`)
    }
  }

  // Until the page hydrates, every announcement renders as it did on the server and `hideDismissed` hides some.
  const visible = announcements.filter(announcement => !hydrated || !dismissed.includes(announcement.id))
  if (!visible.length) return null
  return <>
    <div className="mb-8 grid gap-2" suppressHydrationWarning>
      {visible.map(announcement => (
        <Flash
          key={announcement.id}
          data-announcement={announcement.id}
          suppressHydrationWarning
          variant={announcement.tone}
          action={
            <Button
              variant="ghost"
              aria-label="Dismiss announcement"
              title="Dismiss"
              disabled={!hydrated}
              onClick={event => dismiss(announcement.id, event.currentTarget)}
            >
              <XMarkIcon className={iconClassName()} aria-hidden="true" />
            </Button>
          }
        >
          <div className="grid gap-1 wrap-anywhere [&_p]:m-0">
            <div className="grid gap-1" dangerouslySetInnerHTML={{ __html: announcement.html }} />
            <LearnMore href={learnMoreHref(announcement.href)} currentPath={currentPath} />
          </div>
        </Flash>
      ))}
    </div>
    <ScriptOnce>{hideDismissed}</ScriptOnce>
  </>
}

function LearnMore({ href, currentPath }: { href: string | undefined; currentPath: string }) {
  const { pageUrl } = useLoaderData({ from: rootRouteId })
  if (!href || !URL.canParse(href, pageUrl)) return null
  const target = new URL(href, pageUrl)
  if (target.origin === new URL(pageUrl).origin && target.pathname === currentPath) return null
  return <a className={touchTarget({ className: 'text-link hover:text-link-hover' })} href={href}>Learn more</a>
}
