import { Link } from '@tanstack/react-router'
import type { NavigationLinkProps } from 'paper-ui'
import { parseSearch } from '../lib/search'

/**
 * Renders Paper navigation links: same-host paths, with any query and fragment, through the router; other origins as
 * plain links.
 */
export function renderLink({ href, ...props }: NavigationLinkProps & { activeOptions?: { exact: boolean } }) {
  if (!href.startsWith('/') || href.startsWith('//')) return <a href={href} {...props} />

  const url = new URL(href, 'http://same-host')
  return <Link to={url.pathname} search={parseSearch(url.search)} hash={url.hash.slice(1) || undefined} {...props} />
}

/**
 * Renders navigation links that mark themselves current: the router's own match only when the whole path and search
 * match, as it would otherwise also mark a link on every page under it.
 */
export const renderExactLink = (props: NavigationLinkProps) =>
  renderLink({ ...props, activeOptions: { exact: true } })

/** A link written in JSX, rendered as `renderLink` renders it. */
export const AppLink = renderLink
