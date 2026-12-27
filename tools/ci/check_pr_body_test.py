#!/usr/bin/env python3
"""Runs tools/ci/check_pr_body.py against throwaway repositories: one violating and one allowed case per rule."""

import hashlib
import os
import subprocess
import sys
import tempfile

import check_pr_body_harness as harness
from check_pr_body_harness import BASE_FILES, RULES, SCRIPT, SHOT, case, commit, git, verification

docs = {"docs/docs/page.md": "# Changed\n"}
go = {"services/tadoku-api/features/logs/service.go": "package logs\n\nfunc F() {}\n"}

# Title: a conventional commit whose scopes cover every changed area.
case("docs-only change in any scope", "pass", docs, title="docs(tadoku-api): x")
case("title without a scope", "fail", docs, title="docs: x", message="type(scope): subject")
case("unknown scope", "fail", docs, title="fix(nonsense): x", message="nonsense")
case("feature scope covers its service", "pass", {"services/tadoku-api/features/logs/a_test.go": "package logs\n"},
     title="test(logs): x")
case("change outside the title's scope", "fail", {"frontend/apps/webv3/src/page.tsx": "export const a = 1\n",
                                                  "tools/ci/x.sh": "false\n"},
     title="fix(webv3): x", body=lambda sha: verification(sha, shots=2), message="tools/ci/x.sh")
case("every area named", "pass", {"frontend/apps/webv3/src/page.tsx": "export const a = 1\n", "tools/ci/x.sh": "false\n"},
     title="fix(webv3,ci): x", body=lambda sha: verification(sha, shots=2))
case("repo scope covers everything", "pass", {"tools/ci/x.sh": "false\n", "frontend/packages/lint/plugin.mjs": "x\n"},
     title="chore(repo): x")

case("GitHub revert title", "pass", docs, title='Revert "docs(tadoku-api): x"')
case("revert of an invalid title", "fail", docs, title='Revert "x"', message="type(scope): subject")

# Review stamp: inert without the rules file, then required and matched to the head.
case("no rules file, no stamp", "pass", docs)
rules = {RULES: "- api1-1: rule\n"}
case("rules file but no stamp", "fail", docs, before=rules, message="Review-Stamp")


def stamp(repo_rules, tree_of):
    return lambda _sha: f"Review-Stamp: rules={hashlib.sha256(repo_rules.encode()).hexdigest()} tree={tree_of}\n"


# {tree} is the evidence commit's tree; a later commit makes it stale.
case("stamp matches the head", "pass", docs, before=rules, body=stamp(rules[RULES], "{tree}"))
case("stamp of an older tree", "fail", docs, before=rules, body=stamp(rules[RULES], "{tree}"),
     after={"docs/docs/other.md": "# Other\n"}, message="tree")
case("CRLF rules file hashed as bytes", "pass", docs, before={RULES: "- a\r\n"}, body=stamp("- a\r\n", "{tree}"))
case("stamp of an older rules file", "fail", docs, before=rules, body=stamp("- old\n", "0" * 40), message="rules")

# Golden changes: each rewritten golden's case directory is named under "## Golden changes".
golden = {"services/tadoku-api/e2e/testdata/Logs/created/golden.http": "HTTP/1.1 200\n"}
case("rewritten golden without explanation", "fail", golden, title="test(tadoku-api): x", message="Logs/created")
case("rewritten golden explained", "pass", golden, title="test(tadoku-api): x",
     body="## Golden changes\n\n- Logs/created: creating a log now returns 200.\n")
case("golden named by its full path", "pass", golden, title="test(tadoku-api): x",
     body="## Golden changes\n\n- `services/tadoku-api/e2e/testdata/Logs/created/golden.http`: now 200.\n")
case("golden named outside the section", "fail", golden, title="test(tadoku-api): x",
     body="Logs/created changed.\n\n## Golden changes\n\n- none\n", message="Logs/created")
both = golden | {"services/tadoku-api/e2e/testdata/Logs/created_twice/golden.http": "HTTP/1.1 200\n"}
case("golden named only as a prefix of another", "fail", both, title="test(tadoku-api): x",
     body="## Golden changes\n\n- Logs/created_twice: now 200.\n", message="Logs/created\n")
case("new golden needs no explanation", "pass", {"services/tadoku-api/e2e/testdata/Logs/new/golden.http": "HTTP/1.1 200\n"},
     title="test(tadoku-api): x")

# Retire check: deleting a job payload golden retires its type, so "## Retire check" holds its passing output.
retired = {"services/tadoku-api/domain/jobs/testdata/a.v1.json": None}
passed = "a.v1 is drained in every tenant and every replayable failure is decided"
case("retired job type without retire-check output", "fail", retired, title="test(tadoku-api): x", message="a.v1")
case("retired job type with retire-check output", "pass", retired, title="test(tadoku-api): x",
     body=f"## Retire check\n\n```\n$ tadoku-worker retire-check --type a.v1\n{passed}\n```\n")
case("retire-check output outside the section", "fail", retired, title="test(tadoku-api): x",
     body=f"{passed}\n\n## Retire check\n\nsee above\n", message="a.v1")
case("retire-check output for another type", "fail", retired, title="test(tadoku-api): x",
     body="## Retire check\n\nb.a.v1 is drained in every tenant and every replayable failure is decided\n",
     message="a.v1")

# Import boundaries: a .depolicy.yaml or visibility change needs an "## Import boundaries" section.
visibility = {"services/tadoku-api/features/logs/BUILD.bazel":
              'go_library(\n    visibility = ["//services/tadoku-api:__subpackages__"],\n)\n'}
case("visibility change without explanation", "fail", visibility, title="build(tadoku-api): x",
     message="## Import boundaries")
case("visibility change explained", "pass", visibility, title="build(tadoku-api): x",
     body="## Import boundaries\n\nlogs is now visible to the whole service because the worker reads it.\n")
case("depolicy change without explanation", "fail", {".depolicy.yaml": "policies: [x]\n"}, title="build(repo): x",
     message="## Import boundaries")
case("one label changed in a multiline visibility list", "fail", {"services/tadoku-api/app/worker/BUILD.bazel":
     BASE_FILES["services/tadoku-api/app/worker/BUILD.bazel"].replace("cmd:__pkg__", "cmd/x:__pkg__")},
     title="build(tadoku-api): x", message="## Import boundaries")
case("package_group membership changed", "fail", {"services/tadoku-api/BUILD.bazel":
     BASE_FILES["services/tadoku-api/BUILD.bazel"].replace('"]', '", "//services/tadoku-api/cmd/..."]')},
     title="build(tadoku-api): x", message="## Import boundaries")
case("visibility swapped between two targets", "fail", {"services/tadoku-api/features/posts/BUILD.bazel":
     BASE_FILES["services/tadoku-api/features/posts/BUILD.bazel"].replace('"posts"', '"tmp"').replace('"drafts"', '"posts"')
     .replace('"tmp"', '"drafts"')}, title="build(tadoku-api): x", message="## Import boundaries")
case("visibility list extended with +", "fail", {"services/tadoku-api/features/logs/BUILD.bazel":
     BASE_FILES["services/tadoku-api/features/logs/BUILD.bazel"].replace('"]', '"] + ["//services/tadoku-api/cmd:__pkg__"]')},
     title="build(tadoku-api): x", message="## Import boundaries")
case("BUILD change without visibility", "pass",
     {"services/tadoku-api/features/logs/BUILD.bazel": BASE_FILES["services/tadoku-api/features/logs/BUILD.bazel"]
      + "# deps\n"}, title="build(tadoku-api): x")

# Runtime verification
web = {"frontend/apps/webv3/src/page.tsx": "export const a = 2\n"}


def checks(sha, lines="- `bazel test //services/tadoku-api/...`: passed\n"):
    return f"## Verification\n\nTested on `{sha}`.\n\n{lines}"


case("runtime change without verification", "fail", go, message="## Verification")
case("runtime change verified", "pass", go, body=verification)
case("backend change with its tested commit and check lines", "pass", go, body=checks)
case("backend change without check lines", "fail", go, body=lambda sha: checks(sha, ""), message="one line per check")
case("backend change with only its tested commit", "fail", go,
     body=lambda sha: f"## Verification\n\n- Tested commit: `{sha}`\n", message="one line per check")
case("non-ASCII frontend file needs the frontend evidence", "fail", {"frontend/apps/webv3/src/caf\u00e9.tsx": "x\n"},
     title="fix(repo): x", message="Check | Result | Proof")
case("non-ASCII frontend file is in its app's scope", "pass", {"frontend/apps/webv3/src/caf\u00e9.tsx": "x\n"},
     title="fix(webv3): x", body=lambda sha: verification(sha, shots=2))
case("runtime file with a space changed after the evidence", "fail", go, body=checks,
     after={"services/tadoku-api/features/logs/a b.go": "package logs\n"}, message="features/logs/a b.go")
case("backend change with only a tested-on bullet", "fail", go,
     body=lambda sha: f"## Verification\n\n- Tested on `{sha}`.\n", message="one line per check")
case("runtime file renamed to a test after the evidence", "fail", go, body=checks,
     after={"services/tadoku-api/features/logs/service.go": None,
            "services/tadoku-api/features/logs/service_test.go": go["services/tadoku-api/features/logs/service.go"]},
     message="features/logs/service.go")
case("runtime entry point renamed to a test", "fail",
     {"frontend/apps/webv3/src/page.tsx": None, "frontend/apps/webv3/src/page.test.tsx": "export {}\n"},
     title="fix(webv3): x", message="## Verification")
case("backend check line naming the tested commit", "pass", go,
     body=lambda sha: f"## Verification\n\n- `bazel test //x` on `{sha}`: passed\n")
case("backend table naming only the tested commit", "fail", go, message="one line per check",
     body=lambda sha: f"## Verification\n\n| Check | Result |\n| --- | --- |\n| Tested commit | `{sha}` |\n+ a | b\n")
case("backend checks run on localhost", "pass", go, body=lambda sha: checks(sha, "- curl http://localhost:8080/: 200\n"))
case("backend change with a bare SHA and a two-column table", "pass", go,
     body=lambda sha: f"## Verification\n\nRan on {sha[:9]}:\n\n| Check | Result |\n| --- | --- |\n| `bazel test //x` | pass |\n")
case("no outer pipes", "pass", go,
     body=lambda sha: f"## Verification\n\n`{sha}`\n\nCheck | Result\n--- | ---\n`bazel test //x` | pass\n")
case("bare hex that is not a pull request commit", "fail", go,
     body=lambda sha: checks(sha).replace(f"`{sha}`", "deadbeef1"), message="no tested commit")
case("frontend change with only check lines", "fail", web, title="fix(webv3): x", body=checks, message="Check | Result")
case("frontend change verified", "pass", web, title="fix(webv3): x", body=lambda sha: verification(sha, shots=2))
# Deleted code cannot be shown on a branch: a frontend change that only deletes needs the plain Verification lines.
gone = {"frontend/apps/webv3/src/page.tsx": None}
case("frontend deletion with check lines", "pass", gone, title="fix(frontend): x", body=checks)
case("frontend deletion without verification", "fail", gone, title="fix(webv3): x", message="## Verification")
case("frontend deletion without check lines", "fail", gone, title="fix(webv3): x",
     body=lambda sha: checks(sha, ""), message="one line per check")
case("frontend deletion and addition need the frontend evidence", "fail",
     gone | {"frontend/apps/webv3/src/other.tsx": "export {}\n"}, title="fix(webv3): x", body=checks,
     message="Check | Result")
case("paper-ui deletion with check lines", "pass", {"frontend/packages/paper-ui/src/button.tsx": None},
     title="fix(paper): x", body=checks)
case("test-only change needs no verification", "pass", {"services/tadoku-api/features/logs/a_test.go": "package logs\n"})
case("lint plugin change needs no verification", "pass", {"frontend/packages/lint/plugin.mjs": "x\n"},
     title="fix(lint): x")
case("verification without a results table", "fail", web, title="fix(webv3): x",
     body=lambda sha: verification(sha, shots=2).replace("| Check | Result | Proof |", "| A | B | C |"), message="Check | Result")
case("verification without coverage limits", "fail", web, title="fix(webv3): x",
     body=lambda sha: verification(sha, shots=2).replace("> [!WARNING]", ">"), message="[!WARNING]")
case("verification without a tested commit", "fail", go, body=lambda sha: verification("abc"), message="commit")
case("verification of an unknown commit", "fail", go, body=lambda sha: verification("0" * 40), message="0" * 40)
case("verification on localhost", "fail", web, title="fix(webv3): x", body=lambda sha: verification(sha, shots=2, host="http://localhost:3000/"),
     message="branch")
case("verification on IPv6 localhost", "fail", web, title="fix(webv3): x", body=lambda sha: verification(sha, shots=2, host="http://[::1]:3000/"),
     message="branch")
case("branch host ending a sentence", "pass", web, title="fix(webv3): x",
     body=lambda sha: verification(sha, shots=2, host="https://webv3-abcd1234.tadoku.lab."))
for local in ("http://localhost.", "http://localhost, then", "http://app.localhost:3000/", "http://127.0.0.2/"):
    case(f"also verified on {local}", "fail", web, title="fix(webv3): x",
         body=lambda sha, local=local: verification(sha, shots=2).replace("| Check |", f"Also {local}\n\n| Check |"),
         message="branch")
case("branch id before the tested commit", "pass", go,
     body=lambda sha: verification(sha).replace("**Passed**", "Branch id `1a2b3c4d`. **Passed**"))
case("verification on a dev branch host", "pass", web, title="fix(webv3): x",
     body=lambda sha: verification(sha, shots=2, host="https://antonve-x-1a2b3c4d.next.tadoku.lab/"))
case("verification on a retired dev-cluster branch host", "fail", web, title="fix(webv3): x",
     body=lambda sha: verification(sha, shots=2, host="https://antonve-x-1a2b3c4d.tadoku.dev.lab/"), message="branch")
case("evidence from a commit outside the pull request", "fail", go, body=verification, side=go | docs, message="not a commit")
case("abbreviated evidence commit listed by the pull request", "pass", go, body=lambda sha: verification(sha[:9]),
     commits=True)
case("results table without a row", "fail", web, title="fix(webv3): x",
     body=lambda sha: verification(sha, shots=2).replace("| Log | Pass | [Recording](" + SHOT + "9999) |\n", ""),
     message="Check | Result")
case("evidence row without a result or proof", "fail", web, title="fix(webv3): x",
     body=lambda sha: verification(sha, shots=2).replace("| Log | Pass | [Recording](" + SHOT + "9999) |", "| Log | | |"), message="Check | Result")
case("evidence row with one cell", "fail", web, title="fix(webv3): x", body=lambda sha: verification(sha, shots=2).replace("| Log | Pass | [Recording](" + SHOT + "9999) |", "| Log |"),
     message="Check | Result")
case("empty second evidence row", "fail", web, title="fix(webv3): x",
     body=lambda sha: verification(sha, shots=2).replace("| Log | Pass | [Recording](" + SHOT + "9999) |", "| Log | Pass | [Recording](" + SHOT + "9999) |" + "\n| Empty state | | |"), message="Check | Result")
case("two filled evidence rows", "pass", web, title="fix(webv3): x",
     body=lambda sha: verification(sha, shots=2).replace("| Log | Pass | [Recording](" + SHOT + "9999) |", "| Log | Pass | [Recording](" + SHOT + "9999) |" + "\n| Empty state | Pass | [Shot](" + SHOT + "8888) |"))
case("coverage alert without text", "fail", web, title="fix(webv3): x",
     body=lambda sha: verification(sha, shots=2).replace("> **Coverage limits:** none.\n", ""), message="[!WARNING]")
case("branch host as a prefix of another domain", "fail", web, title="fix(webv3): x",
     body=lambda sha: verification(sha, shots=2, host="https://pr-1-abcd1234.preview.tadoku.app.example.com/"), message="branch")
case("shell comment in a fence inside the block", "pass", web, title="fix(webv3): x",
     body=lambda sha: verification(sha, shots=2).replace("| Check |", "```sh\n# reproduce\nbazel test //x\n```\n\n| Check |"))
case("evidence older than a later runtime change", "fail", go, body=verification,
     after={"services/tadoku-api/features/logs/service.go": "package logs\n\nfunc G() {}\n"}, message="rerun")
flags = go | {"services/tadoku-api/features/logs/flags.go": "package logs\n"}
case("runtime file removed after the evidence", "fail", flags, body=verification,
     after={"services/tadoku-api/features/logs/flags.go": None}, message="rerun")
case("runtime file removed after the evidence, listed by the pull request", "fail", flags, body=verification,
     after={"services/tadoku-api/features/logs/flags.go": None}, message="rerun", commits=True)
case("verification hidden in an HTML comment", "fail", go, body=lambda sha: f"<!--\n{verification(sha)}-->\n",
     message="## Verification")
case("evidence older than later docs and tests only", "pass", go, body=verification,
     after={"docs/docs/page.md": "# Later\n", "services/tadoku-api/features/logs/a_test.go": "package logs\n"})
ui = {"frontend/packages/paper-ui/src/button.tsx": "export const b = 1\n"}
case("UI change with one attachment", "fail", ui, title="fix(paper-ui): x", body=verification, message="attachments")
case("UI change before and after", "pass", ui, title="fix(paper-ui): x", body=lambda sha: verification(sha, shots=2))

paper = "frontend/packages/paper-ui/src/tokens/css.ts"
example = "frontend/packages/paper-ui/src/catalog/examples/applied-filters.removable.tsx"
case("the styleguide shows example comments", "fail", {example: "// No filters\nexport const n = 1\n"},
     before={example: "// All filters\nexport const n = 1\n"}, title="fix(paper): x", message="Frontend runtime")
theme = "/**\n * Declares `dark:`.\n */\nexport const theme = `\n// dark\n`\n"
updated = theme.replace("`dark:`", "`dark:` and `hover:`")
spec = {"frontend/apps/webv3/e2e/theme.spec.ts": "export {}\n"}
case("Paper documentation with a browser test", "pass", {paper: updated} | spec,
     before={paper: theme}, title="test(webv3,paper): x")
case("comment text in a template", "fail", {paper: updated.replace("// dark", "// hover")},
     before={paper: theme}, title="fix(paper): x", message="Frontend runtime")
case("Paper documentation alongside app code", "fail", {paper: updated} | web,
     before={paper: theme}, title="fix(frontend): x", message="Frontend runtime")
case("a Paper compiler directive", "fail", {paper: "// @ts-nocheck\n" + theme},
     before={paper: theme}, title="fix(paper): x", message="Frontend runtime")
for listed in (False, True):
    case(f"Paper comment after verification {listed}", "pass", go, before={paper: theme},
         after={paper: updated}, title="fix(repo): x", body=checks, commits=listed)
    case(f"Reverted Paper comment after verification {listed}", "fail", go, before={paper: theme},
         after=[{paper: updated}, {paper: theme}], body=checks, message="rerun", commits=listed)
    case(f"Paper code after verification {listed}", "fail", {paper: theme}, after={paper: updated + "export {}\n"},
         title="fix(paper): x", body=lambda sha: verification(sha, shots=2), message="rerun", commits=listed)

with tempfile.TemporaryDirectory() as repo:
    # The branch merges main, which changed another runtime file, after the tested commit.
    git(repo, "init", "-q")
    base = commit(repo, BASE_FILES)
    tested = commit(repo, go)
    git(repo, "switch", "-qc", "moved-base", base)
    main = commit(repo, {"services/tadoku-api/features/other/service.go": "package other\n"})
    git(repo, "switch", "-q", "-")
    git(repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "merge", "-q", "--no-edit", main)
    head = git(repo, "rev-parse", "HEAD")
    for commits in ({}, {"PR_COMMITS": git(repo, "rev-list", "--reverse", f"{main}..{head}")}):
        result = subprocess.run([sys.executable, str(SCRIPT), main, head, head], cwd=repo, capture_output=True,
                                text=True, env={k: v for k, v in os.environ.items() if k != "PR_COMMITS"} | commits
                                | {"PR_TITLE": "fix(tadoku-api): x", "PR_BODY": verification(tested)})
        if result.returncode:
            print(f"FAIL: runtime change merged in from main after the evidence {commits}: got fail, want pass\n"
                  f"{result.stdout}")
            harness.failures += 1

if harness.failures == 0:
    print("check_pr_body: all cases pass")
sys.exit(harness.failures)
