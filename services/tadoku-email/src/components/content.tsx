import type { ReactNode } from 'react'
import * as Email from 'react-email'
import { border, color, font, fontWeight, radius, space, text } from '../brand.ts'

export function Heading({ children }: { children: ReactNode }) {
  return (
    <Email.Heading
      as="h1"
      style={{ fontFamily: font.display, fontWeight: fontWeight.bold, ...text.section, margin: `0 0 ${space[4]}` }}
    >
      {children}
    </Email.Heading>
  )
}

export function Text({
  muted = false,
  skipInText = false,
  children,
}: {
  muted?: boolean
  skipInText?: boolean
  children: ReactNode
}) {
  return (
    <Email.Text
      data-skip-in-text={skipInText || undefined}
      style={{
        ...(muted ? { ...text.metadata, color: color.muted } : text.body),
        margin: `0 0 ${space[4]}`,
      }}
    >
      {children}
    </Email.Text>
  )
}

export function Button({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Email.Section style={{ margin: `${space[2]} 0 ${space[6]}` }}>
      <Email.Button
        href={href}
        style={{
          backgroundColor: color.action,
          color: color.onAction,
          borderRadius: radius,
          fontWeight: fontWeight.semibold,
          ...text.body,
          padding: `${space.buttonTop} ${space.buttonX} ${space.buttonBottom}`,
          textDecoration: 'none',
        }}
      >
        {children}
      </Email.Button>
    </Email.Section>
  )
}

export function Link({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Email.Link href={href} style={{ color: color.link, textDecoration: 'underline', overflowWrap: 'anywhere' }}>
      {children}
    </Email.Link>
  )
}

export function Divider() {
  return (
    <Email.Hr
      data-skip-in-text
      style={{ border: 'none', borderTop: `${border.hairline} solid ${color.rule}`, margin: `${space[6]} 0` }}
    />
  )
}
