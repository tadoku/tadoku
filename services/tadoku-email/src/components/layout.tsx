import type { ReactNode } from 'react'
import * as Email from 'react-email'
import { border, color, font, fontWeight, space, text, width } from '../brand.ts'
import { Divider, Link, Text } from './content.tsx'

export function EmailLayout({ preview, children }: { preview: string; children: ReactNode }) {
  return (
    <Email.Html lang="en">
      <Email.Head />
      <Email.Preview>{preview}</Email.Preview>
      <Email.Body style={{ backgroundColor: color.canvas, margin: 0, padding: `${space[8]} ${space[2]}` }}>
        <Email.Container
          style={{
            maxWidth: width.container,
            backgroundColor: color.raised,
            border: `${border.hairline} solid ${color.surfaceEdge}`,
            padding: space[8],
            fontFamily: font.body,
            color: color.ink,
          }}
        >
          <Email.Text
            data-skip-in-text
            style={{ fontFamily: font.display, fontWeight: fontWeight.bold, ...text.component, margin: `0 0 ${space[6]}` }}
          >
            Tadoku
          </Email.Text>
          {children}
          <Footer />
        </Email.Container>
      </Email.Body>
    </Email.Html>
  )
}

export function Footer() {
  return (
    <>
      <Divider />
      <Text muted>
        You received this email because of activity on your Tadoku account at{' '}
        <Link href="https://tadoku.app">https://tadoku.app</Link>.
      </Text>
    </>
  )
}
