// Rules for the pull-request deploy workflows (pr-branch*.yaml) and the repository-wide secret and expression rules.
// Run: node --test tools/ci/workflowpolicy.test.mjs tools/ci/workflowpolicy_prbranch.test.mjs
import test from 'node:test'
import { fails, passes, workflow } from './workflowpolicy_fixture.mjs'

test('ops-86: authorize has no action and only its two permissions', () => {
  fails('ops-86', { 'pr-branch.yaml': [['      pull-requests: write\n      issues: write\n    outputs:', '      pull-requests: write\n      issues: write\n      contents: read\n    outputs:']] })
  fails('ops-86', { 'pr-branch.yaml': [['    steps:\n      - name: Decide', '    steps:\n      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1\n      - name: Decide']] })
})

test('ops-87: no expression inside a run script', () => {
  fails('ops-87', { 'pr-branch.yaml': [["          marker='<!-- tadoku-pr-branch -->'", '          echo "${{ github.event.pull_request.title }}"']] })
  fails('ops-87', { 'verify-repo-hygiene.yaml': [['          ./tools/ci/check_file_sizes.sh', '          echo "${{ github.head_ref }}"']] })
  fails('ops-87', {
    'verify-repo-hygiene.yaml': [['      - name: Run fast static repository checks\n        run: |', '      - uses: actions/github-script@60a0d83039c74a4aee543508d2ffcb1c3799cdea\n        with:\n          script: console.log("${{ github.head_ref }}")\n      - name: Run fast static repository checks\n        run: |']],
  })
})

test('ops-88: nothing reachable from pull_request_target saves a cache or uploads an artifact', () => {
  fails('ops-88', { 'pr-branch-called-deploy.yaml': [['          cache-save: false\n', '          cache-save: true\n']] })
  fails('ops-88', { 'pr-branch-called-teardown.yaml': [['          cache-save: false\n', '']] })
  fails('ops-88', { 'pr-branch-called-deploy.yaml': [['          cache: false\n', '          cache: true\n']] })
  fails('ops-88', { 'pr-branch-called-deploy.yaml': [['jobs:\n', 'jobs:\n  remote:\n    uses: example/repo/.github/workflows/x.yaml@0400d5f644dc74513175e3cd8d07132dd4860809\n']] })
  fails('ops-88', { 'pr-branch-called-deploy.yaml': [['      - name: Install dev-cli\n', '      - uses: astral-sh/setup-uv@e92bafb6253dcd438e0484186d7669ea7a8ca1cc\n      - name: Install dev-cli\n']] })
  // Two hops: pr-branch.yaml calls the deploy workflow, which calls another local workflow.
  fails('ops-88', {
    'pr-branch-called-deploy.yaml': [['jobs:\n', 'jobs:\n  nested:\n    uses: ./.github/workflows/nested.yaml\n']],
    'nested.yaml': 'name: nested\non:\n  workflow_call:\npermissions: {}\njobs:\n  x:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/cache@0400d5f644dc74513175e3cd8d07132dd4860809\n        with: {key: x, path: x}\n',
  })
  fails('ops-88', {
    'pr-branch-called-deploy.yaml': [['      - name: Install dev-cli\n', '      - uses: actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02\n        with: {name: x, path: x}\n      - name: Install dev-cli\n']],
  })
  fails('ops-88', {
    'pr-branch-called-deploy.yaml': [['      - name: Install dev-cli\n', '      - uses: actions/cache@0400d5f644dc74513175e3cd8d07132dd4860809\n        with: {key: x, path: x}\n      - name: Install dev-cli\n']],
  })
})

test('ops-89: secrets reach steps only', () => {
  fails('ops-89', { 'pr-branch-reconcile.yaml': [['    env:\n      DEV_CONFIG:', '    env:\n      KUBE_TOKEN: ${{ secrets.KUBE_TOKEN }}\n      DEV_CONFIG:']] })
  fails('ops-89', { 'verify-repo-hygiene.yaml': [['permissions:\n', 'env:\n  TOKEN: ${{ secrets.X }}\npermissions:\n']] })
  fails('ops-89', { 'pr-branch-reconcile.yaml': [['    env:\n      DEV_CONFIG:', '    env:\n      GH_TOKEN: ${{ github.token }}\n      DEV_CONFIG:']] })
  fails('ops-89', { 'pr-branch-reconcile.yaml': [['    env:\n      DEV_CONFIG:', '    container:\n      image: alpine\n      env:\n        GH_TOKEN: ${{ github.token }}\n    env:\n      DEV_CONFIG:']] })
  fails('ops-89', { 'pr-branch-reconcile.yaml': [['    env:\n      DEV_CONFIG:', "    env:\n      KUBE: ${{ secrets['KUBE_TOKEN'] }}\n      DEV_CONFIG:"]] })
  fails('ops-89', { 'verify-repo-hygiene.yaml': [['          TLA_UNAFFECTED:', '          ALL: ${{ toJSON(secrets) }}\n          TLA_UNAFFECTED:']] })
  fails('ops-89', { 'verify-repo-hygiene.yaml': [['          TLA_UNAFFECTED:', '          ALL: ${{ toJson(secrets) }}\n          TLA_UNAFFECTED:']] })
  fails('ops-89', { 'pr-branch-reconcile.yaml': [['    env:\n      DEV_CONFIG:', '    env:\n      CONTEXT: ${{ toJSON(github) }}\n      DEV_CONFIG:']] })
  fails('ops-89', { 'pr-branch-reconcile.yaml': [['    env:\n      DEV_CONFIG:', "    env:\n      TOKEN: ${{ github['token'] }}\n      DEV_CONFIG:"]] })
  passes({ 'pr-branch-reconcile.yaml': [['    env:\n      DEV_CONFIG:', '    env:\n      KEY_FILE: /run/secrets/key\n      DEV_CONFIG:']] })
  fails('ops-89', { 'x.yaml': workflow('  x:\n    uses: ./.github/workflows/race-bazel.yaml\n    secrets: inherit\n') })
})

test('ops-92: production-branch jobs run in prod-branch on tadoku-prod-branch, only from main', () => {
  fails('ops-92', { 'pr-branch-called-deploy.yaml': [['    environment: prod-branch\n', '']] })
  fails('ops-92', { 'pr-branch-called-teardown.yaml': [['    runs-on: tadoku-prod-branch\n', '    runs-on: ubuntu-latest\n']] })
  fails('ops-92', { 'x.yaml': workflow('  x:\n    runs-on: [self-hosted, tadoku-prod-branch]\n    steps:\n      - run: "true"\n') })
  fails('ops-92', { 'pr-branch-called-deploy.yaml': [['on:\n  workflow_call:\n', 'on:\n  workflow_dispatch:\n  workflow_call:\n']] })
  fails('ops-92', { 'pr-branch.yaml': [['    branches: [main]\n', '']] })
  fails('ops-92', { 'pr-branch.yaml': [['on:\n  pull_request_target:\n', 'on:\n  workflow_dispatch:\n  pull_request_target:\n']] })
  fails('ops-92', { 'x.yaml': workflow('  x:\n    uses: ./.github/workflows/pr-branch-called-teardown.yaml\n') })
  fails('ops-92', { 'x.yaml': workflow('  x:\n    runs-on: ubuntu-latest\n    environment: prod-branch\n    steps:\n      - run: "true"\n') })
  fails('ops-92', { 'x.yaml': workflow('  x:\n    strategy:\n      matrix:\n        runner: [tadoku-prod-branch]\n    runs-on: ${{ matrix.runner }}\n    steps:\n      - run: "true"\n') })
  fails('ops-92', { 'pr-branch-reconcile.yaml': [['          ref: main\n', '          ref: ${{ github.sha }}\n']] })
})

test('ops-94: teardown runs main and cannot write packages', () => {
  fails('ops-94', { 'pr-branch-called-teardown.yaml': [['          ref: main\n', '          ref: ${{ inputs.sha }}\n']] })
  fails('ops-94', { 'pr-branch.yaml': [['    if: needs.authorize.outputs.action == \'teardown\'\n    permissions:\n', '    if: needs.authorize.outputs.action == \'teardown\'\n    permissions:\n      packages: write\n']] })
})

test('ops-95: the reconciler has no schedule, never runs dev cleanup and passes --owner gh', () => {
  fails('ops-95', { 'pr-branch-reconcile.yaml': [['on:\n  workflow_dispatch:\n', 'on:\n  workflow_dispatch:\n  schedule:\n    - cron: "*/15 * * * *"\n']] })
  fails('ops-95', { 'pr-branch-reconcile.yaml': [['          dev version\n', '          dev version\n          dev cleanup --config "$DEV_CONFIG"\n']] })
  fails('ops-95', { 'pr-branch-reconcile.yaml': [['dev down --owner gh --config', 'dev down --config']] })
  fails('ops-95', { 'pr-branch-reconcile.yaml': [['env -u GH_TOKEN dev down --owner gh --config', 'env -u GH_TOKEN XDG_STATE_HOME=x dev down --config']] })
  fails('ops-95', { 'pr-branch-reconcile.yaml': [['          dev version\n', '          dev version\n          timeout 10m dev cleanup\n']] })
  fails('ops-95', { 'pr-branch-reconcile.yaml': [['          dev version\n', '          dev version || dev cleanup\n']] })
  passes({ 'pr-branch-reconcile.yaml': [['          dev version\n', '          dev version\n          kubectl --context homelab-talos-prod get pods\n']] })
  fails('ops-95', { 'pr-branch-reconcile.yaml': [['git switch -q -C "pr-$pr"', 'git switch -q -C "$branch"']] })
})

