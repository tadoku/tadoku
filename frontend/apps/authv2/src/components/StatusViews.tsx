import { useEffect } from 'react'
import { useLocation, useMatch, useRouteContext } from '@tanstack/react-router'
import { buttonClassName } from 'paper-ui'
import { continuation, withReturnTo } from '../lib/identity'
import type { AccountSearch } from '../lib/search'
import { CardPage } from '../patterns/CardPage'
export function Unavailable() {
  const location = useLocation({ select: current => current.href })
  const recovery = useMatch({ from: '/recovery', shouldThrow: false })
  if (recovery?.search.sent) return <RecoverySent search={recovery.search} />
  return (
    <CardPage
      title="We can’t reach your account right now"
      lead="The account service didn’t respond."
    >
      <a className={buttonClassName({ fullWidth: true })} href={location}>Try again</a>
    </CardPage>
  )
}

export function NotFound() {
  return (
    <CardPage title="Page not found" lead="This account page doesn’t exist. It may have moved.">
      <a className={buttonClassName({ variant: 'outline', fullWidth: true })} href="/">Go to your account</a>
    </CardPage>
  )
}

/** Shown after a deletion request, whoever is signed in now and whether or not the session API answers. */
export function Deleted() {
  const appUrl = useRouteContext({ from: '__root__', select: context => context.identity.appUrl })
  return (
    <CardPage title="Your account is deleted" lead="You’ve been logged out, and you can’t log in to this account again.">
      <div className="grid gap-4 *:m-0 *:leading-170 mb-7">
        <p>Its data will be removed shortly.</p>
        <p>We’ve sent a notice to your old email address.</p>
      </div>
      <a className={buttonClassName({ variant: 'outline', fullWidth: true })} href={appUrl}>Go to Tadoku</a>
    </CardPage>
  )
}

/** The generic confirmation needs no account data, even when the session read fails after submission. */
export function RecoverySent({ search }: { readonly search: AccountSearch }) {
  const origin = useRouteContext({ from: '__root__', select: context => context.identity.origin })
  const next = continuation(search.return_to, origin)
  const login = withReturnTo('/login', next)

  // oxlint-disable-next-line paper/no-effect -- The query changes without a page load, leaving focus on the body.
  useEffect(() => {
    const heading = document.querySelector('main h1')
    if (!(heading instanceof HTMLHeadingElement)) return
    heading.tabIndex = -1
    heading.focus()
    return () => heading.removeAttribute('tabindex')
  }, [])

  return (
    <CardPage title="Check your email" footer={<a href={login}>Back to log in</a>}>
      <div className="grid gap-4 *:m-0 *:leading-170" role="status">
        <p>If an account uses that address, we’ve sent it a link to choose a new password. The link works once and expires after an hour.</p>
        <p>Nothing arrived? Check your spam folder, or <a href={withReturnTo('/recovery', next)}>send another link</a>.</p>
      </div>
    </CardPage>
  )
}
