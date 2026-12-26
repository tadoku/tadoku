// The experiment cannot publish an image or choose the code the private runner executes.
import test from 'node:test'
import { fails } from './workflowpolicy_fixture.mjs'

const file = 'build-frontend-webv3.yaml'
for (const job of ['prepare-shadow', 'shadow']) {
  test(`ops-145: ${job} requires a dry dispatch on main and the original checkout`, () => {
    const start = `  ${job}:\n`
    const condition = start + "    if: github.ref == 'refs/heads/main' && github.event_name == 'workflow_dispatch' && inputs.shadow && inputs.dry_run && !inputs.rebuild\n"
    for (const term of ["github.ref == 'refs/heads/main' && ", "github.event_name == 'workflow_dispatch' && ", 'inputs.shadow && ', 'inputs.dry_run && ', ' && !inputs.rebuild']) {
      fails('ops-145', { [file]: [[condition, condition.replace(term, '')]] })
    }
    fails('ops-145', { [file]: [[start + '    if:', start + '    if: always() ||']] })
    fails('ops-145', { [file]: [[start + '    if:', start + '    if: always() &&']] })
    fails('ops-145', { [file]: [[condition, condition + '    continue-on-error: true\n']] })
    const checkout = `      - name: Checkout for ${job}\n        uses: actions/checkout@`
    fails('ops-145', { [file]: [[checkout, `      - uses: actions/checkout@v7\n        with:\n          ref: main\n${checkout}`]] })
  })
}
