import { useRouterState } from '@tanstack/react-router'
import { Tabbar, type TabbarProps } from 'paper-ui'
import { renderLink } from './router-link'

/** A page's tabs. The page stays on screen while another tab loads, so the pressed tab is marked at once, and alone. */
export function PageTabs({ links, ...props }: TabbarProps) {
  const path = useRouterState({ select: state => state.location.pathname })
  const pressed = links.find(link => link.href.split('?')[0] === path)
  return <Tabbar {...props} renderLink={renderLink} links={pressed ? links.map(link => ({ ...link, current: link === pressed })) : links} />
}
