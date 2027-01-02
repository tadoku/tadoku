import { Link, useRouter, type ErrorComponentProps } from '@tanstack/react-router'
import { Button, EmptyState, buttonClassName } from 'paper-ui'
import { useEffect, useRef } from 'react'
import { routeAnnouncerId, scheduleArrival } from '../lib/arrival'
import { reportClientError } from '../lib/client-errors'

export function NotFoundView() {
  return (
    <EmptyState
      headingLevel={1}
      title="Page not found"
      description="This address doesn’t match a page on Tadoku."
      actions={<Link to="/" className={buttonClassName()}>Return home</Link>}
    />
  )
}

export function ErrorView({ error }: ErrorComponentProps) {
  const router = useRouter()
  const retrying = useRef(false)
  // oxlint-disable-next-line paper/no-effect -- Report a committed route error to browser telemetry.
  useEffect(() => reportClientError('route', error), [error])

  async function retry(button: Element) {
    if (retrying.current) return
    retrying.current = true
    const { pathname } = router.state.location
    // The title can stay the same, so clear the previous announcement before reloading.
    document.getElementById(routeAnnouncerId)?.replaceChildren()
    try {
      await router.invalidate()
      // A path change has its own arrival. Query and fragment changes alone do not.
      if (router.state.location.pathname === pathname) scheduleArrival(button)
    } finally {
      retrying.current = false
    }
  }

  return (
    <EmptyState
      headingLevel={1}
      title="This page couldn’t load"
      actions={<Button onClick={event => void retry(event.currentTarget)}>Try again</Button>}
    />
  )
}

/** A page-shaped placeholder: the destination's title and a few rows with text-shaped blocks. */
export function PendingView() {
  return (
    <div role="status" className="grid gap-5">
      <p className="sr-only">Loading…</p>
      <div className="h-8 w-1/3 bg-skeleton" />
      <div className="mt-2 grid max-w-article gap-1">
        {[0, 1, 2, 3, 4].map(row => (
          <div key={row} className="grid gap-2 border-b border-skeleton py-4">
            <div className="h-4 w-1/2 bg-skeleton" />
            <div className="h-3 w-1/3 bg-skeleton" />
          </div>
        ))}
      </div>
    </div>
  )
}

/** Use the navbar's loading delay for in-page reads that often finish in a single round trip. */
export function DelayedPendingView() {
  return <div className="transition-opacity delay-loading starting:opacity-0"><PendingView /></div>
}

/**
 * A polite live region that stays mounted before announcements arrive. An initial pending message waits
 * one animation frame after mount so the empty live region is committed first; later updates write in place.
 */
export function LiveStatus({ message }: { message?: string }) {
  const ref = useRef<HTMLParagraphElement>(null)
  const mounted = useRef(false)
  // oxlint-disable-next-line paper/no-effect -- Update the committed live region node after the initial paint so screen readers observe pending announcements.
  useEffect(() => {
    const node = ref.current
    if (!node) return
    if (mounted.current) {
      node.textContent = message ?? ''
      return
    }
    if (!message) {
      mounted.current = true
      return
    }
    // oxlint-disable-next-line paper/no-effect -- Defer initial pending text past mount; the enclosing effect cancels the frame on cleanup.
    const frame = requestAnimationFrame(() => {
      mounted.current = true
      node.textContent = message
    })
    return () => cancelAnimationFrame(frame)
  }, [message])
  return <p ref={ref} role="status" className="sr-only" />
}
