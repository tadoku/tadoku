import { useRouterState } from '@tanstack/react-router'
import { SectionHeading, Tabbar, cn, type TabbarItem } from 'paper-ui'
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
 * inspector of actions that sits beside the view from `xl` and below it under `xl`. A `flush` view, such as an
 * editor, fills the column edge to edge and at least its height, and brings its own tabs.
 */
export function AdminDetail({ label, tabs = [], flush = false, inspector, children }: {
  /** Names the tab bar, such as "User sections". */
  label: string
  tabs?: TabbarItem[]
  flush?: boolean
  inspector?: ReactNode
  children: ReactNode
}) {
  const currentPath = useRouterState({ select: state => state.location.pathname })

  return (
    <div className={cn('grid min-w-0', inspector && 'xl:grid-cols-admin-inspector')}>
      <div className={flush ? 'flex min-w-0 flex-col' : 'min-w-0 px-gutter pb-frame-bottom pt-frame-top'}>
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

/** A section of an `AdminDetail` inspector, named by its heading. */
export function InspectorSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="grid min-w-0 content-start gap-4">
      <SectionHeading level={2} id={id} title={title} className="mb-0" />
      {children}
    </section>
  )
}
