import { useContext, type ComponentType, type ReactNode } from 'react'
import { GuideCode } from '../FoundationGuide'
import { PreviewSettings } from './preview-settings'
import { cn, typography } from 'paper-ui'

export function FoundationCanvas({
  children,
  className,
}: {
  children: ReactNode
  className?: string
}) {
  const { theme, density } = useContext(PreviewSettings)
  return (
    <div
      data-theme={theme}
      data-density={density}
      className={typography({
        role: 'body',
        className: cn(
          'my-6 min-w-0 border border-rule bg-canvas p-4 text-ink',
          className,
        ),
      })}
    >
      {children}
    </div>
  )
}

export function FoundationExample({
  Example,
  code,
  label = 'Working example',
}: {
  Example: ComponentType<{ theme?: 'light' | 'dark' }>
  code: string
  label?: string
}) {
  const { theme } = useContext(PreviewSettings)
  return (
    <>
      <h3>{label}</h3>
      <FoundationCanvas>
        <Example theme={theme as 'light' | 'dark'} />
      </FoundationCanvas>
      <GuideCode code={code} label="Source for this example" />
    </>
  )
}
