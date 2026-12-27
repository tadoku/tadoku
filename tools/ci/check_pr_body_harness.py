"""Fixtures and the case runner for tools/ci/check_pr_body_test.py."""

import hashlib
import os
from pathlib import Path
import subprocess
import sys
import tempfile

SCRIPT = Path(__file__).resolve().parent / "check_pr_body.py"
SHOT = "https://github.com/user-attachments/assets/"
BASE_FILES = {
    "services/tadoku-api/features/logs/service.go": "package logs\n",
    "services/tadoku-api/features/logs/BUILD.bazel": 'go_library(\n    visibility = ["//services/tadoku-api/app:__pkg__"],\n)\n',
    "services/tadoku-api/e2e/testdata/Logs/created/golden.http": "HTTP/1.1 201\n",
    "services/tadoku-api/e2e/testdata/Logs/listed/verify.json": "[]\n",
    "services/tadoku-api/e2e/testdata/Logs/created_twice/golden.http": "HTTP/1.1 201\n",
    "services/tadoku-api/domain/jobs/testdata/a.v1.json": "{}\n",
    "services/tadoku-api/app/worker/BUILD.bazel":
        'go_library(\n    visibility = [\n        "//services/tadoku-api/cmd:__pkg__",\n    ],\n)\n',
    "services/tadoku-api/features/posts/BUILD.bazel": 'go_library(\n    name = "posts",\n    visibility = ["//services/tadoku-api/app:__pkg__"],\n)\n\n'
        'go_library(\n    name = "drafts",\n    visibility = ["//services/tadoku-api/cmd:__pkg__"],\n)\n',
    "services/tadoku-api/BUILD.bazel": 'package_group(\n    name = "app",\n    packages = ["//services/tadoku-api/app/..."],\n)\n',
    "frontend/apps/webv3/src/page.tsx": "export {}\n",
    "frontend/packages/paper-ui/src/button.tsx": "export {}\n",
    "frontend/packages/lint/plugin.mjs": "export {}\n",
    ".depolicy.yaml": "policies: []\n",
    "tools/ci/x.sh": "true\n",
    "docs/docs/page.md": "# Page\n",
}
RULES = "tools/review/rules.md"
failures = 0


def git(repo, *args):
    return subprocess.run(["git", "-C", repo, *args], check=True, capture_output=True, text=True).stdout.strip()


def commit(repo, files):
    for path, content in files.items():
        target = Path(repo, path)
        if content is None:
            target.unlink()
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content)
    git(repo, "add", "-A")
    git(repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "x")
    return git(repo, "rev-parse", "HEAD")


def verification(sha, shots=0, host="https://pr-1-abcd1234.preview.tadoku.app/logs"):
    media = "".join(f"[Shot {i}]({SHOT}{i:04d})\n" for i in range(shots))
    return (f"## Verification\n\n**Passed** on `{sha}` at {host}.\n\n| Check | Result | Proof |\n| --- | --- | --- |\n"
            f"| Log | Pass | [Recording]({SHOT}9999) |\n\n> [!WARNING]\n> **Coverage limits:** none.\n\n{media}")


def case(name, want, change, title="fix(tadoku-api): x", body="", message="", before=None, after=None, side=None,
         commits=None):
    """Commits change on top of the base files, then runs the check with title and the body body(sha)."""
    global failures
    with tempfile.TemporaryDirectory() as repo:
        git(repo, "init", "-q")
        base = commit(repo, BASE_FILES | (before or {}))
        if side:
            git(repo, "switch", "-qc", "side")
            side_commit = commit(repo, side)
            git(repo, "switch", "-q", "-")
        evidence = head = commit(repo, change)
        if after:
            for edit in after if isinstance(after, list) else [after]:
                head = commit(repo, edit)
        text = body(side_commit if side else evidence) if callable(body) else body
        text = text.replace("{tree}", git(repo, "rev-parse", f"{evidence}^{{tree}}"))
        env = {"PR_TITLE": title, "PR_BODY": text}
        if commits:
            env["PR_COMMITS"] = git(repo, "rev-list", "--reverse", f"{base}..{head}")
        result = subprocess.run([sys.executable, str(SCRIPT), base, head, head], cwd=repo, capture_output=True,
                                text=True, env={k: v for k, v in os.environ.items() if k != "PR_COMMITS"} | env)
        got = "pass" if result.returncode == 0 else "fail"
        output = result.stdout + result.stderr
        if got != want or message not in output:
            print(f"FAIL: {name}: got {got}, want {want}{f' with {message!r}' if message else ''}\n{output}")
            failures += 1
