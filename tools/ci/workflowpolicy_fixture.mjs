// Runs tools/ci/workflowpolicy.mjs on a copy of .github/workflows with seeded changes, for the two
// workflowpolicy*.test.mjs files.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

// edits: { file: [[from, to], ...] } replaces the first occurrence of each `from`, which must exist; a string value
// writes a new file.
export function policy(edits = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'workflowpolicy-'))
  try {
    cpSync(join(root, '.github/workflows'), dir, { recursive: true })
    for (const [file, change] of Object.entries(edits)) {
      if (typeof change === 'string') {
        writeFileSync(join(dir, file), change)
        continue
      }
      let text = readFileSync(join(dir, file), 'utf8')
      for (const [from, to] of change) {
        assert.ok(text.includes(from), `${file} has no ${JSON.stringify(from)}`)
        text = text.replace(from, to)
      }
      writeFileSync(join(dir, file), text)
    }
    const result = spawnSync('node', [join(root, 'tools/ci/workflowpolicy.mjs'), dir], { encoding: 'utf8' })
    return { status: result.status, output: result.stdout + result.stderr }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export function fails(rule, edits) {
  const { status, output } = policy(edits)
  assert.equal(status, 1, output)
  assert.match(output, new RegExp(`\\b${rule}\\b`), output)
}

export function passes(edits) {
  const { status, output } = policy(edits)
  assert.equal(status, 0, output)
}

export const workflow = (job) => `name: x\non:\n  pull_request:\npermissions:\n  contents: read\njobs:\n${job}`
