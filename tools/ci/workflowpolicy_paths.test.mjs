// The path-filter rule of tools/ci/workflowpolicy.mjs, ops-2667, seeded into a copy of the real workflows.
// Run: node --test tools/ci/workflowpolicy_paths.test.mjs
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fails, passes, workflow } from './workflowpolicy_fixture.mjs'

const step = '      - name: Require the race tag on concurrent Tadoku API packages\n        run: ./tools/ci/check_race_tags.sh\n'
const add = (extra) => ({ 'build-bazel.yaml': [[step, step + extra]] })
const drop = (entry) => ({ 'build-bazel.yaml': [[`      - "${entry}"\n`, '']] })

test('ops-2667: build-bazel.yaml starts for every script and tool its pull request steps name', () => {
  // A new step, whose script the filter does not list.
  fails('ops-2667', add('      - run: ./tools/ci/check_file_sizes.sh\n'))
  fails('ops-2667', add('      - run: python3 tools/ci/check_pr_body.py --local origin/main\n'))
  fails('ops-2667', add('      - run: bazel run //tools/perf:check\n'))
  // A script, a file a step reads, a directory and a Bazel package the workflow already uses.
  fails('ops-2667', drop('tools/ci/check_race_tags.sh'))
  fails('ops-2667', drop('tools/ci/dev_image_targets'))
  fails('ops-2667', drop('scripts/dev/seed/**'))
  fails('ops-2667', drop('tools/ci/*/**'))
  // Nothing to check is a broken rule, not a pass.
  fails('ops-2667', { 'build-bazel.yaml': workflow('  build:\n    runs-on: ubuntu-latest\n    steps:\n      - run: "true"\n').replace('pull_request:\n', 'pull_request:\n    paths: ["services/**"]\n') })
  fails('ops-2667', { 'build-bazel.yaml': [['jobs:\n', 'jobz:\n']] })

  // Pull requests never run a main-only step, so its script need not start the build.
  passes(add("      - if: github.ref == 'refs/heads/main' && inputs.publish\n        run: ./tools/ci/check_file_sizes.sh\n"))
  // ** covers dotfiles, as it does on GitHub.
  passes(add('      - run: cat tools/oapi-codegen/.bazelversion\n'))
  // Without a filter the build starts for every pull request.
  const source = readFileSync(new URL('../../.github/workflows/build-bazel.yaml', import.meta.url), 'utf8')
  passes({ 'build-bazel.yaml': [[/  pull_request:\n    paths:\n(?: {6}.*\n)+/.exec(source)[0], '  pull_request:\n']] })
})
