// Runs tools/ci/workflowpolicy.mjs on a copy of .github/workflows with one seeded change per case.
// Run: node --test tools/ci/workflowpolicy.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

// edits: { file: [[from, to], ...] } replaces the first occurrence of each `from`, which must exist; a string value
// writes a new file.
function policy(edits = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'workflowpolicy-'))
  try {
    cpSync(join(root, '.github/workflows'), dir, { recursive: true })
    for (const [file, change] of Object.entries(edits)) {
      if (typeof change === 'string') {
        writeFileSync(join(dir, file), change)
        continue
      }
      let text = readFileSync(join(dir, file), 'utf8')
      for (const [from, to] of change) {
        assert.ok(text.includes(from), `${file} has no ${JSON.stringify(from)}`)
        text = text.replace(from, to)
      }
      writeFileSync(join(dir, file), text)
    }
    const result = spawnSync('node', [join(root, 'tools/ci/workflowpolicy.mjs'), dir], { encoding: 'utf8' })
    return { status: result.status, output: result.stdout + result.stderr }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function fails(rule, edits) {
  const { status, output } = policy(edits)
  assert.equal(status, 1, output)
  assert.match(output, new RegExp(`\\b${rule}\\b`), output)
}

const workflow = (job) => `name: x\non:\n  pull_request:\npermissions:\n  contents: read\njobs:\n${job}`

test('the checked-in workflows pass', () => {
  const { status, output } = policy()
  assert.equal(status, 0, output)
})

test('ops-1: the Bazel wrapper check runs on every pull request', () => {
  fails('ops-1', { 'verify-bazel-wrapper.yaml': [['  pull_request:\n', '  pull_request:\n    paths: ["tools/bazel"]\n']] })
  fails('ops-1', { 'verify-bazel-wrapper.yaml': [['  pull_request:\n', '  pull_request:\n    types: [closed]\n']] })
  fails('ops-1', { 'verify-bazel-wrapper.yaml': [['      - name: Verify image publication authentication\n', '      - name: Verify image publication authentication\n        continue-on-error: true\n']] })
  fails('ops-1', { 'verify-bazel-wrapper.yaml': [['    runs-on: ubuntu-latest\n', '    runs-on: ubuntu-latest\n    continue-on-error: true\n']] })
  fails('ops-1', { 'verify-bazel-wrapper.yaml': [['--evidence-dir "$RUNNER_TEMP/bazel-publish"', '--evidence-dir "$RUNNER_TEMP/bazel-publish" || true']] })
  fails('ops-1', { 'verify-bazel-wrapper.yaml': [['      - name: Verify image publication authentication\n', "      - name: Verify image publication authentication\n        if: github.event_name != 'pull_request'\n"]] })
})

const openapi = '      - name: Verify Tadoku API OpenAPI generation\n'
test('ops-2: OpenAPI regeneration is unconditional and diffed', () => {
  fails('ops-2', { 'build-bazel.yaml': [[openapi, `${openapi}        if: github.event_name == 'push'\n`]] })
  fails('ops-2', { 'build-bazel.yaml': [['          git diff --exit-code -- services/tadoku-api/spec', '          echo']] })
  fails('ops-2', { 'build-bazel.yaml': [[openapi, `${openapi}        continue-on-error: true\n`]] })
  fails('ops-2', { 'build-bazel.yaml': [['    outputs:\n      migration-findings', '    continue-on-error: true\n    outputs:\n      migration-findings']] })
  fails('ops-2', {
    'build-bazel.yaml': [['          ./scripts/generate-openapi.sh\n          git diff --exit-code -- services/tadoku-api/spec/openapi.yaml services/tadoku-api/generated/openapi\n', '          git diff --exit-code -- services/tadoku-api/spec/openapi.yaml services/tadoku-api/generated/openapi\n          ./scripts/generate-openapi.sh\n']],
  })
  fails('ops-2', { 'build-bazel.yaml': [[' services/tadoku-api/spec/openapi.yaml services/tadoku-api/generated/openapi\n', ' services/tadoku-api/spec/openapi.yaml\n']] })
  fails('ops-2', { 'build-bazel.yaml': [[' services/tadoku-api/spec/openapi.yaml services/tadoku-api/generated/openapi\n', ' services/tadoku-api/spec/openapi.yaml services/tadoku-api/generated/openapi || true\n']] })
  fails('ops-2', { 'build-bazel.yaml': [['          ./scripts/generate-openapi.sh\n', '          if false; then ./scripts/generate-openapi.sh; fi\n']] })
  fails('ops-2', { 'build-bazel.yaml': [['          ./scripts/generate-openapi.sh\n', '          if [[ $GITHUB_EVENT_NAME == push ]]; then\n          ./scripts/generate-openapi.sh\n          fi\n']] })
})

test('ops-9: only main pushes prod or latest tags', () => {
  // The commit tag on dev/ branches is allowed; the checked-in webv2 workflow pushes it.
  fails('ops-9', { 'build-frontend-webv2.yaml': [['--tag "$GITHUB_SHA"', '--tag "$GITHUB_SHA" --tag latest']] })
  const webv2Publish = '          ./scripts/publish-image.sh webv2 --repository "$IMAGE_NAME" --tag "$GITHUB_SHA"\n'
  fails('ops-9', { 'build-frontend-webv2.yaml': [[webv2Publish, '          docker build --push -t "$IMAGE_NAME:latest" .\n']] })
  // dev/ branches publish only the commit tag, never a shared mutable one.
  fails('ops-9', { 'build-frontend-webv2.yaml': [['--tag "$GITHUB_SHA"\n', '--tag "$GITHUB_SHA" --tag dev\n']] })
  fails('ops-9', {
    'build-frontend-webv2.yaml': [['      - name: Publish images\n', "      - uses: docker/build-push-action@10e90e3645eae34f1e60eeb005ba3a3d33f178e8\n        with:\n          push: ${{ github.event_name != 'pull_request' }}\n          tags: ghcr.io/tadoku/tadoku/frontend-webv2:prod\n      - name: Publish images\n"]],
  })
  fails('ops-9', { 'build-frontend-webv2.yaml': [['--tag "$GITHUB_SHA"\n', '--tag "$GITHUB_SHA" --tag "$EXTRA"\n'], ['          GHCR_TOKEN:', '          EXTRA: prod\n          GHCR_TOKEN:']] })
  fails('ops-9', { 'build-frontend-webv2.yaml': [['./scripts/publish-image.sh webv2 --repository "$IMAGE_NAME" --tag "$GITHUB_SHA"\n', './scripts/publish-image.sh webv2 --repository "$IMAGE_NAME" --tag "$GITHUB_SHA"\n          docker push "$DEST"\n'], ['          GHCR_TOKEN:', '          DEST: ghcr.io/tadoku/tadoku/frontend-webv2:prod\n          GHCR_TOKEN:']] })
  fails('ops-9', {
    'build-frontend-webv2.yaml': [["        if: github.ref == 'refs/heads/main'\n", "        if: github.ref == 'refs/heads/main' || startsWith(github.ref, 'refs/heads/dev/')\n"]],
  })
  fails('ops-9', { 'build-bazel.yaml': [["      - name: Publish validated images\n        if: github.ref == 'refs/heads/main'\n", '      - name: Publish validated images\n']] })
  fails('ops-9', {
    'build-bazel.yaml': [["      - name: Publish validated images\n        if: github.ref == 'refs/heads/main'\n", '      - name: Publish validated images\n'], ['bazel run --lockfile_mode=error --config=release //:push_images', 'bazel run --lockfile_mode=error \\\n            --config=release //:push_images']],
  })
  // pull_request_target runs main's workflow, so a main check proves nothing in a workflow it calls.
  fails('ops-9', {
    'pr-branch-called-deploy.yaml': [['      - name: Install dev-cli\n', "      - name: Release\n        if: github.ref == 'refs/heads/main'\n        run: docker push ghcr.io/tadoku/tadoku/x:latest\n      - name: Install dev-cli\n"]],
  })
})

test('ops-10: Webv3 prod moves only to the digest the gate tested', () => {
  fails('ops-10', { 'build-frontend-webv3.yaml': [['    needs: [publish, gate]\n', '    needs: [publish]\n']] })
  fails('ops-10', { 'build-frontend-webv3.yaml': [['needs.gate.outputs.tested_digest', 'needs.publish.outputs.digest']] })
  fails('ops-10', { 'build-frontend-webv3.yaml': [['$TESTED != "$CANDIDATE" || ', '']] })
  // A prod tag the checker cannot see is not a pass.
  fails('ops-10', { 'build-frontend-webv3.yaml': [['--tag "$IMAGE:prod"', '--tag "$IMAGE:$RELEASE"']] })
  const promoted = "        if: ${{ success() && !cancelled() && env.DRY_RUN != 'true' }}\n"
  const loosened = "        if: ${{ !cancelled() && env.DRY_RUN != 'true' }}\n"
  fails('ops-10', { 'build-frontend-webv3.yaml': [[promoted, loosened], [promoted, loosened], [promoted, loosened]] })
  fails('ops-10', {
    'build-frontend-webv3.yaml': [['      - name: Record the candidate\n', '      - name: Tag prod early\n        run: ./frontend/scripts/publish-image.sh webv3 --repository ghcr.io/tadoku/tadoku/frontend-webv3 --tag prod\n      - name: Record the candidate\n']],
  })
  fails('ops-10', { 'build-frontend-webv3.yaml': [['      - name: Decide\n', '      - name: Decide\n        continue-on-error: true\n']] })
  fails('ops-10', { 'build-frontend-webv3.yaml': [['      - name: Decide\n', "      - name: Decide\n        if: env.DRY_RUN == 'true'\n"]] })
  fails('ops-10', { 'build-frontend-webv3.yaml': [['      - name: Run the suite against the candidate\n', '      - name: Run the suite against the candidate\n        continue-on-error: true\n']] })
  fails('ops-10', { 'build-frontend-webv3.yaml': [['      - name: Run the suite against the candidate\n', '      - name: Run the suite against the candidate\n        if: always()\n']] })
  fails('ops-10', { 'build-frontend-webv3.yaml': [['      - name: Run the suite against the candidate\n', "      - name: Run the suite against the candidate\n        if: github.event_name == 'workflow_dispatch'\n"]] })
  fails('ops-10', {
    'build-frontend-webv3.yaml': [["      - name: Tag the tested digest prod\n        if: ${{ success() && !cancelled() && env.DRY_RUN != 'true' }}", "      - name: Tag the tested digest prod\n        if: ${{ always() && env.DRY_RUN != 'true' }}"]],
  })
})

test('ops-86: authorize has no action and only its two permissions', () => {
  fails('ops-86', { 'pr-branch.yaml': [['      pull-requests: write\n      issues: write\n    outputs:', '      pull-requests: write\n      issues: write\n      contents: read\n    outputs:']] })
  fails('ops-86', { 'pr-branch.yaml': [['    steps:\n      - name: Decide', '    steps:\n      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1\n      - name: Decide']] })
})

test('ops-87: no expression inside a run script', () => {
  fails('ops-87', { 'pr-branch.yaml': [["          marker='<!-- tadoku-pr-branch -->'", '          echo "${{ github.event.pull_request.title }}"']] })
  fails('ops-87', { 'verify-file-sizes.yaml': [['run: ./tools/ci/check_file_sizes.sh', 'run: echo "${{ github.head_ref }}"']] })
  fails('ops-87', {
    'verify-file-sizes.yaml': [['      - name: Reject handwritten files over the size limit\n        run: ./tools/ci/check_file_sizes.sh', '      - uses: actions/github-script@60a0d83039c74a4aee543508d2ffcb1c3799cdea\n        with:\n          script: console.log("${{ github.head_ref }}")']],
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
  fails('ops-89', { 'verify-file-sizes.yaml': [['permissions:\n', 'env:\n  TOKEN: ${{ secrets.X }}\npermissions:\n']] })
  fails('ops-89', { 'pr-branch-reconcile.yaml': [['    env:\n      DEV_CONFIG:', '    env:\n      GH_TOKEN: ${{ github.token }}\n      DEV_CONFIG:']] })
  fails('ops-89', { 'pr-branch-reconcile.yaml': [['    env:\n      DEV_CONFIG:', '    container:\n      image: alpine\n      env:\n        GH_TOKEN: ${{ github.token }}\n    env:\n      DEV_CONFIG:']] })
  fails('ops-89', { 'pr-branch-reconcile.yaml': [['    env:\n      DEV_CONFIG:', "    env:\n      KUBE: ${{ secrets['KUBE_TOKEN'] }}\n      DEV_CONFIG:"]] })
  fails('ops-89', { 'verify-file-sizes.yaml': [['          TLA_UNAFFECTED:', '          ALL: ${{ toJSON(secrets) }}\n          TLA_UNAFFECTED:']] })
  fails('ops-89', { 'verify-file-sizes.yaml': [['          TLA_UNAFFECTED:', '          ALL: ${{ toJson(secrets) }}\n          TLA_UNAFFECTED:']] })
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
  fails('ops-95', { 'pr-branch-reconcile.yaml': [['git switch -q -C "pr-$pr"', 'git switch -q -C "$branch"']] })
})

test('ops-145: only the main-only Webv3 gate job uses the release-gate runner', () => {
  fails('ops-145', { 'x.yaml': workflow('  x:\n    runs-on: tadoku-release-gate\n    steps:\n      - run: "true"\n') })
  fails('ops-145', { 'build-frontend-webv3.yaml': [['          fetch-depth: 0\n', '          fetch-depth: 0\n          ref: ${{ github.head_ref }}\n']] })
  fails('ops-145', {
    'build-frontend-webv3.yaml': [["  publish:\n    name: webv3 / publish\n    if: github.ref == 'refs/heads/main' && ", '  publish:\n    name: webv3 / publish\n    if: ']],
  })
})

test('ops-150: only the allowlisted jobs publish images or write packages', () => {
  fails('ops-150', { 'x.yaml': workflow('  x:\n    runs-on: ubuntu-latest\n    permissions:\n      packages: write\n    steps:\n      - run: docker push ghcr.io/tadoku/tadoku/x:abc\n') })
  fails('ops-150', { 'x.yaml': workflow('  x:\n    runs-on: ubuntu-latest\n    steps:\n      - run: docker push example.com/x:abc\n') })
  fails('ops-150', { 'x.yaml': workflow('  x:\n    runs-on: ubuntu-latest\n    steps:\n      - run: docker buildx build --push -t example.com/x:abc .\n') })
  fails('ops-150', { 'x.yaml': workflow('  x:\n    runs-on: ubuntu-latest\n    steps:\n      - run: docker buildx build --output type=registry -t example.com/x:abc .\n') })
  fails('ops-150', { 'x.yaml': workflow('  x:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: docker/build-push-action@10e90e3645eae34f1e60eeb005ba3a3d33f178e8\n        with:\n          push: ${{ github.ref == \'refs/heads/main\' }}\n          tags: example.com/x:abc\n') })
  fails('ops-150', { 'x.yaml': 'name: x\non:\n  pull_request:\njobs:\n  x:\n    runs-on: ubuntu-latest\n    steps:\n      - run: "true"\n' })
  fails('ops-150', { 'x.yaml': workflow('  x:\n    runs-on: ubuntu-latest\n    permissions: write-all\n    steps:\n      - run: "true"\n') })
})
