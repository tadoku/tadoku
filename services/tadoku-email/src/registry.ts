import { createElement, type ReactElement } from 'react'
import { render, toPlainText } from 'react-email'
import type { z } from 'zod'
import type { components } from './gen/openapi.ts'
import * as accountDeleted from './templates/account-deleted.tsx'
import * as accountEmailChanged from './templates/account-email-changed.tsx'
import * as accountRecovery from './templates/account-recovery.tsx'

export type TemplateName = components['schemas']['TemplateName']
export type RenderResponse = components['schemas']['RenderResponse']
export type RenderResult = { ok: true; email: RenderResponse } | { ok: false; error: string }

// The exports every file in src/templates/ has.
type TemplateModule<Props extends Record<string, string>> = {
  schema: z.ZodType<Props, Record<string, string>>
  subject: (props: Props) => string
  default: (props: Props) => ReactElement
  PreviewProps: Props
}

// html-to-text's default whitespace without U+200B, so a zero-width space in a value, such as an address, survives.
const textOptions = { whitespaceCharacters: ' \t\r\n\f' }

type Entry = {
  render: (data: Record<string, string>) => Promise<RenderResult>
  previewData: Record<string, string>
}

function entry<Props extends Record<string, string>>(template: TemplateModule<Props>): Entry {
  return {
    async render(data) {
      const parsed = template.schema.safeParse(data)
      if (!parsed.success) {
        const issues = parsed.error.issues.map((issue) => [...issue.path.map(String), issue.message].join(': '))
        return { ok: false, error: issues.join('; ') }
      }

      const html = await render(createElement(template.default, parsed.data))
      const text = toPlainText(html, textOptions)
      return { ok: true, email: { subject: template.subject(parsed.data), html, text } }
    },
    previewData: template.PreviewProps,
  }
}

export const registry: Record<TemplateName, Entry> = {
  'account.recovery': entry(accountRecovery),
  'account.email_changed': entry(accountEmailChanged),
  'account.deleted': entry(accountDeleted),
}

export function isTemplateName(name: string): name is TemplateName {
  return Object.hasOwn(registry, name)
}
