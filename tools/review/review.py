#!/usr/bin/env python3
"""Usage: tools/review/review.py [base]

Reviews the changes since base (default: the merge-base with origin/main), including uncommitted and untracked
files, against tools/review/rules.md with a local model: codex exec, else claude -p. tools/check runs it last.
The description it checks is PR_TITLE and PR_BODY when set, else the commit messages since base.

A violation fails with its rule ID, file and line. A passing review prints the line the pull request body needs:
  Review-Stamp: rules=<sha256 of tools/review/rules.md> tree=<the reviewed tree>
Commit everything first: the stamp names the tree of the working copy, which must be the pull request head.
Without a usable model it warns and prints no stamp, so the pull request body check fails until someone reviews.
A passing review is cached per prompt, so rerunning on an unchanged tree costs no model call.
"""

import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

RULES = "tools/review/rules.md"
CODEX = ["codex", "exec", "--ignore-user-config", "--ignore-rules", "--sandbox", "read-only", "--skip-git-repo-check",
         "--ephemeral", "-m", "gpt-6.2-sol", "-c", 'model_reasoning_effort="medium"']
CLAUDE = ["claude", "-p", "--model", "claude-opus-5-5", "--tools", "Read,Grep,Glob", "--strict-mcp-config",
          "--no-session-persistence", "--output-format", "json"]
# Generated files and lockfiles; testdata stays, since rules cover fixtures and goldens.
SKIP = [":(exclude,glob)**/generated/**", ":(exclude,glob)**/pnpm-lock.yaml", ":(exclude,glob)**/go.sum",
        ":(exclude,glob)**/MODULE.bazel.lock", ":(exclude,glob)**/*.gen.ts",
        ":(exclude)services/tadoku-api/spec/openapi.yaml", ":(exclude)frontend/apps/webv3/src/lib/iso639-3.ts"]
CHUNK = 300_000  # bytes of diff per model call
PROMPT = """You review a pull request of the Tadoku monorepo against the rules below. The repository is your working
directory at the pull request's state; read files when the diff alone does not settle a rule.

Most pull requests break none of these rules. Report a finding only when an added or changed line (or the
description, for rules about the description) plainly does what a rule forbids or omits what a rule requires, so
that a reviewer would block the merge for it. Each rule means exactly what it says: do not stretch it to related
advice, and do not report missing tests, cases or explanations unless the rule itself requires them. Unchanged
context, removed lines, generated code and code that predates the change are not findings. When unsure, do not
report.

For each finding give the rule's first ID, the file and line in the new version (file "description" and line 0 for
the description), the offending line quoted exactly, and one sentence on how it breaks the rule. Return
{"findings": []} when nothing breaks a rule.

<rules>
RULES</rules>

<description>
DESCRIPTION</description>

<diff>
DIFF</diff>
"""


def git(*args, env=None):
    return subprocess.run(["git", *args], check=True, capture_output=True, text=True, env=env).stdout


def snapshot(base):
    """The working tree (tracked, untracked, not ignored) as a tree object, and its diff from base."""
    with tempfile.TemporaryDirectory() as work:
        env = os.environ | {"GIT_INDEX_FILE": os.path.join(work, "index")}
        git("read-tree", "HEAD", env=env)
        git("add", "-A", env=env)
        tree = git("write-tree", env=env).strip()
    diff = git("diff", "--no-color", "--no-ext-diff", "-U8", base, tree, "--", ".", *SKIP)
    return tree, diff


def chunks(diff):
    """The diff split at file boundaries into pieces of at most CHUNK bytes (a single larger file stays whole)."""
    pieces = [""]
    for part in re.split(r"(?m)^(?=diff --git )", diff):
        if pieces[-1] and len(pieces[-1]) + len(part) > CHUNK:
            pieces.append("")
        pieces[-1] += part
    return [piece for piece in pieces if piece.strip()]


def schema(ids):
    finding = {"type": "object", "additionalProperties": False, "required": ["rule", "file", "line", "quote", "problem"],
               "properties": {"rule": {"type": "string", "enum": ids}, "file": {"type": "string"},
                              "line": {"type": "integer"}, "quote": {"type": "string"}, "problem": {"type": "string"}}}
    return {"type": "object", "additionalProperties": False, "required": ["findings"],
            "properties": {"findings": {"type": "array", "items": finding}}}


def ask(cli, prompt, shape):
    """The model's findings, or None when the CLI fails or answers without the schema."""
    with tempfile.TemporaryDirectory() as work:
        if cli == "codex":
            Path(work, "schema.json").write_text(json.dumps(shape))
            command = CODEX + ["-C", os.getcwd(), "--output-schema", f"{work}/schema.json", "-o", f"{work}/out", "-"]
        else:
            command = CLAUDE + ["--json-schema", json.dumps(shape)]
        result = subprocess.run(command, input=prompt, capture_output=True, text=True)
        try:
            if cli == "codex":
                answer = json.loads(Path(work, "out").read_text())
            else:
                reply = json.loads(result.stdout)
                answer = None if reply.get("is_error") else reply.get("structured_output")
            findings = answer["findings"]
            if result.returncode == 0 and all(f["rule"] in shape["properties"]["findings"]["items"]["properties"]
                                              ["rule"]["enum"] for f in findings):
                return findings
        except (OSError, ValueError, KeyError, TypeError):
            pass
    print(f"review: {cli} gave no usable answer (exit {result.returncode}): "
          f"{(result.stderr or result.stdout).strip()[-300:]}", file=sys.stderr)
    return None


def main():
    os.chdir(git("rev-parse", "--show-toplevel").strip())
    base = sys.argv[1] if len(sys.argv) > 1 else git("merge-base", "origin/main", "HEAD").strip()
    rules = Path(RULES).read_bytes()
    ids = re.findall(r"(?m)^- ([a-z0-9]+-\d+)", rules.decode())
    tree, diff = snapshot(base)
    title, body = os.environ.get("PR_TITLE"), os.environ.get("PR_BODY")
    description = f"{title or ''}\n\n{body or ''}" if title or body else git("log", "--format=%B", f"{base}..HEAD")
    prompts = [PROMPT.replace("RULES", rules.decode()).replace("DESCRIPTION", description).replace("DIFF", piece)
               for piece in chunks(diff)]
    stamp = f"Review-Stamp: rules={hashlib.sha256(rules).hexdigest()} tree={tree}"
    cache = Path(git("rev-parse", "--git-common-dir").strip(), "tadoku-review")
    key = hashlib.sha256("\0".join([*prompts, *CODEX, *CLAUDE]).encode()).hexdigest()
    if (cache / key).exists():
        print(f"review: passed before for this tree and description\n{stamp}")
        return 0
    for cli in (cli for cli in ("codex", "claude") if shutil.which(cli)):
        findings = []
        for prompt in prompts:
            answer = ask(cli, prompt, schema(ids))
            if answer is None:
                break
            findings += answer
        else:
            for f in findings:
                print(f"review: {f['rule']} {f['file']}:{f['line']}: {f['problem']} (see {RULES})")
            if findings:
                return 1
            cache.mkdir(exist_ok=True)
            (cache / key).touch()
            print(f"review: {cli} found no rule violations\n{stamp}")
            return 0
    print("review: skipped: no usable codex or claude CLI, so there is no Review-Stamp; install and log in to one "
          "and rerun tools/check", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
