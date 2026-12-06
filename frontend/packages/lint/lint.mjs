#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { parseSync } from 'oxc-parser'

const require = createRequire(import.meta.url)
const binary = resolve(dirname(require.resolve('oxlint/package.json')), 'bin/oxlint')
const args = process.argv.length > 2 ? process.argv.slice(2) : ['.']
const selection = spawnSync(process.execPath, [binary, '--debug=files', ...args], {encoding: 'utf8'})
if (selection.error) throw selection.error
if (selection.status !== 0) {
  process.stderr.write(selection.stderr + selection.stdout)
  process.exit(selection.status ?? 1)
}
// Words that say an exception was wanted without saying what it synchronizes or why.
const filler = new Set(['this', 'the', 'it', 'is', 'a', 'an', 'here', 'effect', 'timer', 'hook', 'call', 'needed', 'required', 'necessary', 'intentional', 'intended', 'expected', 'ok', 'fine', 'safe', 'reviewed', 'deliberate', 'on', 'purpose'])
const generic = reason => (reason.toLowerCase().match(/[a-z]+/g) ?? []).every(word => filler.has(word))
let invalid = false
for (const file of selection.stdout.split('\n').filter(Boolean)) {
  const source = readFileSync(file, 'utf8')
  for (const comment of parseSync(file, source).comments) {
    const directive = comment.value.match(/^\s*(?:eslint|oxlint)-(disable(?:-next-line|-line)?)\b([\s\S]*)/)
    if (!directive) continue
    const [names, ...description] = directive[2].split(/\s+--\s*/)
    const rules = names.trim().split(/[\s,]+/).filter(Boolean)
    let message
    if (!rules.length) message = 'Name the rules being suppressed; blanket disables are forbidden.'
    else if (description.join('--').trim().length < 10) message = 'Lint suppressions need -- followed by a concrete reason.'
    else if (rules.some(rule => rule.endsWith('no-swallowed-errors'))) {
      message = 'Swallowed errors cannot be suppressed; handle the error, report it or let it reach a caller that does.'
    } else if (rules.includes('paper/no-effect') && directive[1] !== 'disable-next-line') {
      message = 'Effect and timer exceptions must use disable-next-line for the reviewed call only.'
    } else if (rules.includes('paper/no-effect') && generic(description.join('--'))) {
      message = 'Name what this effect or timer synchronizes and why; a generic reason is not a review.'
    }
    if (message) {
      const line = source.slice(0, comment.start).split('\n').length
      console.error(`${file}:${line}: error lint-directives: ${message}`)
      invalid = true
    }
  }
}
if (invalid) process.exit(1)
const result = spawnSync(process.execPath, [binary, ...args], {stdio: 'inherit'})
if (result.error) throw result.error
process.exit(result.status ?? 1)
