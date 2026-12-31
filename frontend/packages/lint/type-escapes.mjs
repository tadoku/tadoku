// Run from frontend, alongside the API client's separate typed rules.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { parseSync, Visitor } from 'oxc-parser'

const assertions = 'packages/lint/type-escapes.txt'
const switches = 'packages/lint/incomplete-switches.txt'
const remaining = new Map([assertions, switches].map(path => [path, readFileSync(path, 'utf8').split('\n').filter(Boolean)]))

// Count complete switches too, so fixing one never renumbers another.
function switchOwner(filename, file, offset, expression) {
  const source = file.toString()
  // Oxlint reports byte offsets and the parser uses UTF-16 offsets.
  const position = file.subarray(0, offset).toString().length
  const functions = []
  const matches = new Map()
  new Visitor({
    FunctionDeclaration(node) { functions.push(node.id?.name) },
    'FunctionDeclaration:exit'() { functions.pop() },
    SwitchStatement({ discriminant: { start, end } }) {
      if (source.slice(start, end).replace(/\s+/g, ' ') !== expression) return
      const name = functions.at(-1) ?? '<module>'
      if (!matches.has(name)) matches.set(name, [])
      matches.get(name).push(start)
    },
  }).visit(parseSync(filename, source).program)
  for (const [name, starts] of matches) {
    const index = starts.indexOf(position)
    if (index !== -1) return starts.length === 1 ? name : `${name}#${index + 1}`
  }
  throw new Error(`Cannot locate switch in ${filename} at byte ${offset}`)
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
    const owner = switchOwner(filename, file, offset, expression)
    entries = message.replace(/^Switch is not exhaustive\. Cases not matched: /, '').split(' | ')
      .map(member => `${filename} ${owner} ${expression} ${member}`)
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
