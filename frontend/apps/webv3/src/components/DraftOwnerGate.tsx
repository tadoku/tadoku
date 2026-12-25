import { useQuery } from '@tanstack/react-query'
import { Button, EmptyState, buttonClassName } from 'paper-ui'
import { Fragment, useState, type ReactNode } from 'react'
import { useLoginUrl, viewerQueryOptions, type Viewer } from '../lib/session'

/**
 * Renders a draft for the account that owns it: the first account seen signed in on this page, even if the page opened
 * signed out, and whether that account was an administrator then. The owner stays fixed when the session later ends or
 * changes, so the draft stays visible and is never saved for another account. Without an owner it explains why.
 */
export function DraftOwnerGate({ signIn, suspended = 'Activity cannot be saved for this account.', children }: {
  signIn: { title: string; description?: string }
  /** Why a suspended account cannot continue. */
  suspended?: string
  children: (viewerId: string, admin: boolean) => ReactNode
}) {
  const viewerQuery = useQuery(viewerQueryOptions())
  const owner = useDraftOwner(viewerQuery.data)
  const loginUrl = useLoginUrl()

  if (owner) return <Fragment key={owner.id}>{children(owner.id, owner.admin)}</Fragment>

  switch (viewerQuery.data?.status) {
    case 'anonymous':
      return (
        <EmptyState
          headingLevel={1}
          title={signIn.title}
          description={signIn.description}
          actions={<a className={buttonClassName()} href={loginUrl}>Log in</a>}
        />
      )
    case 'banned':
      return (
        <EmptyState
          headingLevel={1}
          title="Your account is suspended"
          description={suspended}
        />
      )
    case 'signed-in':
    case 'unavailable':
    case undefined:
    default:
      return (
        <EmptyState
          headingLevel={1}
          title="Account service unavailable"
          description="We couldn’t check your session."
          actions={<Button onClick={() => void viewerQuery.refetch()}>Try again</Button>}
        />
      )
  }
}

function useDraftOwner(viewer: Viewer | undefined) {
  const signedIn = viewer?.status === 'signed-in' ? { id: viewer.userId, admin: viewer.role === 'admin' } : null
  const [owner, setOwner] = useState(signedIn)
  if (!owner && signedIn) setOwner(signedIn)
  return owner ?? signedIn
}
