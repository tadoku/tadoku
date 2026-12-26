import { Link, useRouter, type ErrorComponentProps } from '@tanstack/react-router'
import { Button, EmptyState, buttonClassName } from 'paper-ui'
import { useEffect } from 'react'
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
  // oxlint-disable-next-line paper/no-effect -- Report a committed route error to browser telemetry.
  useEffect(() => reportClientError('route', error), [error])

  async function retry(button: Element) {
    const href = router.state.location.href
    // The title can stay the same, so clear the previous announcement before reloading.
    document.getElementById(routeAnnouncerId)?.replaceChildren()
    await router.invalidate()
    if (router.state.location.href === href) scheduleArrival(button)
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
