import { Link, type HistoryState } from '@tanstack/react-router'
import type { NavigationLinkProps } from 'paper-ui'
import { parseSearch } from '../lib/search'

type RouterLinkProps = NavigationLinkProps & {
  preload?: false
  resetScroll?: false
  replace?: boolean
  state?: true | HistoryState
}

/**
 * Renders Paper navigation links: same-host paths, with any query and fragment, through the router; other origins as
 * plain links. The router marks a link current only when the whole path and search match, as it would otherwise also
 * mark a link on every page under it.
 */
export function renderLink({ href, preload, resetScroll, replace, state, ...props }: RouterLinkProps) {
  if (!href.startsWith('/') || href.startsWith('//')) return <a href={href} {...props} />

  const url = new URL(href, 'http://same-host')
  return (
    <Link
      to={url.pathname}
      preload={preload}
      resetScroll={resetScroll}
      replace={replace}
      state={state}
      search={parseSearch(url.search)}
      hash={url.hash.slice(1) || undefined}
      activeOptions={{ exact: true }}
      {...props}
    />
  )
}

/** A link written in JSX, rendered as `renderLink` renders it. */
export const AppLink = renderLink

/** Reading a series of day tooltips should not load each day's activity list. */
export function renderDayLink(props: NavigationLinkProps) {
  return renderLink({ ...props, preload: false })
}
