#!/usr/bin/env python3
"""Asserts that tools/check runs every check a pull_request workflow runs.

tools/check_parity_steps.py classifies every `run:` step of a workflow with a pull_request trigger, keyed by a
hash of its script. A new or changed CI step therefore fails this test until tools/check runs it or it is
declared CI-only there.

For a workflow with a pull_request `paths` filter, each pattern (other than negations) becomes
one sample path, and tools/check must run that workflow's checks when only the sample changes. A step in
CONDITIONAL runs in CI only when one of its own inputs changes, so those inputs are its samples instead.
"""

import hashlib
import os
from pathlib import Path
import re
import shlex
import shutil
import subprocess
import sys
import tempfile

import yaml

sys.dont_write_bytecode = True
from check_parity_steps import CONDITIONAL, STEPS  # noqa: E402



def ci_steps(workflows):
    """Returns {key: (working directory, script)} for every run step of a workflow with a pull_request trigger. The
    steps of a local workflow that a job calls belong to that job."""
    steps = {}
    for path in sorted([*workflows.glob("*.yaml"), *workflows.glob("*.yml")]):
        workflow = yaml.safe_load(path.read_text())
        triggers = workflow.get(True) or workflow.get("on")
        if "pull_request" not in ([triggers] if isinstance(triggers, str) else triggers or []):
            continue
        jobs = []
        for job_id, job in workflow["jobs"].items():
            called = workflow
            if job.get("uses", "").startswith("./"):
                called = yaml.safe_load((workflows / Path(job["uses"]).name).read_text())
            jobs += [(job_id, called, each) for each in (called["jobs"].values() if called is not workflow else [job])]
        for job_id, source, job in jobs:
            directory = (job.get("defaults") or source.get("defaults") or {}).get("run", {}).get("working-directory", "")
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
    env = os.environ | {"TADOKU_TEST_POSTGRES_URL": "", "MIGRATION_MOVE": "", "DB_OBJECT_APPROVED": "", "PR_BODY": "x"}
    check = subprocess.run([str(root / "tools/check"), "--dry-run", "--all"], cwd=root, text=True,
                           capture_output=True, check=True, env=env).stdout
    lines = [line for line in check.splitlines() if line.startswith("+ ")]
    errors = [f"{key}: new or changed CI step; check that tools/check runs everything it runs, then classify it in "
              "tools/check_parity_steps.py" for key in steps.keys() - STEPS.keys()]
    errors += [f"{key}: no such CI step; remove it from tools/check_parity_steps.py" for key in STEPS.keys() - steps.keys()]
    for key in sorted(steps.keys() & STEPS.keys()):
        if isinstance(STEPS[key], str):
            continue
        directory, script = steps[key]
        for command in STEPS[key]:
            ci, _, local = (part.strip() for part in command.partition("=>"))
            if ci not in script:
                errors.append(f"{key}: the step no longer runs {ci!r}; update tools/check_parity_steps.py")
            if not runs(lines, directory, local or ci):
                where = f" in {directory}/" if directory else ""
                errors.append(f"{key}: tools/check --all does not run {local or ci!r}{where}")
    for gate, key in CONDITIONAL.items():
        inputs = re.search(r"git diff --quiet HEAD\^1 HEAD -- (.*?); then", steps[gate][1], re.S) if gate in steps else None
        if not inputs or key not in STEPS:
            errors.append(f"{gate}: no such CI step or no inputs in it; update CONDITIONAL in tools/check_parity_steps.py")
            continue
        for pattern in shlex.split(inputs.group(1).replace("\\\n", " ")):
            path = os.path.normpath(os.path.join(steps[gate][0], pattern.replace("*", "x")))
            if not Path(pattern).suffix:
                path += "/x"
            sample = selected(root / "tools/check", path, env)
            errors += [f"{key}: CI runs it when {path} changes, but tools/check does not run {command!r}"
                       for command in STEPS[key] if not runs(sample, steps[key][0], command)]
    for workflow, patterns in path_filters(root / ".github/workflows").items():
        for pattern in patterns:
            if pattern.startswith("!"):
                continue
            path = pattern.replace("**", "x/y").replace("*", "x")
            sample = selected(root / "tools/check", path, env)
            for key in sorted(key for key in steps.keys() & STEPS.keys() if key.startswith(f"{workflow} ") and key not in CONDITIONAL.values()):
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
