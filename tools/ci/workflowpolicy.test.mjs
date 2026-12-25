// Release, publishing and setup rules of tools/ci/workflowpolicy.mjs, each seeded into a copy of the real workflows.
// Run: node --test tools/ci/workflowpolicy.test.mjs tools/ci/workflowpolicy_prbranch.test.mjs
import test from 'node:test'
import { fails, passes, policy, workflow } from './workflowpolicy_fixture.mjs'
import assert from 'node:assert/strict'

test('the checked-in workflows pass', () => {
  const { status, output } = policy()
  assert.equal(status, 0, output)
})

test('ops-1: the Bazel wrapper check runs daily and on wrapper PRs', () => {
  fails('ops-1', { 'verify-bazel-wrapper.yaml': [['    - cron: "17 4 * * *"\n', '    - cron: "0 0 5 * *"\n']] })
  fails('ops-1', { 'verify-bazel-wrapper.yaml': [['      - "tools/bazel"\n', '']] })
  fails('ops-1', { 'verify-bazel-wrapper.yaml': [['  pull_request:\n', '  pull_request:\n    types: [closed]\n']] })
  fails('ops-1', { 'verify-bazel-wrapper.yaml': [['      - name: Verify image publication authentication\n', '      - name: Verify image publication authentication\n        continue-on-error: true\n']] })
  fails('ops-1', { 'verify-bazel-wrapper.yaml': [['    runs-on: ubuntu-latest\n', '    runs-on: ubuntu-latest\n    continue-on-error: true\n']] })
  fails('ops-1', { 'verify-bazel-wrapper.yaml': [['--evidence-dir "$RUNNER_TEMP/bazel-publish"', '--evidence-dir "$RUNNER_TEMP/bazel-publish" || true']] })
  // A new hosted runner image is the drift this catches, so the probes run on GitHub-hosted runners.
  fails('ops-1', { 'verify-bazel-wrapper.yaml': [['    runs-on: ubuntu-latest\n', '    runs-on: tadoku-ci\n']] })
  const probe = 'run: python3 tools/ci/check_bazel_publish.py --evidence-dir "$RUNNER_TEMP/bazel-publish"\n'
  fails('ops-1', {
    'verify-bazel-wrapper.yaml': [[probe, 'run: |\n          if [[ $GITHUB_EVENT_NAME == schedule ]]; then\n            python3 tools/ci/check_bazel_publish.py --evidence-dir "$RUNNER_TEMP/bazel-publish"\n          fi\n']],
  })
  fails('ops-1', { 'verify-bazel-wrapper.yaml': [[probe, 'run: python3 tools/ci/check_bazel_publish.py --evidence-dir "$RUNNER_TEMP/bazel-publish" | tee "$RUNNER_TEMP/publish.log"\n']] })
  fails('ops-1', { 'verify-bazel-wrapper.yaml': [['      - name: Verify image publication authentication\n', "      - name: Verify image publication authentication\n        if: github.event_name != 'pull_request'\n"]] })
  // A needed job that is skipped on pull requests skips the probes with it.
  fails('ops-1', { 'verify-bazel-wrapper.yaml': [['jobs:\n  verify:\n', "jobs:\n  scheduled:\n    if: github.event_name != 'pull_request'\n    runs-on: ubuntu-latest\n    steps:\n      - run: \"true\"\n  verify:\n    needs: scheduled\n"]] })
})

const openapi = '      - name: Verify Tadoku API OpenAPI generation\n'
test('ops-2: OpenAPI regeneration is unconditional and diffed', () => {
  // Only a main release handed to a newer workflow may skip the build.
  fails('ops-2', { 'build-bazel.yaml': [["!cancelled() && (github.ref !=", "!cancelled() && (github.ref =="]] })
  fails('ops-2', { 'build-bazel.yaml': [["needs.release-source.outputs.commit != ''", "needs.release-source.outputs.commit == ''"]] })
  fails('ops-2', { 'build-bazel.yaml': [[openapi, `${openapi}        if: github.event_name == 'push'\n`]] })
  fails('ops-2', { 'build-bazel.yaml': [['          git diff --exit-code -- services/tadoku-api/spec', '          echo']] })
  fails('ops-2', { 'build-bazel.yaml': [[openapi, `${openapi}        continue-on-error: true\n`]] })
  fails('ops-2', { 'build-bazel.yaml': [['    outputs:\n      migration-findings', '    continue-on-error: true\n    outputs:\n      migration-findings']] })
  fails('ops-2', {
    'build-bazel.yaml': [['          ./scripts/generate-openapi.sh\n          git diff --exit-code -- services/tadoku-api/spec/openapi.yaml services/tadoku-api/generated/openapi\n', '          git diff --exit-code -- services/tadoku-api/spec/openapi.yaml services/tadoku-api/generated/openapi\n          ./scripts/generate-openapi.sh\n']],
  })
  fails('ops-2', { 'build-bazel.yaml': [[' services/tadoku-api/spec/openapi.yaml services/tadoku-api/generated/openapi\n', ' services/tadoku-api/spec/openapi.yaml\n']] })
  fails('ops-2', { 'build-bazel.yaml': [[' services/tadoku-api/spec/openapi.yaml services/tadoku-api/generated/openapi\n', ' services/tadoku-api/spec/openapi.yaml services/tadoku-api/generated/openapi || true\n']] })
  // Without pipefail, a pipe reports the last command's status, not the diff's.
  fails('ops-2', { 'build-bazel.yaml': [[' services/tadoku-api/spec/openapi.yaml services/tadoku-api/generated/openapi\n', ' services/tadoku-api/spec/openapi.yaml services/tadoku-api/generated/openapi | tee "$RUNNER_TEMP/openapi.diff"\n']] })
  fails('ops-2', { 'build-bazel.yaml': [[' services/tadoku-api/spec/openapi.yaml services/tadoku-api/generated/openapi\n', ' services/tadoku-api/spec/openapi.yaml services/tadoku-api/generated/openapi \\\n            | tee "$RUNNER_TEMP/openapi.diff"\n']] })
  fails('ops-2', { 'build-bazel.yaml': [['          ./scripts/generate-openapi.sh\n', '          if false; then ./scripts/generate-openapi.sh; fi\n']] })
  fails('ops-2', { 'build-bazel.yaml': [['          ./scripts/generate-openapi.sh\n', '          if [[ $GITHUB_EVENT_NAME == push ]]; then\n          ./scripts/generate-openapi.sh\n          fi\n']] })
})

// Authv2's publish job reshaped into a publisher that also runs on dev/ branches: it pushes the commit tag on every
// branch and moves latest and prod in a separate main-only step.
const authv2If = "    if: github.ref == 'refs/heads/main' && (github.event_name == 'push' || github.event_name == 'workflow_dispatch')\n"
const authv2Publish = '      - name: Build and publish immutable authv2 image\n        uses: docker/build-push-action@c3c9e263c25d99ce0380d002d59b67737d91b0dc # v7.4.0\n        with:\n          context: frontend\n          file: frontend/apps/authv2/Dockerfile\n          platforms: linux/amd64\n          push: true\n          cache-from: type=gha,scope=authv2\n          tags: |\n            ghcr.io/tadoku/tadoku/frontend-authv2:${{ github.sha }}\n            ghcr.io/tadoku/tadoku/frontend-authv2:latest\n            ghcr.io/tadoku/tadoku/frontend-authv2:prod\n'
const branchPublish = '          ./scripts/publish-image.sh authv2 --repository "$IMAGE_NAME" --tag "$GITHUB_SHA"\n'
const offMain = (...edits) => ({
  'build-frontend-authv2.yaml': [
    [authv2If, "    if: github.ref == 'refs/heads/main' || startsWith(github.ref, 'refs/heads/dev/')\n"],
    [authv2Publish, '      - name: Publish images\n        working-directory: frontend\n        env:\n          GHCR_TOKEN: ${{ secrets.GITHUB_TOKEN }}\n          IMAGE_NAME: ghcr.io/tadoku/tadoku/frontend-authv2\n        run: |\n' + branchPublish +
      "      - name: Tag latest and prod\n        if: github.ref == 'refs/heads/main'\n        env:\n          IMAGE_NAME: ghcr.io/tadoku/tadoku/frontend-authv2\n" +
      '        run: docker buildx imagetools create --prefer-index=false --tag "$IMAGE_NAME:latest" --tag "$IMAGE_NAME:prod" "$IMAGE_NAME:$GITHUB_SHA"\n'],
    ...edits,
  ],
})

test('ops-9: only main pushes prod or latest tags', () => {
  // dev/ branches may push the commit tag.
  passes(offMain())
  fails('ops-9', offMain(['--tag "$GITHUB_SHA"', '--tag "$GITHUB_SHA" --tag latest']))
  fails('ops-9', offMain([branchPublish, '          docker build --push -t "$IMAGE_NAME:latest" .\n']))
  // dev/ branches publish only the commit tag, never a shared mutable one.
  fails('ops-9', offMain(['--tag "$GITHUB_SHA"\n', '--tag "$GITHUB_SHA" --tag dev\n']))
  fails('ops-9', offMain([branchPublish, `${branchPublish}          docker push "$IMAGE_NAME:preview"\n`]))
  fails('ops-9', offMain([branchPublish, `${branchPublish}          docker buildx build --output type=registry,name=$IMAGE_NAME:preview .\n`]))
  fails('ops-9', offMain([branchPublish, `${branchPublish}          docker buildx build -o type=image,name=$IMAGE_NAME:preview,push=true .\n`]))
  passes(offMain([branchPublish, `${branchPublish}          docker buildx build --output type=registry,name=$IMAGE_NAME:$GITHUB_SHA .\n`]))
  fails('ops-9', offMain([branchPublish, `${branchPublish}          docker tag "$IMAGE_NAME:$GITHUB_SHA" "$IMAGE_NAME:dev"\n          docker push "$IMAGE_NAME:dev"\n`]))
  fails('ops-9', offMain([branchPublish, `${branchPublish}          for tag in latest prod; do docker push "$IMAGE_NAME:$tag"; done\n`]))
  fails('ops-9', offMain(['      - name: Publish images\n', '      - uses: docker/build-push-action@10e90e3645eae34f1e60eeb005ba3a3d33f178e8\n        with:\n          push: true\n          tags: ghcr.io/tadoku/tadoku/frontend-authv2:dev\n      - name: Publish images\n']))
  passes(offMain([branchPublish, `${branchPublish}          docker push "$IMAGE_NAME:$GITHUB_SHA"\n`]))
  fails('ops-9', offMain(['      - name: Publish images\n', "      - uses: docker/build-push-action@10e90e3645eae34f1e60eeb005ba3a3d33f178e8\n        with:\n          push: ${{ github.event_name != 'pull_request' }}\n          tags: ghcr.io/tadoku/tadoku/frontend-authv2:prod\n      - name: Publish images\n"]))
  fails('ops-9', offMain(['--tag "$GITHUB_SHA"\n', '--tag "$GITHUB_SHA" --tag "$EXTRA"\n'], ['          GHCR_TOKEN:', '          EXTRA: prod\n          GHCR_TOKEN:']))
  fails('ops-9', offMain([branchPublish, `${branchPublish}          docker push "$DEST"\n`], ['          GHCR_TOKEN:', '          DEST: ghcr.io/tadoku/tadoku/frontend-authv2:prod\n          GHCR_TOKEN:']))
  fails('ops-9', offMain(["        if: github.ref == 'refs/heads/main'\n", "        if: github.ref == 'refs/heads/main' || startsWith(github.ref, 'refs/heads/dev/')\n"]))
  fails('ops-9', { 'build-bazel.yaml': [["      - name: Publish validated images\n        if: github.ref == 'refs/heads/main'\n", '      - name: Publish validated images\n']] })
  fails('ops-9', {
    'build-bazel.yaml': [["      - name: Publish validated images\n        if: github.ref == 'refs/heads/main'\n", '      - name: Publish validated images\n'], ['bazel run --lockfile_mode=error --config=release //:push_images', 'bazel run --lockfile_mode=error \\\n            --config=release //:push_images']],
  })
  // pull_request_target runs main's workflow, so a main check proves nothing in a workflow it calls.
  fails('ops-9', {
    'pr-branch-called-deploy.yaml': [['      - name: Install dev-cli\n', "      - name: Release\n        if: github.ref == 'refs/heads/main'\n        run: docker push ghcr.io/tadoku/tadoku/x:latest\n      - name: Install dev-cli\n"]],
  })
})

test('ops-10: Webv3 prod moves only to a digest that both checks and the gate passed on', () => {
  // The image checks run beside the gate, so prod must wait for all three and for their success.
  for (const need of ['check', 'heap', 'gate']) {
    const others = ['publish', 'check', 'heap', 'gate'].filter((name) => name !== need).join(', ')
    fails('ops-10', { 'build-frontend-webv3.yaml': [['    needs: [publish, check, heap, gate]\n', `    needs: [${others}]\n`]] })
  }
  fails('ops-10', { 'build-frontend-webv3.yaml': [['$CHECK != success || ', '']] })
  fails('ops-10', { 'build-frontend-webv3.yaml': [[' || $HEAP != success', '']] })
  fails('ops-10', { 'build-frontend-webv3.yaml': [['      CHECK: ${{ needs.check.result }}\n', '      CHECK: success\n']] })
  fails('ops-10', { 'build-frontend-webv3.yaml': [['      HEAP: ${{ needs.heap.result }}\n', '      HEAP: success\n']] })
  // They test the published digest, not a rebuild of its commit, in their own workflows.
  const heapFile = 'build-frontend-webv3-called-heap.yaml'
  const checkFile = 'build-frontend-webv3-called-check.yaml'
  for (const file of [checkFile, heapFile]) {
    const call = `    uses: ./.github/workflows/${file}\n    with:\n      digest: \${{ needs.publish.outputs.digest }}\n`
    fails('ops-10', { 'build-frontend-webv3.yaml': [[call, call.replace(/ {4}with:[^]*/, '')]] })
    fails('ops-10', { 'build-frontend-webv3.yaml': [[call, call.replace(file, 'verify-frontend-lint.yaml')]] })
    fails('ops-10', { [file]: [['      CANDIDATE: ${{ inputs.digest }}\n', '      CANDIDATE: ""\n']] })
  }
  const pull = '          docker pull "ghcr.io/tadoku/tadoku/frontend-webv3@$CANDIDATE"\n'
  const build = "      - name: Build webv3 image\n        if: env.CANDIDATE == ''"
  for (const file of [checkFile, heapFile]) {
    fails('ops-10', { [file]: [[build, build.replace("if: env.CANDIDATE == ''", "if: env.CANDIDATE != 'x'")]] })
    fails('ops-10', { [file]: [[pull, '          docker pull "ghcr.io/tadoku/tadoku/frontend-webv3:latest"\n']] })
  }
  // A failure of either check must reach promote.
  fails('ops-10', { 'build-frontend-webv3.yaml': [['$CHECK != success || $HEAP != success', '$CHECK != success && $HEAP != success']] })
  fails('ops-10', { [checkFile]: [['  check:\n', '  check:\n    continue-on-error: true\n']] })
  fails('ops-10', { [heapFile]: [['  heap:\n', '  heap:\n    continue-on-error: true\n']] })
  for (const [file, name, run] of [
    [checkFile, 'Run container journeys', 'run: node scripts/smoke-webv3-image.mjs webv3:ci'],
    [heapFile, 'Run heap check', 'run: node scripts/smoke-webv3-heap.mjs webv3:ci'],
  ]) {
    fails('ops-10', { [file]: [[`      - name: ${name}\n`, `      - name: ${name}\n        continue-on-error: true\n`]] })
    fails('ops-10', { [file]: [[run, `${run} || true`]] })
    fails('ops-10', { [file]: [[run, 'run: "true"']] })
  }
  fails('ops-10', { [heapFile]: [['      - name: Run heap check\n', "      - name: Run heap check\n        if: env.CANDIDATE == ''\n"]] })
  const journeys = "      - name: Run container journeys\n        if: github.event_name != 'pull_request' || !github.event.pull_request.draft\n"
  fails('ops-10', { [checkFile]: [[journeys, "      - name: Run container journeys\n        if: github.event_name == 'pull_request'\n"]] })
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
  fails('ops-10', { 'build-frontend-webv3.yaml': [['scripts/webv3-release-gate.sh test "$EVIDENCE"\n', 'scripts/webv3-release-gate.sh test "$EVIDENCE" || echo "::warning::suite failed"\n']] })
  // The tested digest comes only from the gate's verify step, through the gate's output.
  fails('ops-10', { 'build-frontend-webv3.yaml': [['      TESTED: ${{ needs.gate.outputs.tested_digest }}\n', '      TESTED: ${{ needs.gate.outputs.tested_digest || needs.publish.outputs.digest }}\n']] })
  fails('ops-10', { 'build-frontend-webv3.yaml': [['      tested_digest: ${{ steps.verify.outputs.tested_digest }}\n', '      tested_digest: ${{ needs.publish.outputs.digest }}\n']] })
  fails('ops-10', {
    'build-frontend-webv3.yaml': [['scripts/webv3-release-gate.sh test "$EVIDENCE"\n', 'scripts/webv3-release-gate.sh test "$EVIDENCE"\n          echo "tested_digest=$CANDIDATE" >>"$GITHUB_OUTPUT"\n']],
  })
  fails('ops-10', { 'build-frontend-webv3.yaml': [['run: scripts/webv3-release-gate.sh verify "$CANDIDATE" "$EVIDENCE"\n', 'run: echo "tested_digest=$CANDIDATE" >>"$GITHUB_OUTPUT"\n']] })
  fails('ops-10', { 'build-frontend-webv3.yaml': [['$GATE != success || ', '']] })
  fails('ops-10', { 'build-frontend-webv3.yaml': [['echo "::error::Webv3 release $decision. $remedy"\n            exit 1\n', 'echo "::error::Webv3 release $decision. $remedy"\n            # exit 1\n']] })
  fails('ops-10', {
    'build-frontend-webv3.yaml': [['      - name: Record the candidate\n', '      - name: Tag early\n        env:\n          TAG: prod\n        run: docker push "ghcr.io/tadoku/tadoku/frontend-webv3:$TAG"\n      - name: Record the candidate\n']],
  })
  fails('ops-10', {
    'build-frontend-webv3.yaml': [["      - name: Tag the tested digest prod\n        if: ${{ success() && !cancelled() && env.DRY_RUN != 'true' }}", "      - name: Tag the tested digest prod\n        if: ${{ always() && env.DRY_RUN != 'true' }}"]],
  })
})

test('ops-145: only the main-only Webv3 gate job uses the release-gate runner', () => {
  fails('ops-145', { 'x.yaml': workflow('  x:\n    runs-on: tadoku-release-gate\n    steps:\n      - run: "true"\n') })
  fails('ops-145', { 'build-frontend-webv3.yaml': [['          fetch-depth: 0\n', '          fetch-depth: 0\n          ref: ${{ github.head_ref }}\n']] })
  // main can move during the gate; it tests the workflow's own commit.
  fails('ops-145', { 'build-frontend-webv3.yaml': [['          fetch-depth: 0\n', '          fetch-depth: 0\n          ref: main\n']] })
  passes({ 'build-frontend-webv3.yaml': [['          fetch-depth: 0\n', '          fetch-depth: 0\n          ref: ${{ github.sha }}\n']] })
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
  passes({ 'x.yaml': workflow('  x:\n    runs-on: ubuntu-latest\n    steps:\n      - run: shellcheck frontend/scripts/publish-image.sh\n') })
  // A registry cache source is a read, not a push.
  passes({ 'x.yaml': workflow('  x:\n    runs-on: ubuntu-latest\n    steps:\n      - run: docker buildx build --cache-from type=registry,ref=ghcr.io/tadoku/tadoku/x:buildcache --load .\n') })
})
