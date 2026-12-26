// Keep every file on one tenant. Weights are median deciseconds per file
// from nine successful gate runs, including both browser projects.
import { readFileSync } from 'node:fs'

const weights = JSON.parse(readFileSync(new URL('./durations.json', import.meta.url)))
const cases = JSON.parse(readFileSync(0, 'utf8'))
const slot = Number(process.argv[2])
const loads = Array(6).fill(0)
if (!Number.isInteger(slot) || slot < 1 || slot > loads.length) throw new Error('Expected a slot from 1 to 6')
const files = [...new Set(cases.map(([file]) => file))].sort()
const weight = file => weights[file] ?? 60
const assigned = new Set()
for (const file of files.sort((a, b) => weight(b) - weight(a))) {
  const lightest = loads.indexOf(Math.min(...loads))
  if (lightest === slot - 1) assigned.add(file)
  loads[lightest] += weight(file)
}
if (!assigned.size) throw new Error('Empty gate slot ' + slot)
console.log(JSON.stringify(cases.filter(([file]) => assigned.has(file)), null, 2))
