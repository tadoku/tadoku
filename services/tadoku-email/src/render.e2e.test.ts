import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pretty } from 'react-email'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { registry, type TemplateName } from './registry.ts'

// Starts the built //services/tadoku-email binary and renders every template in the spec through POST /render.
// Set TADOKU_EMAIL_SNAPSHOT_ROOT to rewrite the snapshots; services/tadoku-email/README.md has the command.

type Schema = {
  $ref?: string
  type?: string
  properties?: Record<string, Schema>
  required?: string[]
  minLength?: number
  enum?: string[]
}

const spec = parse(readFileSync('spec/openapi.yaml', 'utf8'))
const schemas: Record<string, Schema> = spec.components.schemas
const templateNames: string[] = schemas.TemplateName.enum ?? []
const snapshotRoot = process.env.TADOKU_EMAIL_SNAPSHOT_ROOT

// Each template's subject, and the values its PreviewProps must put in both its HTML and its text.
const expected: Record<TemplateName, { subject: string; values: string[] }> = {
  'account.recovery': {
    subject: 'Recover your Tadoku account',
    values: [
      'https://account.tadoku.app/api/internal/identity/recovery/preview-token?return_to=https%3A%2F%2Ftadoku.app%2Fsettings%3Ftab%3Dsecurity%26from%3Demail',
    ],
  },
  'account.email_changed': {
    subject: 'Your Tadoku email address changed',
    values: ['reader@example.com', 'December 5, 2026 at 06:30 UTC'],
  },
  'account.deleted': {
    subject: 'Your Tadoku account was deleted',
    values: ['December 5, 2026 at 06:30 UTC'],
  },
}

let server: ChildProcess
let base = ''

beforeAll(async () => {
  const binary = join(process.env.JS_BINARY__RUNFILES ?? '', '_main/services/tadoku-email/tadoku-email_/tadoku-email')
  server = spawn(binary, { env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] })
  const port = await new Promise<string>((resolve, reject) => {
    let output = ''
    server.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
      output += chunk
      const match = output.match(/listening on :(\d+)/)
      if (match) resolve(match[1])
    })
    server.on('error', reject)
    server.on('exit', (code) => reject(new Error(`tadoku-email exited with ${code}: ${output}`)))
  })
  base = `http://127.0.0.1:${port}`
})

afterAll(() => {
  server?.kill()
})

async function render(template: string, data: Record<string, string>) {
  const response = await fetch(`${base}/render`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ template, data }),
  })
  expect(response.headers.get('content-type')).toBe('application/json')
  return { status: response.status, body: await response.json() }
}

// Checks the subset of OpenAPI the spec's response schemas use.
function violations(value: unknown, schema: Schema, at = 'body'): string[] {
  if (schema.$ref) return violations(value, schemas[schema.$ref.replace('#/components/schemas/', '')], at)
  if (schema.type === 'string') {
    if (typeof value !== 'string') return [`${at} is not a string`]
    if (value.length < (schema.minLength ?? 0)) return [`${at} is shorter than ${schema.minLength}`]
    if (schema.enum && !schema.enum.includes(value)) return [`${at} is not one of ${schema.enum}`]
    return []
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return [`${at} is not an object`]
  const object = value as Record<string, unknown>
  const missing = (schema.required ?? []).filter((key) => !Object.hasOwn(object, key)).map((key) => `${at}.${key} is missing`)
  const present = Object.entries(schema.properties ?? {}).filter(([key]) => Object.hasOwn(object, key))
  return [...missing, ...present.flatMap(([key, property]) => violations(object[key], property, `${at}.${key}`))]
}

function matchSnapshot(file: string, actual: string) {
  if (snapshotRoot) {
    writeFileSync(join(snapshotRoot, file), actual)
    return
  }
  expect(existsSync(`snapshots/${file}`), `snapshots/${file} is missing`).toBe(true)
  expect(actual).toBe(readFileSync(`snapshots/${file}`, 'utf8'))
}

describe.each(templateNames)('%s', (name) => {
  it('has a registry entry', () => {
    expect(Object.hasOwn(registry, name)).toBe(true)
  })

  it('renders its PreviewProps as the spec describes and matches the snapshots', async () => {
    const template = name as TemplateName

    const { status, body } = await render(template, registry[template].previewData)

    expect(status).toBe(200)
    expect(violations(body, schemas.RenderResponse)).toEqual([])
    expect(body.subject).toBe(expected[template].subject)
    for (const value of expected[template].values) {
      expect(body.html).toContain(value)
      expect(body.text).toContain(value)
    }
    matchSnapshot(`${name}.html`, await pretty(body.html))
    matchSnapshot(`${name}.txt`, body.text)
  })

  it.each([
    ['a missing key', {}],
    ['an unexpected key', { ...registry[name as TemplateName].previewData, unexpected: 'value' }],
  ])('rejects data with %s', async (_, data) => {
    const { status, body } = await render(name, data)

    expect(status).toBe(400)
    expect(violations(body, schemas.Error)).toEqual([])
  })
})

it('has snapshots only for templates in the spec', () => {
  const files = templateNames.flatMap((name) => [`${name}.html`, `${name}.txt`])

  expect(readdirSync(snapshotRoot ?? 'snapshots').sort()).toEqual(files.sort())
})

// tadoku-api validates the data; the renderer must accept everything it accepts.
it.each([
  ['account.email_changed', { new_email: 'first!last@example.com', changed_at: '2026-12-05t06:30:00z' }],
  ['account.email_changed', { new_email: '"first last"@example.com', changed_at: '2026-12-05T15:30:00.5+09:00' }],
  ['account.email_changed', { new_email: 'first\u200blast@example.com', changed_at: '2026-12-05T06:30:00Z' }],
  ['account.deleted', { deleted_at: '2026-12-05t06:30:00z' }],
])('renders %s with %j', async (template, data) => {
  const { status, body } = await render(template, data)

  expect(status).toBe(200)
  expect(body.text).toContain('December 5, 2026 at 06:30 UTC')
  if ('new_email' in data) expect(body.text).toContain(data.new_email)
})

// The field name is written out as tadoku-api sends it. The tests above use PreviewProps, so they still pass when the
// template renames it.
it('renders account.recovery with the data tadoku-api sends', async () => {
  const recovery_url = 'https://tadoku.app/api/internal/identity/recovery/token?return_to=https%3A%2F%2Ftadoku.app%2F'

  const { status, body } = await render('account.recovery', { recovery_url })

  expect(status).toBe(200)
  expect(body.html).toContain(`href="${recovery_url}"`)
  expect(body.text).toContain(recovery_url)
})

it('rejects an unknown template as the spec describes', async () => {
  const { status, body } = await render('account.unknown', {})

  expect(status).toBe(400)
  expect(violations(body, schemas.Error)).toEqual([])
})
