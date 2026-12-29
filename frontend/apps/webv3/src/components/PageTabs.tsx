import { useRouterState } from '@tanstack/react-router'
import { Pagination, Tabbar, type PaginationProps, type TabbarProps } from 'paper-ui'
import { pageNumber } from '../lib/leaderboard'
import { renderLink } from './router-link'

const useRequestedPath = () => useRouterState({ select: state => state.location.pathname })

const pathOf = (href: string) => href.split('?')[0]

export function PageTabs({ links, ...props }: TabbarProps) {
  const path = useRequestedPath()
  const pressed = links.find(link => pathOf(link.href) === path)
  return <Tabbar {...props} renderLink={renderLink} links={pressed ? links.map(link => ({ ...link, current: link === pressed })) : links} />
}

export function PageNumbers({ currentPage, ...props }: PaginationProps & { getHref: (page: number) => string }) {
  const path = useRequestedPath()
  const pressed = pageNumber(path.split('/').at(-1))
  const current = pressed <= props.totalPages && pathOf(props.getHref(pressed)) === path ? pressed : currentPage
  return <Pagination {...props} currentPage={current} renderLink={renderLink} />
}
