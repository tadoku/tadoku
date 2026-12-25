// check-lint.mjs acceptance cases for typescript/switch-exhaustiveness-check: [directory, name, source, rule, filename].
export const switchCases = [
  ['apps/webv3/src', 'switch-missing', 'export function read(kind: "a" | "b") { switch (kind) { case "a": return 1 } return 0 }', 'switch-exhaustiveness-check'],
  ['apps/authv2/src', 'switch-default', 'export function read(kind: "a" | "b") { switch (kind) { case "a": return 1; default: return 0 } }', 'switch-exhaustiveness-check'],
  ['packages/paper-ui/src', 'switch-paper', 'export function read(kind: "a" | "b") { switch (kind) { case "a": return 1; default: return 0 } }', 'switch-exhaustiveness-check'],
  ['apps/webv3/src', 'switch-handled', 'export function read(kind: "a" | "b") { switch (kind) { case "a": return 1; case "b": default: return 0 } }', null],
]
