#!/usr/bin/env python3
"""Usage: tools/review/review.py [base]

Reviews the changes since base (default: the merge-base with origin/main), including uncommitted and untracked
files, against tools/review/rules.md with a local model: codex exec, else claude -p. tools/check runs it last.
The description it checks is PR_TITLE and PR_BODY when set, else the commit messages since base, with a warning:
the rules about the pull request description apply to the body.

Two runs review each change in parallel; a violation both report fails with its rule ID, file and line, and a
finding only one reports is printed as unconfirmed. A passing review prints the line the pull request body needs:
  Review-Stamp: rules=<sha256 of tools/review/rules.md> tree=<the reviewed tree>
only when base is the merge-base with origin/main. The stamp names the tree of the working copy, untracked files
included, so commit exactly that as the pull request head.
Without a usable model it warns and prints no stamp, so the pull request body check fails until someone reviews.
A passing review is cached per prompt, so rerunning on an unchanged tree costs no model call. A model call that
takes longer than TADOKU_REVIEW_TIMEOUT seconds (default 900) counts as no answer.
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
from concurrent.futures import ThreadPoolExecutor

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

Most pull requests break none of these rules. Report a finding only when an added or changed line (a removed line,
for rules about removing something; the description, for rules about the description) plainly does what a rule
forbids or omits what a rule requires, so that a reviewer would block the merge for it. Each rule means exactly
what it says: do not stretch it to related advice, and do not report missing tests, cases or explanations unless
the rule itself requires them. Unchanged context, generated code and code that predates the change are not
findings. When unsure, do not report.

For each finding give the rule's first ID, the file and line in the new version (in the old version for a removed
line; file "description" and line 0 for the description), the offending line quoted exactly, and one sentence on
how it breaks the rule. Return {"findings": []} when nothing breaks a rule.
CONTEXT"""
CONTEXT = """
<rules>
RULES</rules>

<description>
DESCRIPTION</description>

<diff>
DIFF</diff>
"""


def git(*args, env=None):
    return subprocess.run(["git", *args], check=True, capture_output=True, text=True, errors="replace", env=env).stdout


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
    finding = {"type": "object", "additionalProperties": False,
               "required": ["rule", "file", "line", "quote", "problem"],
               "properties": {"rule": {"type": "string", "enum": ids}, "file": {"type": "string"},
                              "line": {"type": "integer"}, "quote": {"type": "string"},
                              "problem": {"type": "string"}}}
    return {"type": "object", "additionalProperties": False, "required": ["findings"],
            "properties": {"findings": {"type": "array", "items": finding}}}


def fill(template, values):
    """Fills the upper-case placeholders in one pass, so placeholder words inside the values stay literal."""
    return re.sub("|".join(values), lambda match: values[match[0]], template)


def review(cli, context, ids):
    """Findings that two independent runs both report (same rule and file); None when the CLI gives no usable answer.
    A false alarm rarely repeats, a real violation does."""
    shape = schema(ids)
    with ThreadPoolExecutor() as pool:
        answers = list(pool.map(lambda _: ask(cli, fill(PROMPT, {"CONTEXT": context}), shape), range(2)))
    fields = {"rule": str, "file": str, "line": int, "quote": str, "problem": str}
    if None in answers or not all(isinstance(f, dict) and all(isinstance(f.get(k), v) for k, v in fields.items())
                                  and f["rule"] in ids for answer in answers for f in answer["findings"]):
        return None
    def key(finding):
        return finding["rule"], os.path.normpath(finding["file"])

    first, second = ({key(f) for f in answer["findings"]} for answer in answers)
    confirmed = first & second
    for finding in answers[0]["findings"] + answers[1]["findings"]:
        if key(finding) not in confirmed:
            print(f"review: unconfirmed {finding['rule']} {finding['file']}:{finding['line']}: {finding['problem']}",
                  file=sys.stderr)
    return [f for f in answers[0]["findings"] if key(f) in confirmed]


def ask(cli, prompt, shape):
    """The model's answer in the shape of the JSON schema, or None when the CLI fails or answers without it."""
    with tempfile.TemporaryDirectory() as work:
        if cli == "codex":
            Path(work, "schema.json").write_text(json.dumps(shape))
            command = CODEX + ["-C", os.getcwd(), "--output-schema", f"{work}/schema.json", "-o", f"{work}/out", "-"]
        else:
            command = CLAUDE + ["--json-schema", json.dumps(shape)]
        try:
            result = subprocess.run(command, input=prompt, capture_output=True, text=True,
                                    timeout=int(os.environ.get("TADOKU_REVIEW_TIMEOUT", "900")))
        except subprocess.TimeoutExpired:
            print(f"review: {cli} gave no answer in time", file=sys.stderr)
            return None
        try:
            if cli == "codex":
                answer = json.loads(Path(work, "out").read_text())
            else:
                reply = json.loads(result.stdout)
                answer = None if reply.get("is_error") else reply.get("structured_output")
            if result.returncode == 0 and isinstance(answer[next(iter(shape["properties"]))], list):
                return answer
        except (OSError, ValueError, KeyError, TypeError):
            pass
    print(f"review: {cli} gave no usable answer (exit {result.returncode}): "
          f"{(result.stderr or result.stdout).strip()[-300:]}", file=sys.stderr)
    return None


def main():
    os.chdir(git("rev-parse", "--show-toplevel").strip())
    merge_base = subprocess.run(["git", "merge-base", "origin/main", "HEAD"], capture_output=True,
                                text=True).stdout.strip()
    base = git("rev-parse", (sys.argv[1] if len(sys.argv) > 1 else merge_base or "HEAD") + "^{commit}").strip()
    rules = Path(RULES).read_bytes()
    ids = re.findall(r"(?m)^- ([a-z0-9]+-\d+)", rules.decode())
    tree, diff = snapshot(base)
    title, body = os.environ.get("PR_TITLE"), os.environ.get("PR_BODY")
    description = f"{title or ''}\n\n{body or ''}" if title or body else git("log", "--format=%B", f"{base}..HEAD")
    if not body:
        checked = "only the title" if title else "the commit messages"
        print(f"review: PR_BODY is unset, so the description rules check {checked}; set PR_TITLE and PR_BODY to the "
              "pull request's title and body", file=sys.stderr)
    # An empty diff still has a description to review.
    contexts = [fill(CONTEXT, {"RULES": rules.decode(), "DESCRIPTION": description, "DIFF": piece})
                for piece in chunks(diff) or [""]]
    stamp = (f"Review-Stamp: rules={hashlib.sha256(rules).hexdigest()} tree={tree}" if base == merge_base else
             "review: the base is not the merge-base with origin/main, so the review may miss changes and prints no "
             "stamp")
    cache = Path(git("rev-parse", "--git-common-dir").strip(), "tadoku-review")
    # The tree is in the key because the model may read files beyond the diff.
    key = hashlib.sha256("\0".join([tree, PROMPT, *contexts, *CODEX, *CLAUDE]).encode()).hexdigest()
    if (cache / key).exists():
        print(f"review: passed before for this tree and description\n{stamp}")
        return 0
    for cli in (cli for cli in ("codex", "claude") if shutil.which(cli)):
        for context in contexts:
            findings = review(cli, context, ids)
            if findings is None:
                break
            if findings:  # fail now: a later chunk without an answer must not turn this into a skip or a pass
                for f in findings:
                    print(f"review: {f['rule']} {f['file']}:{f['line']}: {f['problem']} (see {RULES})")
                return 1
        else:
            cache.mkdir(exist_ok=True)
            (cache / key).touch()
            print(f"review: {cli} found no rule violations\n{stamp}")
            return 0
    print("review: skipped: no usable codex or claude CLI, so there is no Review-Stamp; install and log in to one "
          "and rerun tools/check", file=sys.stderr)
    return 0

if __name__ == "__main__":
    sys.exit(main())
