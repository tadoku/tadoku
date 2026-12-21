import { PageHeader, Surface } from 'paper-ui'
import type { ReactNode } from 'react'

/** A single focused task, such as logging in, on a narrow card, or a wide one for a decision with lists to read. */
export function CardPage({ title, lead, footer, wide, children }: {
  readonly title: string
  readonly lead?: ReactNode
  readonly footer?: ReactNode
  readonly wide?: boolean
  readonly children?: ReactNode
}) {
  return (
    <div className={wide ? 'mx-auto w-full max-w-panel-narrow' : 'mx-auto w-card'}>
      <Surface className="p-card-pad max-sm:px-5 max-sm:py-6">
        <PageHeader title={title} lead={lead} className={children ? 'mb-7' : 'mb-0'} />
        {children}
      </Surface>
      {footer ? <p className="mb-0 mt-6 text-center text-ui text-muted">{footer}</p> : null}
    </div>
  )
}
