// check-lint.mjs acceptance cases for typescript/no-non-null-assertion: [directory, name, source, rule, filename].
export const assertionCases = [
  ['apps/webv3/src', 'non-null', 'export const size = (value?: string) => value!.length', 'no-non-null-assertion'],
  ['apps/webv3/server', 'non-null-server', 'export const size = (value?: string) => value!.length', 'no-non-null-assertion', 'lint-acceptance.ts'],
  ['apps/authv2/src', 'non-null-authv2', 'export const size = (value?: string) => value!.length', 'no-non-null-assertion'],
  ['packages/paper-ui/src', 'non-null-paper', 'export const size = (value?: string) => value!.length', 'no-non-null-assertion'],
  ['packages/paper-ui/src', 'non-null-test', 'export const size = (value?: string) => value!.length', null, 'lint-acceptance.test.ts'],
]
