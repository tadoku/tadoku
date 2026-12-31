// Run from frontend, alongside the API client's separate typed rules.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { parseSync, Visitor } from 'oxc-parser'

const assertions = 'packages/lint/type-escapes.txt'
const switches = 'packages/lint/incomplete-switches.txt'
const remaining = new Map([assertions, switches].map(path => [path, readFileSync(path, 'utf8').split('\n').filter(Boolean)]))

// An ID belongs to the switch itself. Include complete switches when checking for copies.
function switchId(filename, file, offset) {
  const source = file.toString()
  // Oxlint reports byte offsets and the parser uses UTF-16 offsets.
  const position = file.subarray(0, offset).toString().length
  const seen = new Set()
  let id
  new Visitor({
    SwitchStatement({ discriminant, end }) {
      const marker = source.slice(discriminant.end, end).match(/^\s*\)\s*\{\s*\/\/ incomplete-switches: (\S+)/)
      if (!marker) return
      const name = marker[1]
      if (seen.has(name)) throw new Error(`Duplicate switch ID in ${filename}: ${name}`)
      seen.add(name)
      if (discriminant.start === position) id = name
    },
  }).visit(parseSync(filename, source).program)
  return id
}

const run = spawnSync('oxlint', [
  '--type-aware', '-c', '.oxlintrc.escapes.json', '--format', 'json',
  'apps/authv2/src', 'apps/authv2/server', 'apps/webv3/src', 'apps/webv3/server', 'packages/paper-ui/src',
], { encoding: 'utf8' })
if (run.error) throw run.error
if (run.stderr) process.stderr.write(run.stderr)
const { diagnostics, number_of_files: files } = JSON.parse(run.stdout)
if (!files || run.status !== (diagnostics.length ? 1 : 0)) throw new Error('Oxlint did not finish checking frontend types')

for (const { filename, labels, code, message } of diagnostics) {
  const { offset, length, line, column } = labels[0].span
  const file = readFileSync(filename)
  const expression = file.subarray(offset, offset + length).toString().replace(/\s+/g, ' ')
  // TanStack Form infers the field types from this placeholder when defining a field group.
  if (/^\{\} as \w+$/.test(expression) && /\bwithPaperForm\(\s*\{\s*defaultValues:\s*$/.test(file.subarray(0, offset).toString())) continue

  // Count each missing case separately so fixing one only removes an entry.
  const rule = code.slice('typescript('.length, -1)
  const isSwitch = rule === 'switch-exhaustiveness-check'
  const baseline = remaining.get(isSwitch ? switches : assertions)
  let entries
  if (isSwitch) {
    const id = switchId(filename, file, offset)
    entries = message.replace(/^Switch is not exhaustive\. Cases not matched: /, '').split(' | ')
      .map(member => `${filename} ${id} ${expression} ${member}`)
  } else {
    entries = [`${filename} ${rule} ${expression}`]
  }
  let added = false
  for (const entry of entries) {
    const index = baseline.indexOf(entry)
    if (index === -1) added = true
    else baseline.splice(index, 1)
  }
  if (added) {
    console.error(`${filename}:${line}:${column}: ${code}: ${message}`)
    process.exitCode = 1
  }
}

for (const [allowlist, entries] of remaining) {
  for (const entry of entries) {
    console.error(`Remove the obsolete entry from ${allowlist}: ${entry}`)
    process.exitCode = 1
  }
}
console.log(`Checked ${files} files for type assertions, non-null assertions and incomplete switches.`)
