#!/usr/bin/env python3
"""Asserts that tools/check runs every check a pull_request workflow runs.

STEPS lists every `run:` step of a workflow with a pull_request trigger, as "<workflow> <job>: <step>",
where <step> is the step's name or, without one, the first line of its script. Each value is either
"ci-only: <why it cannot run locally>" or a list of commands. A command "X" must appear in the step's
script and in `tools/check --dry-run --all`; "X => Y" means the step runs X and tools/check runs Y.
A new CI step therefore fails this test until tools/check runs it or it is declared CI-only.
"""

import os
from pathlib import Path
import re
import subprocess
import sys

import yaml

STEPS = {
    "build-bazel.yaml build: Configure private Bazel cache and resource budget": "ci-only: runner cache configuration",
    "build-bazel.yaml build: Verify frozen Bazel dependencies": ["bazel mod deps --lockfile_mode=error"],
    "build-bazel.yaml build: Check changed forward migrations for risky SQL": ["//tools/ci/migrationsafety/cmd"],
    "build-bazel.yaml build: Verify Tadoku API Go library visibility": ["./scripts/check-tadoku-api-visibility.sh"],
    "build-bazel.yaml build: Verify Tadoku API provider dependencies": ["./tools/ci/check_tadoku_api_provider_deps.sh"],
    "build-bazel.yaml build: Expose Bazel Go SDK for OpenAPI formatting": "ci-only: puts Bazel's Go on the runner's PATH",
    "build-bazel.yaml build: Verify Tadoku API OpenAPI generation": ["./scripts/generate-openapi.sh"],
    "build-bazel.yaml build: Check image aggregates cover all production image targets": [
        "tools/ci/check_image_targets.sh"],
    "build-bazel.yaml build: Disable PostgreSQL durability": "ci-only: tools/test-services.sh starts it that way",
    "build-bazel.yaml build: Build and run tests": ["tools/ci/dev_image_targets", "bazel test"],
    "build-bazel.yaml build: Summarize failed tests": "ci-only: writes the job summary",
    "build-bazel.yaml build: Show PgBouncer regression evidence": "ci-only: prints a test log",
    "build-bazel.yaml build: Record test resource evidence": "ci-only: records runner resource use",
    "build-bazel.yaml build: Print release image digests": "ci-only: release image builds pull base images",
    "build-bazel.yaml build: Load backend images for scanning": "ci-only: not on pull requests",
    "build-bazel.yaml build: Scan backend images": "ci-only: not on pull requests",
    "build-bazel.yaml build: Publish validated images": "ci-only: main only",
    "build-bazel.yaml dev-images: Configure private Bazel cache": "ci-only: runner cache configuration",
    "build-bazel.yaml dev-images: Build development images": "ci-only: image builds pull base images",
    "build-bazel.yaml migration-safety-override: Record the approval": "ci-only: approval gate",
    "build-bazel.yaml migration-safety: Require clean migrations or an approved override": "ci-only: approval gate",
    "build-frontend-authv2.yaml check: pnpm install --frozen-lockfile --filter frontend --filter authv2...": [
        "pnpm install --frozen-lockfile"],
    "build-frontend-authv2.yaml check: pnpm check:paper-boundaries": ["pnpm check:paper-boundaries"],
    "build-frontend-authv2.yaml check: pnpm --filter paper-ui build": ["pnpm --filter paper-ui build => pnpm build"],
    "build-frontend-authv2.yaml check: pnpm --filter authv2 typecheck && pnpm --filter authv2 lint": [
        "pnpm --filter authv2 typecheck => pnpm -r --if-present typecheck", "pnpm --filter authv2 lint => pnpm lint"],
    "build-frontend-authv2.yaml check: docker build --platform linux/amd64 -f apps/authv2/Dockerfile -t authv2:ci .":
        "ci-only: image build",
    "build-frontend-authv2.yaml publish: Publish image tags": "ci-only: main only",
    "build-frontend-paper-styleguide.yaml boundaries: pnpm check:paper-boundaries": ["pnpm check:paper-boundaries"],
    "build-frontend-paper-styleguide.yaml boundaries: node --test scripts/check-paper-boundaries.test.mjs": [
        "node --test scripts/check-paper-boundaries.test.mjs"],
    "build-frontend-paper-styleguide.yaml quality: pnpm install --frozen-lockfile": ["pnpm install --frozen-lockfile"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-ui lint": ["pnpm --filter paper-ui lint => pnpm lint"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-ui typecheck": [
        "pnpm --filter paper-ui typecheck => pnpm -r --if-present typecheck"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-ui test": [
        "pnpm --filter paper-ui test => pnpm -r --if-present test"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-ui build": ["pnpm --filter paper-ui build => pnpm build"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-ui examples:check": [
        "pnpm --filter paper-ui examples:check"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-ui consumer:typecheck": [
        "pnpm --filter paper-ui consumer:typecheck"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-ui pack:check": ["pnpm --filter paper-ui pack:check"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-styleguide lint": [
        "pnpm --filter paper-styleguide lint => pnpm lint"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-styleguide typecheck": [
        "pnpm --filter paper-styleguide typecheck => pnpm -r --if-present typecheck"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-styleguide test": [
        "pnpm --filter paper-styleguide test => pnpm -r --if-present test"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-styleguide build": [
        "pnpm --filter paper-styleguide build => pnpm build"],
    "build-frontend-paper-styleguide.yaml static-image: Build production image": "ci-only: image build",
    "build-frontend-paper-styleguide.yaml static-image: Smoke production image": "ci-only: image build",
    "build-frontend-paper-styleguide.yaml publish: Record release identity": "ci-only: main only",
    "build-frontend-webv3.yaml check: pnpm install --frozen-lockfile --filter frontend --filter webv3...": [
        "pnpm install --frozen-lockfile"],
    "build-frontend-webv3.yaml check: pnpm check:paper-boundaries": ["pnpm check:paper-boundaries"],
    "build-frontend-webv3.yaml check: pnpm --filter paper-ui build": ["pnpm --filter paper-ui build => pnpm build"],
    "build-frontend-webv3.yaml check: pnpm --filter webv3 typecheck && pnpm --filter webv3 lint": [
        "pnpm --filter webv3 typecheck => pnpm -r --if-present typecheck", "pnpm --filter webv3 lint => pnpm lint"],
    "build-frontend-webv3.yaml check: pnpm --filter webv3 exec playwright install --with-deps chromium webkit":
        "ci-only: browsers for the image smoke",
    "build-frontend-webv3.yaml check: docker build --platform linux/amd64 -f apps/webv3/Dockerfile -t webv3:ci .":
        "ci-only: image build",
    "build-frontend-webv3.yaml check: node scripts/smoke-webv3-image.mjs webv3:ci": "ci-only: image build",
    "build-frontend-webv3.yaml publish: Resolve the published image": "ci-only: main only",
    "build-frontend-webv3.yaml publish: Record the candidate": "ci-only: main only",
    "build-frontend-webv3.yaml gate: Require the gate's configuration": "ci-only: main only",
    "build-frontend-webv3.yaml gate: Name the gate's branch": "ci-only: main only",
    "build-frontend-webv3.yaml gate: Install dev-cli": "ci-only: main only",
    "build-frontend-webv3.yaml gate: pnpm install --frozen-lockfile --filter frontend --filter webv3...": "ci-only: main only",
    "build-frontend-webv3.yaml gate: pnpm --filter paper-ui build": "ci-only: main only",
    "build-frontend-webv3.yaml gate: pnpm --filter webv3 exec playwright install chromium webkit": "ci-only: main only",
    "build-frontend-webv3.yaml gate: Deploy the gate's branch once the development base runs the candidate":
        "ci-only: main only",
    "build-frontend-webv3.yaml gate: Run the suite against the candidate": "ci-only: main only",
    "build-frontend-webv3.yaml gate: Check that the development base served the candidate throughout": "ci-only: main only",
    "build-frontend-webv3.yaml gate: Tear the gate's branch down": "ci-only: main only",
    "build-frontend-webv3.yaml promote: Decide": "ci-only: main only",
    "build-frontend-webv3.yaml promote: Tag the tested digest prod": "ci-only: main only",
    "build-frontend-webv3.yaml promote: Check that prod names the tested digest": "ci-only: main only",
    "deploy-docs.yaml build: Install dependencies": ["pnpm install --frozen-lockfile"],
    "deploy-docs.yaml build: Verify generated API reference": ["pnpm api:check"],
    "deploy-docs.yaml build: Typecheck": ["pnpm typecheck"],
    "deploy-docs.yaml build: Build": ["pnpm build"],
    "deploy-docs.yaml build: Verify public API publication boundary": [
        "pnpm api:check-build", "internal-api|/internal/v1/|authz-api:8080|profile-api:8080"],
    "race-bazel.yaml race: Configure private Bazel cache and resource budget": "ci-only: runner cache configuration",
    "race-bazel.yaml race: Race-test Tadoku API and helpers": "ci-only: scheduled race run",
    "race-bazel.yaml race: Show PgBouncer regression evidence": "ci-only: prints a test log",
    "race-bazel.yaml alert: Send Notify alert": "ci-only: not on pull requests",
    "verify-bazel-wrapper.yaml verify: Ensure wrapper verification tools": "ci-only: installs fuser on the runner",
    "verify-bazel-wrapper.yaml verify: Verify safe Bazel execution": ["tools/ci/check_bazel_wrapper.py"],
    "verify-bazel-wrapper.yaml verify: Verify image publication authentication": ["tools/ci/check_bazel_publish.py"],
    "verify-config-contract.yaml verify: Prove the checker catches a renamed or removed item": [
        "python3 tools/ci/configcontract/self_check.py"],
    "verify-config-contract.yaml verify: Reject removed or renamed production config items": [
        "python3 tools/ci/configcontract/check.py"],
    "verify-dev-base.yaml verify: Install locked YAML parser dependencies": "ci-only: part of the base image proof",
    "verify-dev-base.yaml verify: Build authv2 from the tested revision for isolated E2E":
        "ci-only: part of the base image proof",
    "verify-dev-base.yaml verify: Run real-image migration, ownership and frontend E2E": "ci-only: image build",
    "verify-docs.yaml verify: Check descriptions, repository paths and links": [
        "node --test docs/scripts/docs-check.test.mjs"],
    "verify-file-sizes.yaml verify: Reject handwritten files over the size limit": ["tools/ci/check_file_sizes.sh"],
    "verify-file-sizes.yaml verify: Reject long added Go lines and stray plan, notes or media files": [
        "tools/ci/check_pr_diff_test.sh", "tools/check_test.sh", "tools/check_parity_test.py",
        "tools/ci/check_file_sizes_test.sh", "tools/ci/check_generated_test.sh",
        "tools/ci/summarize_test_failures_test.py", "tools/ci/check_pr_diff.sh"],
    "verify-frontend-api-client.yaml verify: pnpm install --frozen-lockfile --filter frontend --filter api-client...": [
        "pnpm install --frozen-lockfile"],
    "verify-frontend-api-client.yaml verify: Verify generated code is current": ["pnpm --filter api-client check:generated"],
    "verify-frontend-api-client.yaml verify: pnpm --filter api-client typecheck && pnpm --filter api-client test": [
        "pnpm --filter api-client typecheck => pnpm -r --if-present typecheck", "pnpm --filter api-client test"],
    "verify-frontend-lint.yaml lint: pnpm install --frozen-lockfile": ["pnpm install --frozen-lockfile"],
    "verify-frontend-lint.yaml lint: Record lint environment": "ci-only: records tool versions",
    "verify-frontend-lint.yaml lint: pnpm lint | tee lint-fast.log": ["pnpm lint"],
    "verify-frontend-lint.yaml lint: pnpm lint:types | tee lint-types.log": ["pnpm lint:types"],
    "verify-frontend-lint.yaml lint: pnpm check:lint | tee lint-acceptance.log": ["pnpm check:lint"],
    "verify-http-error-mapping.yaml verify: Reject literal 5xx handler responses": ["tools/ci/check_http_error_mapping.sh"],
    "verify-pr-body.yaml verify: Test the pull request title and body checks": ["tools/ci/check_pr_body_test.py"],
    "verify-pr-body.yaml verify: Check the pull request title and body": "ci-only: reads the pull request",
    "verify-sqlc.yaml verify: Regenerate sqlc code": ["./scripts/generate-sqlc.sh"],
    "verify-sqlc.yaml verify: Verify generated code is current": [
        "git status --porcelain => tools/ci/check_generated.sh ./scripts/generate-sqlc.sh"],
    "verify-standalone-migrations.yaml verify: Reject migrations bundled with other changes": [
        "tools/ci/check_standalone_migrations.sh"],
    "verify-standalone-migrations.yaml verify: Reject edits to applied migrations": [
        "tools/ci/check_migration_edits_test.sh", "tools/ci/check_migration_edits.sh"],
}


def ci_steps(workflows):
    """Returns {key: (working directory, script)} for every run step of a workflow with a pull_request trigger."""
    steps = {}
    for path in sorted([*workflows.glob("*.yaml"), *workflows.glob("*.yml")]):
        workflow = yaml.safe_load(path.read_text())
        triggers = workflow.get(True) or workflow.get("on")
        if "pull_request" not in ([triggers] if isinstance(triggers, str) else triggers or []):
            continue
        for job_id, job in workflow["jobs"].items():
            directory = (job.get("defaults") or workflow.get("defaults") or {}).get("run", {}).get("working-directory", "")
            for step in job.get("steps") or []:
                if "run" in step:
                    name = step.get("name") or step["run"].strip().splitlines()[0]
                    steps[f"{path.name} {job_id}: {name}"] = (step.get("working-directory", directory), step["run"])
    return steps


def runs(lines, directory, command):
    """Whether a tools/check line in the directory runs the command as a whole command, not a prefix of another."""
    pattern = re.compile(rf"(?<![\w:/.-]){re.escape(command.replace(' ./', ' ').removeprefix('./'))}(?![\w:/.-])")
    for line in (line.replace(" ./", " ") for line in lines):
        match = re.match(r"\+ cd (\S+) && ", line)
        if (match.group(1) if match else "") == directory and pattern.search(line):
            return True
    return False


def main():
    root = Path(subprocess.check_output(["git", "rev-parse", "--show-toplevel"], text=True).strip())
    steps = ci_steps(root / ".github/workflows")
    check = subprocess.run([str(root / "tools/check"), "--dry-run", "--all"], cwd=root, text=True,
                           capture_output=True, check=True, env=os.environ | {"TADOKU_TEST_POSTGRES_URL": ""}).stdout
    lines = [line for line in check.splitlines() if line.startswith("+ ")]
    errors = [f"{key}: classify this CI step in tools/check_parity_test.py" for key in steps.keys() - STEPS.keys()]
    errors += [f"{key}: no such CI step; remove it from tools/check_parity_test.py" for key in STEPS.keys() - steps.keys()]
    for key in sorted(steps.keys() & STEPS.keys()):
        if isinstance(STEPS[key], str):
            continue
        directory, script = steps[key]
        for command in STEPS[key]:
            ci, _, local = (part.strip() for part in command.partition("=>"))
            if ci not in script:
                errors.append(f"{key}: the step no longer runs {ci!r}; update tools/check_parity_test.py")
            if not runs(lines, directory, local or ci):
                where = f" in {directory}/" if directory else ""
                errors.append(f"{key}: tools/check --all does not run {local or ci!r}{where}")
    for error in errors:
        print(f"FAIL: {error}")
    if not errors:
        print("check parity: tools/check runs every pull request check")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
