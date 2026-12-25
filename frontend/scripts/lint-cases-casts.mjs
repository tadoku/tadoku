// check-lint.mjs acceptance cases for typescript/consistent-type-assertions: [directory, name, source, rule, filename].
export const castCases = [
  ['apps/webv3/src', 'cast-webv3', 'export const size = (value: unknown) => (value as string).length', 'consistent-type-assertions'],
  ['apps/webv3/server', 'cast-webv3-server', 'export const size = (value: unknown) => (value as string).length', 'consistent-type-assertions', 'lint-acceptance.ts'],
  ['packages/paper-ui/src', 'cast', 'export const size = (value: unknown) => (value as string).length', 'consistent-type-assertions'],
  ['packages/paper-ui/src', 'cast-angle', 'export const size = (value: unknown) => (<string>value).length', 'consistent-type-assertions', 'lint-acceptance.ts'],
  ['packages/paper-ui/src', 'cast-const', 'export const sizes = ["small", "large"] as const', null],
  ['packages/paper-ui/src', 'cast-test', 'export const size = (value: unknown) => (value as string).length', null, 'lint-acceptance.test.ts'],
]
