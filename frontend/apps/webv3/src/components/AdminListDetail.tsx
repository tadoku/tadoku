import { useRouterState } from '@tanstack/react-router'
import { Tabbar, cn, type TabbarItem } from 'paper-ui'
import type { ReactNode } from 'react'
import { renderLink } from './router-link'

/**
 * An admin section as a list beside the selected item. Name the section in `listDetailSections` in `AdminShell`, which
 * keeps the admin sections on their rail there. From `lg` the list column stays beside `children`; below it the list is
 * the page until an item is `open`, whose page then replaces it and links back.
 */
export function AdminListDetail({ list, open, children }: { list: ReactNode; open: boolean; children: ReactNode }) {
  return (
    <div className="grid lg:grid-cols-admin-list-detail">
      <div
        className={cn(
          'min-w-0 bg-paper lg:sticky lg:top-admin-header lg:h-admin-sidebar lg:overflow-y-auto lg:border-e lg:border-rule',
          open && 'max-lg:hidden',
        )}
      >
        {list}
      </div>
      <div className={cn('min-w-0', !open && 'max-lg:hidden')}>{children}</div>
    </div>
  )
}

/**
 * The selected item in an `AdminListDetail`: a tab bar when it has more than one view, the view, and an optional
 * inspector of actions that sits beside the view from `xl` and below it under `xl`.
 */
export function AdminDetail({ label, tabs = [], inspector, children }: {
  /** Names the tab bar, such as "User sections". */
  label: string
  tabs?: TabbarItem[]
  inspector?: ReactNode
  children: ReactNode
}) {
  const currentPath = useRouterState({ select: state => state.location.pathname })

  return (
    <div className={cn('grid min-w-0', inspector && 'xl:grid-cols-admin-inspector')}>
      <div className="min-w-0 px-gutter pb-frame-bottom pt-frame-top">
        {tabs.length > 1 ? <Tabbar links={tabs} label={label} currentPath={currentPath} renderLink={renderLink} className="mb-6" /> : null}
        {children}
      </div>
      {inspector ? (
        <div
          className={cn(
            'grid min-w-0 content-start gap-8 border-rule bg-paper px-gutter py-frame-top max-xl:border-t',
            'xl:sticky xl:top-admin-header xl:h-admin-sidebar xl:overflow-y-auto xl:border-s',
          )}
        >
          {inspector}
        </div>
      ) : null}
    </div>
  )
}
