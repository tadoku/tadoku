#!/usr/bin/env python3
"""Asserts that tools/check runs every check a pull_request workflow runs.

STEPS lists every `run:` step of a workflow with a pull_request trigger, as "<workflow> <job>: <step> @<hash>",
where <step> is the step's name or, without one, the first line of its script, and <hash> starts the SHA-256 of
its script, so editing a step's script makes you classify it again. Each value is either
"ci-only: <why it cannot run locally>" or a list of commands. A command "X" must appear in the step's
script and in `tools/check --dry-run --all`; "X => Y" means the step runs X and tools/check runs Y.
A new or changed CI step therefore fails this test until tools/check runs it or it is declared CI-only.

For a workflow with a pull_request `paths` filter, each pattern (other than negations and workflow files) becomes
one sample path, and tools/check must run that workflow's checks when only the sample changes.
"""

import hashlib
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

import yaml

STEPS = {
    "build-bazel.yaml build: Configure private Bazel cache and resource budget @9e906f67": "ci-only: runner cache configuration",
    "build-bazel.yaml build: Verify frozen Bazel dependencies @3c1f9f7e": ["bazel mod deps --lockfile_mode=error"],
    "build-bazel.yaml build: Check changed forward migrations for risky SQL @ed151bf3": ["//tools/ci/migrationsafety/cmd"],
    "build-bazel.yaml build: Verify Tadoku API Go library visibility @767d7e7d": ["./scripts/check-tadoku-api-visibility.sh"],
    "build-bazel.yaml build: Verify Tadoku API provider dependencies @4b5f8a44": ["./tools/ci/check_tadoku_api_provider_deps.sh"],
    "build-bazel.yaml build: Expose Bazel Go SDK for OpenAPI formatting @efd7a1a1": "ci-only: puts Bazel's Go on the runner's PATH",
    "build-bazel.yaml build: Verify Tadoku API OpenAPI generation @6b345394": ["./scripts/generate-openapi.sh"],
    "build-bazel.yaml build: Check image aggregates cover all production image targets @e37912e5": [
        "tools/ci/check_image_targets.sh"],
    "build-bazel.yaml build: Disable PostgreSQL durability @13459fc8": "ci-only: tools/test-services.sh starts it that way",
    "build-bazel.yaml build: Build and run tests @82b4b1fd": ["tools/ci/dev_image_targets", "bazel test"],
    "build-bazel.yaml build: Summarize failed tests @78d64082": "ci-only: writes the job summary",
    "build-bazel.yaml build: Show PgBouncer regression evidence @2a796c2b": "ci-only: prints a test log",
    "build-bazel.yaml build: Record test resource evidence @03a2356b": "ci-only: records runner resource use",
    "build-bazel.yaml build: Print release image digests @853484d4": "ci-only: release image builds pull base images",
    "build-bazel.yaml build: Load backend images for scanning @fe6e7a65": "ci-only: not on pull requests",
    "build-bazel.yaml build: Scan backend images @93f2cc67": "ci-only: not on pull requests",
    "build-bazel.yaml build: Publish validated images @61de76b9": "ci-only: main only",
    "build-bazel.yaml dev-images: Configure private Bazel cache @32a3dadd": "ci-only: runner cache configuration",
    "build-bazel.yaml dev-images: Build development images @b481cc52": "ci-only: image builds pull base images",
    "build-bazel.yaml migration-safety-override: Record the approval @21293b4e": "ci-only: approval gate",
    "build-bazel.yaml migration-safety: Require clean migrations or an approved override @9574665d": "ci-only: approval gate",
    "build-frontend-authv2.yaml check: pnpm install --frozen-lockfile --filter frontend --filter authv2... @cb9530cd": [
        "pnpm install --frozen-lockfile"],
    "build-frontend-authv2.yaml check: pnpm check:paper-boundaries @b1763d09": ["pnpm check:paper-boundaries"],
    "build-frontend-authv2.yaml check: pnpm --filter paper-ui build @21db411c": ["pnpm --filter paper-ui build => pnpm build"],
    "build-frontend-authv2.yaml check: pnpm --filter authv2 typecheck && pnpm --filter authv2 lint @2021b683": [
        "pnpm --filter authv2 typecheck => pnpm --filter authv2 --filter webv3 --filter api-client --filter paper-ui --filter paper-styleguide typecheck", "pnpm --filter authv2 lint => pnpm lint"],
    "build-frontend-authv2.yaml check: docker build --platform linux/amd64 -f apps/authv2/Dockerfile -t authv2:ci . @7c59717a":
        "ci-only: image build",
    "build-frontend-authv2.yaml publish: Publish image tags @56816327": "ci-only: main only",
    "build-frontend-paper-styleguide.yaml boundaries: pnpm check:paper-boundaries @b1763d09": ["pnpm check:paper-boundaries"],
    "build-frontend-paper-styleguide.yaml boundaries: node --test scripts/check-paper-boundaries.test.mjs @2b976e7c": [
        "node --test scripts/check-paper-boundaries.test.mjs"],
    "build-frontend-paper-styleguide.yaml quality: pnpm install --frozen-lockfile @f733afb2": ["pnpm install --frozen-lockfile"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-ui lint @bd571413": ["pnpm --filter paper-ui lint => pnpm lint"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-ui typecheck @a3fa057e": [
        "pnpm --filter paper-ui typecheck => pnpm --filter authv2 --filter webv3 --filter api-client --filter paper-ui --filter paper-styleguide typecheck"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-ui test @2471045a": [
        "pnpm --filter paper-ui test => pnpm --filter paper-ui --filter paper-styleguide test"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-ui build @21db411c": ["pnpm --filter paper-ui build => pnpm build"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-ui examples:check @5467e93a": [
        "pnpm --filter paper-ui examples:check"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-ui consumer:typecheck @d1f712d8": [
        "pnpm --filter paper-ui consumer:typecheck"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-ui pack:check @08d60341": ["pnpm --filter paper-ui pack:check"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-styleguide lint @fddea5f2": [
        "pnpm --filter paper-styleguide lint => pnpm lint"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-styleguide typecheck @f08b3ea7": [
        "pnpm --filter paper-styleguide typecheck => pnpm --filter authv2 --filter webv3 --filter api-client --filter paper-ui --filter paper-styleguide typecheck"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-styleguide test @630354a0": [
        "pnpm --filter paper-styleguide test => pnpm --filter paper-ui --filter paper-styleguide test"],
    "build-frontend-paper-styleguide.yaml quality: pnpm --filter paper-styleguide build @d12d9d1e": [
        "pnpm --filter paper-styleguide build => pnpm build"],
    "build-frontend-paper-styleguide.yaml static-image: Build production image @dbcb91e7": "ci-only: image build",
    "build-frontend-paper-styleguide.yaml static-image: Smoke production image @bff45deb": "ci-only: image build",
    "build-frontend-paper-styleguide.yaml publish: Record release identity @95339ea0": "ci-only: main only",
    "build-frontend-webv3.yaml check: pnpm install --frozen-lockfile --filter frontend --filter webv3... @46f9bebb": [
        "pnpm install --frozen-lockfile"],
    "build-frontend-webv3.yaml check: pnpm check:paper-boundaries @b1763d09": ["pnpm check:paper-boundaries"],
    "build-frontend-webv3.yaml check: pnpm --filter paper-ui build @21db411c": ["pnpm --filter paper-ui build => pnpm build"],
    "build-frontend-webv3.yaml check: pnpm --filter webv3 typecheck && pnpm --filter webv3 lint @1d4326c7": [
        "pnpm --filter webv3 typecheck => pnpm --filter authv2 --filter webv3 --filter api-client --filter paper-ui --filter paper-styleguide typecheck", "pnpm --filter webv3 lint => pnpm lint"],
    "build-frontend-webv3.yaml check: pnpm --filter webv3 exec playwright install --with-deps chromium webkit @18d7f0bc":
        "ci-only: browsers for the image smoke",
    "build-frontend-webv3.yaml check: docker build --platform linux/amd64 -f apps/webv3/Dockerfile -t webv3:ci . @7604babe":
        "ci-only: image build",
    "build-frontend-webv3.yaml check: node scripts/smoke-webv3-image.mjs webv3:ci @a9da6489": "ci-only: image build",
    "build-frontend-webv3.yaml publish: Resolve the published image @2d646e34": "ci-only: main only",
    "build-frontend-webv3.yaml publish: Record the candidate @e8789e4e": "ci-only: main only",
    "build-frontend-webv3.yaml gate: Require the gate's configuration @b6805467": "ci-only: main only",
    "build-frontend-webv3.yaml gate: Name the gate's branch @d293361b": "ci-only: main only",
    "build-frontend-webv3.yaml gate: Install dev-cli @fed5dae6": "ci-only: main only",
    "build-frontend-webv3.yaml gate: pnpm install --frozen-lockfile --filter frontend --filter webv3... @46f9bebb": "ci-only: main only",
    "build-frontend-webv3.yaml gate: pnpm --filter paper-ui build @21db411c": "ci-only: main only",
    "build-frontend-webv3.yaml gate: pnpm --filter webv3 exec playwright install chromium webkit @7e0b0fe9": "ci-only: main only",
    "build-frontend-webv3.yaml gate: Deploy the gate's branch once the development base runs the candidate @d629326a":
        "ci-only: main only",
    "build-frontend-webv3.yaml gate: Run the suite against the candidate @54ed27ad": "ci-only: main only",
    "build-frontend-webv3.yaml gate: Check that the development base served the candidate throughout @9c6d8241": "ci-only: main only",
    "build-frontend-webv3.yaml gate: Tear the gate's branch down @3fdf6f59": "ci-only: main only",
    "build-frontend-webv3.yaml promote: Decide @f3cfe1fb": "ci-only: main only",
    "build-frontend-webv3.yaml promote: Tag the tested digest prod @f7dc04e9": "ci-only: main only",
    "build-frontend-webv3.yaml promote: Check that prod names the tested digest @91431e10": "ci-only: main only",
    "deploy-docs.yaml build: Install dependencies @f733afb2": ["pnpm install --frozen-lockfile"],
    "deploy-docs.yaml build: Verify generated API reference @81050423": ["pnpm api:check"],
    "deploy-docs.yaml build: Typecheck @1b65adab": ["pnpm typecheck"],
    "deploy-docs.yaml build: Build @702e948d": ["pnpm build"],
    "deploy-docs.yaml build: Verify public API publication boundary @fbc05804": [
        "pnpm api:check-build", "internal-api|/internal/v1/|authz-api:8080|profile-api:8080"],
    "race-bazel.yaml race: Configure private Bazel cache and resource budget @6f0a4fb0": "ci-only: runner cache configuration",
    "race-bazel.yaml race: Race-test Tadoku API and helpers @84284f45": "ci-only: scheduled race run",
    "race-bazel.yaml race: Show PgBouncer regression evidence @2a796c2b": "ci-only: prints a test log",
    "race-bazel.yaml alert: Send Notify alert @57175191": "ci-only: not on pull requests",
    "verify-bazel-wrapper.yaml verify: Ensure wrapper verification tools @c0bf2722": "ci-only: installs fuser on the runner",
    "verify-bazel-wrapper.yaml verify: Verify safe Bazel execution @71425ea4": ["tools/ci/check_bazel_wrapper.py"],
    "verify-bazel-wrapper.yaml verify: Verify image publication authentication @8dd0f429": ["tools/ci/check_bazel_publish.py"],
    "verify-config-contract.yaml verify: Prove the checker catches a renamed or removed item @dcf0a904": [
        "python3 tools/ci/configcontract/self_check.py"],
    "verify-config-contract.yaml verify: Reject removed or renamed production config items @d0b9b2f1": [
        "python3 tools/ci/configcontract/check.py"],
    "verify-dev-base.yaml verify: Install locked YAML parser dependencies @ec5cf318": "ci-only: part of the base image proof",
    "verify-dev-base.yaml verify: Build authv2 from the tested revision for isolated E2E @66b2f6df":
        "ci-only: part of the base image proof",
    "verify-dev-base.yaml verify: Run real-image migration, ownership and frontend E2E @061db9b2": "ci-only: image build",
    "verify-docs.yaml verify: Check descriptions, repository paths and links @83ba46d4": [
        "node --test docs/scripts/docs-check.test.mjs"],
    "verify-file-sizes.yaml verify: Reject handwritten files over the size limit @4ef1bc97": ["tools/ci/check_file_sizes.sh"],
    "verify-file-sizes.yaml verify: Reject long added Go lines and stray plan, notes or media files @a3c42c3f": [
        "tools/ci/check_pr_diff_test.sh", "tools/check_test.sh", "tools/check_parity_test.py",
        "tools/ci/check_file_sizes_test.sh", "tools/ci/check_generated_test.sh",
        "tools/ci/summarize_test_failures_test.py", "tools/ci/check_pr_diff.sh"],
    "verify-frontend-api-client.yaml verify: pnpm install --frozen-lockfile --filter frontend --filter api-client... @66535542": [
        "pnpm install --frozen-lockfile"],
    "verify-frontend-api-client.yaml verify: Verify generated code is current @1b1f0a07": ["pnpm --filter api-client check:generated"],
    "verify-frontend-api-client.yaml verify: pnpm --filter api-client typecheck && pnpm --filter api-client test @5e732a4f": [
        "pnpm --filter api-client typecheck", "pnpm --filter api-client test"],
    "verify-frontend-lint.yaml lint: pnpm install --frozen-lockfile @f733afb2": ["pnpm install --frozen-lockfile"],
    "verify-frontend-lint.yaml lint: Record lint environment @d63d9e22": "ci-only: records tool versions",
    "verify-frontend-lint.yaml lint: pnpm lint | tee lint-fast.log @3e4036ec": ["pnpm lint"],
    "verify-frontend-lint.yaml lint: pnpm lint:types | tee lint-types.log @e6af9319": ["pnpm lint:types"],
    "verify-frontend-lint.yaml lint: pnpm check:lint | tee lint-acceptance.log @ffc57c06": ["pnpm check:lint"],
    "verify-http-error-mapping.yaml verify: Reject literal 5xx handler responses @8a2d426d": ["tools/ci/check_http_error_mapping.sh"],
    "verify-pr-body.yaml verify: Test the pull request title and body checks @859bc851": ["tools/ci/check_pr_body_test.py"],
    "verify-pr-body.yaml verify: Check the pull request title and body @7c2032d6": "ci-only: reads the pull request",
    "verify-sqlc.yaml verify: Regenerate sqlc code @be6e88ad": ["./scripts/generate-sqlc.sh"],
    "verify-sqlc.yaml verify: Verify generated code is current @455a2bcc": [
        "git status --porcelain => tools/ci/check_generated.sh ./scripts/generate-sqlc.sh"],
    "verify-standalone-migrations.yaml verify: Reject migrations bundled with other changes @ca110bf6": [
        "tools/ci/check_standalone_migrations.sh"],
    "verify-standalone-migrations.yaml verify: Reject edits to applied migrations @4a6244ed": [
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
                    digest = hashlib.sha256(step["run"].encode()).hexdigest()[:8]
                    steps[f"{path.name} {job_id}: {name} @{digest}"] = (step.get("working-directory", directory), step["run"])
    return steps


def path_filters(workflows):
    """Returns {workflow file name: its pull_request paths patterns} for workflows with a paths filter."""
    filters = {}
    for path in sorted([*workflows.glob("*.yaml"), *workflows.glob("*.yml")]):
        workflow = yaml.safe_load(path.read_text())
        trigger = (workflow.get(True) or workflow.get("on") or {})
        if isinstance(trigger, dict) and isinstance(trigger.get("pull_request"), dict):
            filters[path.name] = trigger["pull_request"].get("paths") or []
    return filters


def selected(script, path, env):
    """The tools/check --dry-run lines when only path changed, in a throwaway repository."""
    with tempfile.TemporaryDirectory() as repo:
        (Path(repo) / "tools").mkdir()
        shutil.copy(script, Path(repo) / "tools/check")
        for args in (["init", "-q"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@example.invalid",
                                                       "commit", "-qm", "base"]):
            subprocess.run(["git", "-C", repo, *args], check=True, capture_output=True)
        sample = Path(repo) / path
        sample.parent.mkdir(parents=True, exist_ok=True)
        sample.write_text("change\n")
        out = subprocess.run(["tools/check", "--dry-run", "HEAD"], cwd=repo, text=True, capture_output=True,
                             check=True, env=env).stdout
    return [line for line in out.splitlines() if line.startswith("+ ")]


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
    env = os.environ | {"TADOKU_TEST_POSTGRES_URL": "", "MIGRATION_MOVE": ""}
    check = subprocess.run([str(root / "tools/check"), "--dry-run", "--all"], cwd=root, text=True,
                           capture_output=True, check=True, env=env).stdout
    lines = [line for line in check.splitlines() if line.startswith("+ ")]
    errors = [f"{key}: new or changed CI step; check that tools/check runs everything it runs, then classify it in "
              "tools/check_parity_test.py" for key in steps.keys() - STEPS.keys()]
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
    for workflow, patterns in path_filters(root / ".github/workflows").items():
        for pattern in patterns:
            if pattern.startswith(("!", ".github/")):
                continue
            path = pattern.replace("**", "x/y").replace("*", "x")
            sample = selected(root / "tools/check", path, env)
            for key in sorted(key for key in steps.keys() & STEPS.keys() if key.startswith(f"{workflow} ")):
                for command in [] if isinstance(STEPS[key], str) else STEPS[key]:
                    local = command.partition("=>")[2].strip() or command.strip()
                    if not runs(sample, steps[key][0], local):
                        errors.append(f"{key}: CI runs it when {path} changes ({pattern}), but tools/check does not "
                                      f"run {local!r}")
    for error in errors:
        print(f"FAIL: {error}")
    if not errors:
        print("check parity: tools/check runs every pull request check")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
