import { useRouterState } from '@tanstack/react-router'
import { Pagination, Tabbar, type PaginationProps, type TabbarProps } from 'paper-ui'
import { pageNumber } from '../lib/leaderboard'
import { renderLink } from './router-link'

/**
 * The path in the address, which changes as soon as a link is pressed. The page stays on screen while another tab or
 * page number of it loads, so its controls follow this path: the pressed one is marked at once, and alone.
 */
const useRequestedPath = () => useRouterState({ select: state => state.location.pathname })

const pathOf = (href: string) => href.split('?')[0]

/** A page's tabs. */
export function PageTabs({ links, ...props }: TabbarProps) {
  const path = useRequestedPath()
  const pressed = links.find(link => pathOf(link.href) === path)
  return <Tabbar {...props} renderLink={renderLink} links={pressed ? links.map(link => ({ ...link, current: link === pressed })) : links} />
}

/** A list's page numbers, for pages whose path ends in the number. */
export function PageNumbers({ currentPage, ...props }: PaginationProps & { getHref: (page: number) => string }) {
  const path = useRequestedPath()
  const pressed = pageNumber(path.split('/').at(-1))
  const current = pressed <= props.totalPages && pathOf(props.getHref(pressed)) === path ? pressed : currentPage
  return <Pagination {...props} currentPage={current} renderLink={renderLink} />
}
