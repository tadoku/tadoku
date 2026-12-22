import { useRouterState } from '@tanstack/react-router'
import { Button, Tabbar, cn, type TabbarItem } from 'paper-ui'
import { forwardRef, useId, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { renderExactLink } from './router-link'

/**
 * An admin section as a list beside the selected item. From `lg` the list column stays beside `children`; below it the
 * list is the page until an item is `open`, whose page then replaces it and links back.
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
 * The selected item in an `AdminListDetail`: an optional `header`, a tab bar under it when the item has more than one
 * view, the view, and an optional inspector that sits beside them from `xl` and below them under `xl`. A `flush` view, such as an editor, fills the
 * column edge to edge and at least its height, and brings its own tabs.
 */
export function AdminDetail({ label, header, tabs = [], flush = false, inspector, children }: {
  /** Names the tab bar, such as "User sections". */
  label: string
  /** The item's page header, which stays above the tab bar whichever view is open. */
  header?: ReactNode
  tabs?: TabbarItem[]
  flush?: boolean
  inspector?: Inspector
  children: ReactNode
}) {
  const currentPath = useRouterState({ select: state => state.location.pathname })

  return (
    <div className={cn('grid min-w-0', inspector && 'xl:grid-cols-admin-inspector')}>
      <div className={flush ? 'flex min-w-0 flex-col' : 'min-w-0 px-gutter pb-frame-bottom pt-frame-top'}>
        {header}
        {tabs.length > 1 ? <Tabbar links={tabs} label={label} currentPath={currentPath} renderLink={renderExactLink} className="mb-6" /> : null}
        {children}
      </div>
      {inspector ? (
        <aside
          aria-label={inspector.label}
          className={cn(
            'flex min-w-0 flex-col border-rule bg-paper max-xl:border-t',
            'xl:sticky xl:top-admin-header xl:h-admin-sidebar xl:overflow-y-auto xl:border-s',
          )}
        >
          <div className="grid min-w-0 flex-1 content-start px-gutter py-frame-top">{inspector.rows}</div>
          {inspector.foot ? <div className="border-t border-rule-subtle px-gutter py-2">{inspector.foot}</div> : null}
        </aside>
      ) : null}
    </div>
  )
}

/**
 * An `AdminDetail` inspector: everything that changes the record, while the view beside it only shows the record. Its `InspectorRow`s, and a `foot`, such as a delete action, held at its bottom edge.
 */
export interface Inspector {
  /** Names the inspector's landmark, such as "Publishing". */
  label: string
  rows: ReactNode
  foot?: ReactNode
}

/**
 * One fact in an `AdminDetail` inspector: its label, with the `actions` that change it on the same line, and its
 * value below. Rows after the first are ruled off from the one above.
 */
export function InspectorRow({ label, actions, children }: { label: string; actions?: ReactNode; children: ReactNode }) {
  const id = useId()

  return (
    <section aria-labelledby={id} className="grid min-w-0 gap-1 border-rule-subtle py-4 first:pt-0 not-first:border-t">
      <div className="flex min-h-6 items-center justify-between gap-3">
        <h2 id={id} className="m-0 text-xs font-bold uppercase tracking-label text-muted">{label}</h2>
        {actions ? <div className="flex shrink-0 items-center gap-3">{actions}</div> : null}
      </div>
      {children}
    </section>
  )
}

/** A quiet action in an `InspectorRow`'s label line, such as Unpublish or Edit. */
export const InspectorAction = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement>>(
  function InspectorAction({ children, ...props }, ref) {
    return <Button ref={ref} variant="link" {...props}>{children}</Button>
  },
)

/** Places a `destructive-ghost` action at an inspector's `foot` so its label lines up with the rows above. */
export const inspectorFootAction = '-ms-button-x'
