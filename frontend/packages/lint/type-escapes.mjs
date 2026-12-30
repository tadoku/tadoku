// Run from frontend, alongside the API client's separate typed rules.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const allowlist = 'packages/lint/type-escapes.txt'
const remaining = readFileSync(allowlist, 'utf8').split('\n').filter(Boolean)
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
  const entries = rule === 'switch-exhaustiveness-check'
    ? message.replace(/^Switch is not exhaustive\. Cases not matched: /, '').split(' | ')
        .map(member => `${filename} case ${expression} ${member}`)
    : [`${filename} ${rule} ${expression}`]
  let added = false
  for (const entry of entries) {
    const index = remaining.indexOf(entry)
    if (index === -1) added = true
    else remaining.splice(index, 1)
  }
  if (added) {
    console.error(`${filename}:${line}:${column}: ${code}: ${message}`)
    process.exitCode = 1
  }
}

for (const entry of remaining) {
  console.error(`Remove the obsolete entry from ${allowlist}: ${entry}`)
  process.exitCode = 1
}
console.log(`Checked ${files} files for type assertions, non-null assertions and incomplete switches.`)
