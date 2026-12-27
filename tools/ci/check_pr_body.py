#!/usr/bin/env python3
"""Usage: PR_TITLE=... PR_BODY=... tools/ci/check_pr_body.py <base> <merge> <head>
       PR_TITLE=... PR_BODY=... tools/ci/check_pr_body.py --local [base]

Checks a pull request's title and body against its diff (base..merge) and its head commit:
- The title is a conventional commit, type(scope): subject, whose comma-separated scopes cover every changed
  area. A scope names an app or package under frontend/, a service under services/, a Tadoku API feature or
  package, or one of SCOPES. docs/, .agents/, AGENTS.md, generated code and lock files fit any scope.
- With tools/review/rules.md at the head, the body carries the line tools/check prints after the local review:
  Review-Stamp: rules=<sha256 of tools/review/rules.md> tree=<the head's tree>.
- A rewritten HTTP golden (golden.http or verify.json under e2e/testdata) has its case directory, such as
  Logs/created, named under "## Golden changes" with the intended contract change.
- A deleted job payload golden (domain/jobs/testdata/<type>.json) retires that type: "## Retire check" holds
  the passing output of tadoku-worker retire-check --type <type>.
- A change to .depolicy.yaml or a BUILD visibility line has an "## Import boundaries" section that explains
  the new dependency direction.
- A runtime change (services/, frontend apps and UI packages; not tests, docs or BUILD files) has a
  "## Verification" section naming the tested commit in backticks, with one line or table row per check and its
  result. Runtime files may not change after the tested commit. A frontend change (an app or paper-ui) that
  adds or modifies a file (except standalone Paper token comments) needs
  the full block of .agents/skills/verify-tadoku/references/pr-evidence.md instead: a Check | Result | Proof table,
  a "> [!WARNING]" coverage-limits alert, the branch URLs it used (*.tadoku.lab or *.preview.tadoku.app, never
  localhost) and at least two GitHub attachments, its states before and after.

--local compares the working tree, including untracked files, with the merge base of HEAD and the given
base (default: origin/main). It ignores the Review-Stamp entirely. CI rejects a missing or stale stamp.
"""

import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from urllib.parse import urlparse

TYPES = "build|chore|ci|docs|feat|fix|perf|refactor|revert|style|test"
TADOKU_API = ["services/tadoku-api/", "frontend/packages/api-client/", ".depolicy.yaml"]
SCOPES = {
    "deps": [""], "repo": [""],
    "frontend": ["frontend/"], "docs": ["docs/"], "tools": ["tools/"], "scripts": ["scripts/"], "k8s": ["k8s/"],
    "ci": [".github/", "tools/", "scripts/"], "paper": ["frontend/packages/paper-ui/", "frontend/apps/paper-styleguide/"], "dev": [".dev/", "k8s/dev/", "scripts/dev/"],
    "agents": [".agents/", ".claude/", "AGENTS.md", "CLAUDE.md"],
    "tla": TADOKU_API, "sqlc": TADOKU_API + ["scripts/generate-sqlc.sh"],
    "config": TADOKU_API + ["tools/ci/configcontract/"],
}
ANYWHERE = re.compile(r"^(docs/|\.agents/|AGENTS\.md$|go\.mod$|MODULE\.bazel$|\.gitattributes$|frontend/package\.json$)"
                      r"|/generated/|(^|/)(pnpm-lock\.yaml|go\.sum|MODULE\.bazel\.lock)$")
RULES = "tools/review/rules.md"
PAYLOAD = re.compile(r"^services/tadoku-api/domain/jobs/testdata/(.+)\.json$")
GOLDEN = re.compile(r"^services/tadoku-api/e2e/testdata/(.+)/(golden\.http|verify\.json)$")
RUNTIME = re.compile(r"^(services/|frontend/apps/|frontend/packages/(api-client|paper-ui)/)")
NOT_RUNTIME = re.compile(r"(_test\.go|\.(test|spec|stories)\.[cm]?[jt]sx?|\.md|\.tla|\.cfg|(^|/)BUILD\.bazel)$"
                         r"|/(e2e|testdata|tests?|__tests__)/")
UI = re.compile(r"^frontend/(apps/|packages/paper-ui/)")
BRANCH_HOSTS = (".tadoku.lab", ".preview.tadoku.app")
BOUNDARY = re.compile(r"visibility\s*=\s*(?:\[[^\]]*\]|[^,\n)\[+]+)(?:\s*\+\s*(?:\[[^\]]*\]|[^,\n)\[+]+))*"
                      r"|package_group\((?:[^()]|\([^()]*\))*\)")
EVIDENCE = ".agents/skills/verify-tadoku/references/pr-evidence.md"


def git(*args, check=True):
    result = subprocess.run(["git", *args], capture_output=True, text=True)
    if check and result.returncode:
        sys.exit(f"git {' '.join(args)}: {result.stderr.strip()}")
    return result


def names(command, *args):
    """The paths a git diff or log --name-only lists, NUL-delimited so git does not quote unusual names, and with
    renames split so the old path counts too."""
    return [name.strip("\n") for name in git(command, "-z", "--no-renames", *args).stdout.split("\0")
            if name.strip("\n")]


def section(body, heading):
    """Returns the text under "## heading" up to the next "## " heading, or None."""
    match = re.search(rf"^##\s+{re.escape(heading)}\s*$(.*?)(?=^##\s|\Z)", body, re.M | re.S)
    return match.group(1) if match else None


def scope_paths(scope, head):
    if scope in SCOPES:
        return SCOPES[scope]
    if scope == "tadoku-api" or any(exists(head, f"services/tadoku-api/{parent}/{scope}") for parent in
                                    ("features", "app", "infra", "internal", "cmd", "transport", "domain")):
        return TADOKU_API
    for parent in ("frontend/apps", "frontend/packages", "services"):
        if exists(head, f"{parent}/{scope}"):
            return [f"{parent}/{scope}/"]
    return ["docs/"] if exists(head, f"docs/docs/{scope}") else None


def exists(head, path):
    return git("cat-file", "-e", f"{head}:{path}", check=False).returncode == 0


def check_title(title, changed, head):
    title = (re.fullmatch(r'Revert "(.+)"', title) or [title, title])[1]
    match = re.fullmatch(rf"(?:{TYPES})\(([a-z0-9-]+(?:,\s*[a-z0-9-]+)*)\)!?: \S.*", title)
    if not match:
        return [f"Title '{title}' is not a conventional commit, type(scope): subject, with type one of "
                f"{TYPES.replace('|', ', ')}. Name the area the pull request changes in the scope."]
    allowed, errors = [], []
    for scope in re.split(r",\s*", match.group(1)):
        paths = scope_paths(scope, head)
        if paths is None:
            errors.append(f"Title scope '{scope}' names no frontend app or package, service, Tadoku API package "
                          f"or known scope ({', '.join(sorted(SCOPES))}).")
        allowed += paths or []
    outside = [path for path in changed if not ANYWHERE.search(path) and not any(path.startswith(p) for p in allowed)]
    if outside and not errors:
        errors.append("Keep a pull request to one coherent area: these files are outside the title's scopes. Split "
                      "them into another pull request, or name their area too, as in fix(webv3,paper-ui): ...:\n  "
                      + "\n  ".join(outside))
    return errors


def check_stamp(body, head):
    if not exists(head, RULES):
        print(f"No {RULES} at the head; the review stamp is not required.")
        return []
    rules = hashlib.sha256(subprocess.run(["git", "show", f"{head}:{RULES}"], capture_output=True, check=True).stdout
                           ).hexdigest()
    tree = git("rev-parse", f"{head}^{{tree}}").stdout.strip()
    stamp = re.search(r"^Review-Stamp: rules=(\S+) tree=(\S+)\s*$", body, re.M)
    if not stamp:
        return ["The body has no Review-Stamp line. Run tools/check on the head commit and paste the stamp it prints."]
    errors = []
    if stamp.group(1) != rules:
        errors.append(f"Review-Stamp names rules={stamp.group(1)}, but {RULES} at the head hashes to {rules}. "
                      "Run tools/check again and paste the new stamp.")
    if stamp.group(2) != tree:
        errors.append(f"Review-Stamp names tree={stamp.group(2)}, but the head's tree is {tree}: the review "
                      "predates the latest commit. Run tools/check again and paste the new stamp.")
    return errors


def check_goldens(body, base, merge):
    rewritten = sorted({m.group(1) for path in names("diff", "--name-only", "--diff-filter=M", base, merge)
                        if (m := GOLDEN.match(path))})
    if not rewritten:
        return []
    explained = section(body, "Golden changes") or ""
    missing = [case for case in rewritten if not re.search(
        rf"(?<![\w/-]){re.escape(case)}(?![\w/-])|e2e/testdata/{re.escape(case)}/", explained)]
    if not missing:
        return []
    return ["Review each rewritten HTTP golden and its full diff, then name its case directory under "
            "\"## Golden changes\" with the contract change it makes intentionally:\n  " + "\n  ".join(missing)]


def check_retirements(body, base, merge):
    retired = sorted({m.group(1) for path in names("diff", "--name-only", "--diff-filter=D", base, merge)
                      if (m := PAYLOAD.match(path))})
    output = section(body, "Retire check") or ""
    missing = [typ for typ in retired if not re.search(
        rf"^\s*{re.escape(typ)} is drained in every tenant and every replayable failure is decided\s*$", output, re.M)]
    if not missing:
        return []
    return ["Deleting a job payload golden retires its type. Run tadoku-worker retire-check --type <type> in the "
            "production worker and paste its passing output under \"## Retire check\":\n  " + "\n  ".join(missing)]


def check_boundaries(body, base, merge, changed):
    def declarations(revision, path):
        """Each visibility or package_group declaration with the kind and name of the rule that owns it."""
        text = git("show", f"{revision}:{path}", check=False).stdout
        calls = [match.start() for match in re.finditer(r"^\w+\(", text, re.M)]
        owned = []
        for match in BOUNDARY.finditer(text):
            start = max((call for call in calls if call <= match.start()), default=0)
            end = min((call for call in calls if call > start), default=len(text))
            name = re.search(r'\bname\s*=\s*"([^"]*)"', text[start:end])
            owned.append((re.match(r"\w*", text[start:])[0], name[1] if name else "", " ".join(match[0].split())))
        return sorted(owned)

    builds = [path for path in changed if re.search(r"(^|/)BUILD(\.bazel)?$", path)]
    visibility = any(declarations(base, path) != declarations(merge, path) for path in builds)
    if not (visibility or ".depolicy.yaml" in changed) or (section(body, "Import boundaries") or "").strip():
        return []
    return ["This pull request changes .depolicy.yaml or a BUILD visibility. Add an \"## Import boundaries\" "
            "section that explains the new dependency direction and why the boundary changes."]


def fetched(commit):
    if not exists(commit, ""):
        git("fetch", "--quiet", "--depth=1", "origin", commit)
    return True


def runtime_changes(tokens, command, *args):
    """Read each pair of blobs separately, so a later comment cannot hide an earlier code edit."""
    fields = git(command, "--raw", "-z", "--no-renames", "--no-abbrev", *args).stdout.split("\0")
    paths, paper = [], []
    for info, path in zip(fields[::2], fields[1::2]):
        if not RUNTIME.match(path) or NOT_RUNTIME.search(path):
            continue
        old, new, before, after, status = info.split()
        if path in tokens and status == "M" and old == ":100644" and new == "100644":
            paper.append([path, before, after])
        else:
            paths.append(path)
    if paper:
        result = subprocess.run(["node", Path(__file__).with_name("paper_comments.mjs")],
                                input=json.dumps(paper), text=True, stdout=subprocess.PIPE, check=True)
        paths.extend(json.loads(result.stdout))
    return paths


def changed_after(tested, base, head, commits, tokens):
    """Paths the pull request's own non-merge commits after tested change; base changes merged in do not count."""
    if not os.environ.get("PR_COMMITS"):
        return runtime_changes(tokens, "log", "--no-merges", "--format=", head, f"^{tested}", f"^{base}")
    paths = []
    for commit in commits[commits.index(tested) + 1:]:  # the API lists them oldest first
        parents = re.findall(r"^parent (\w+)", fetched(commit) and git("cat-file", "-p", commit).stdout, re.M)
        if len(parents) == 1 and fetched(parents[0]):  # the raw object names its parent even in a shallow clone
            paths += runtime_changes(tokens, "diff", parents[0], commit)
    return paths


def host(url):
    try:
        return (urlparse(url).hostname or "").rstrip(".,;:!?")
    except ValueError:
        return ""


def local(name):
    try:
        return ipaddress.ip_address(name).is_loopback or ipaddress.ip_address(name).is_unspecified
    except ValueError:
        return name == "localhost" or name.endswith(".localhost")


def names_check(line):
    """Whether a Verification list item or table row says more than which commit was tested."""
    return bool(re.sub(r"(?i)\b(?:[0-9a-f]{7,40}|tested|commit|sha|head|ran|on|at|the|of)\b|[\W_]+", "", line))


def check_verification(body, base, merge, head, changed):
    # Comments in catalog examples are displayed as source. Only inspect token files in the final diff,
    # the same paths that trigger the parser install in verify-pr-body.yaml.
    tokens = {path for path in changed if path.startswith("frontend/packages/paper-ui/src/tokens/") and path.endswith(".ts")}
    runtime = runtime_changes(tokens, "diff", base, merge)
    if not runtime:
        return []
    # Deleted code cannot be shown on a branch, so a frontend change that only deletes needs the plain lines.
    deleted = set(names("diff", "--name-only", "--diff-filter=D", base, merge))
    frontend = any(UI.match(path) and path not in deleted for path in runtime)
    proof = section(body, "Verification")
    if proof is None:
        if not frontend:
            return [f"Runtime files changed ({runtime[0]}...), so the body needs a \"## Verification\" section with the "
                    "tested commit in backticks and one line per check with its result."]
        return [f"Frontend runtime files changed ({next(p for p in runtime if UI.match(p))}...), so the body needs the "
                f"\"## Verification\" block that {EVIDENCE} describes: the tested commit, a Check | Result | Proof "
                "table with the user action, visible result, persisted effect and the empty, failure or permission "
                "state, a \"> [!WARNING]\" coverage-limits alert, and the branch URLs it used."]
    errors = []
    table = re.search(r"^\|\s*Check\s*\|\s*Result\s*\|\s*Proof\s*\|.*\n\|[\s:|-]+\|\s*\n((?:\|.*\n?)+)", proof, re.M)
    rows = [[cell.strip() for cell in row.strip().strip("|").split("|")] for row in (table[1] if table else "").splitlines()]
    filled = bool(rows) and all(len(row) >= 3 and all(row[:3]) for row in rows)
    if not frontend:
        # A table is a delimiter row, outer pipes optional, then lines with a pipe that are not list items.
        tables = re.findall(r"^\|?[ \t:-]*-[ \t:-]*(?:\|[ \t:-]*)+\n"
                            r"((?:(?![ \t]*(?:[-*+]|\d+[.)])[ \t]).*\|.*\n?)+)", proof, re.M)
        lines = re.findall(r"^\s*(?:[-*]|\d+\.)\s+\S.*", proof, re.M) + [
            row for block in tables for row in block.splitlines()]
        if not any(map(names_check, lines)):
            errors.append("## Verification needs one line per check with its result, such as "
                          "- `bazel test //services/tadoku-api/...`: passed.")
    elif not filled:
        errors.append("## Verification needs a | Check | Result | Proof | table, one filled row per check, failures "
                      "and skips included.")
    hosts = {host(url) for url in re.findall(r"https?://(?:\[[^\]\s]*\])?[^\s)<>\]\"'`]*", proof)}
    if frontend and not re.search(r"^> \[!WARNING\]\s*\n>.*\S", proof, re.M):
        errors.append("## Verification needs a \"> [!WARNING]\" alert naming what was not verified (or none).")
    if frontend and (not any(host.endswith(BRANCH_HOSTS) for host in hosts) or any(map(local, hosts))):
        errors.append("## Verification must link the branch URLs it used (*.tadoku.lab or *.preview.tadoku.app) "
                      "and no localhost URL: verify through dev url with the real login, gateway and API, no mocks.")
    named = re.findall(r"`([0-9a-f]{7,40})`", proof)
    commits = (os.environ.get("PR_COMMITS") or git("rev-list", f"{base}..{head}").stdout).split()
    tested = next((name for name in named + re.findall(r"\b[0-9a-f]{7,40}\b", proof)
                   if any(commit.startswith(name) for commit in commits)), named[0] if named else None)
    if not tested:
        errors.append("## Verification names no tested commit; put its SHA in backticks.")
    else:
        matches = [commit for commit in commits if commit.startswith(tested)]
        sha = matches[0] if len(matches) == 1 else tested
        if len(matches) != 1:
            errors.append(f"## Verification names {sha}, which is not a commit of this pull request.")
        else:
            later = sorted(set(changed_after(sha, base, head, commits, tokens)))
            if later:
                errors.append(f"Runtime files changed after the tested commit {sha}: rerun the verification on the "
                              "head and update the block:\n  " + "\n  ".join(later))
    if frontend:
        shots = set(re.findall(r"https://github\.com/user-attachments/assets/[\w-]+", proof))
        if len(shots) < 2:
            errors.append("Frontend runtime files changed: attach the changed states before and after (at least two "
                          "attachments) with gh pr edit <number> --attach, as the evidence reference describes.")
    return errors


def working_tree():
    """A commit of the working tree, untracked files included, on top of HEAD that no branch names."""
    with tempfile.TemporaryDirectory() as work:
        os.environ["GIT_INDEX_FILE"] = os.path.join(work, "index")
        git("read-tree", "HEAD")
        git("add", "-A")
        tree = git("write-tree").stdout.strip()
        del os.environ["GIT_INDEX_FILE"]
    return git("-c", "user.name=local", "-c", "user.email=local@example.invalid", "commit-tree", tree, "-p", "HEAD",
               "-m", "working tree").stdout.strip()


def main():
    local_run = sys.argv[1] == "--local"
    if local_run:
        os.environ.pop("PR_COMMITS", None)  # it would leave out the working tree's commit
        base = git("merge-base", sys.argv[2] if len(sys.argv) > 2 else "origin/main", "HEAD").stdout.strip()
        merge = head = working_tree()
    else:
        base, merge, head = sys.argv[1:4]
    title, body = os.environ.get("PR_TITLE", ""), os.environ.get("PR_BODY", "").replace("\r\n", "\n")
    body = re.sub(r"<!--.*?(?:-->|\Z)", "", body, flags=re.S)  # GitHub does not show HTML comments
    changed = names("diff", "--name-only", base, merge)
    errors = (check_title(title, changed, head) + ([] if local_run else check_stamp(body, head))
              + check_goldens(body, base, merge)
              + check_retirements(body, base, merge)
              + check_boundaries(body, base, merge, changed) + check_verification(body, base, merge, head, changed))
    for error in errors:
        print(f"::error::{error}")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
