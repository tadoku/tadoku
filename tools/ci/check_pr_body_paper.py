"""Paper token cases for check_pr_body_test.py."""

import os
import subprocess
import sys
import tempfile

import check_pr_body_harness as harness
from check_pr_body_harness import SCRIPT, case, commit, git, verification

paper = "frontend/packages/paper-ui/src/tokens/css.ts"
theme = "/**\n * Declares `dark:`.\n */\nexport const theme = `\n// dark\n`\n"
updated = theme.replace("`dark:`", "`dark:` and `hover:`")


def paper_cases(web, go, checks):
    example = "frontend/packages/paper-ui/src/catalog/examples/applied-filters.removable.tsx"
    case("the styleguide shows example comments", "fail", {example: "// No filters\nexport const n = 1\n"},
         before={example: "// All filters\nexport const n = 1\n"}, title="fix(paper): x", message="Frontend runtime")
    spec = {"frontend/apps/webv3/e2e/theme.spec.ts": "export {}\n"}
    case("Paper documentation with a browser test", "pass", {paper: updated} | spec,
         before={paper: theme}, title="test(webv3,paper): x")
    case("comment text in a template", "fail", {paper: updated.replace("// dark", "// hover")},
         before={paper: theme}, title="fix(paper): x", message="Frontend runtime")
    case("Paper documentation alongside app code", "fail", {paper: updated} | web,
         before={paper: theme}, title="fix(frontend): x", message="Frontend runtime")
    for doc in ("// Use #fff on dark backgrounds.", "// See #123.", "/** @deprecated Use ink. */"):
        case(f"Paper documentation: {doc}", "pass", {paper: doc + "\n" + theme},
             before={paper: theme}, title="docs(paper): x")
    for directive in ("// @ts-nocheck", "// @ts-expect-error", '/// <reference types="node" />',
                      "/*#__PURE__*/", "/* @__NO_SIDE_EFFECTS__ */", "//# sourceMappingURL=tokens.js.map",
                      "/*! Keep this notice */", "/* @vite-ignore */"):
        case(f"Paper directive: {directive}", "fail", {paper: directive + "\n" + theme},
             before={paper: theme}, title="fix(paper): x", message="Frontend runtime")

    for listed in (False, True):
        case(f"Paper comment after verification {listed}", "pass", go, before={paper: theme},
             after={paper: updated}, title="fix(repo): x", body=checks, commits=listed)
        case(f"Reverted Paper comment after verification {listed}", "fail", go, before={paper: theme},
             after=[{paper: updated}, {paper: theme}], body=checks, message="rerun", commits=listed)
        case(f"Paper code after verification {listed}", "fail", {paper: theme}, after={paper: updated + "export {}\n"},
             title="fix(paper): x", body=lambda sha: verification(sha, shots=2), message="rerun", commits=listed)

    missing_typescript()


def missing_typescript():
    with tempfile.TemporaryDirectory() as repo:
        git(repo, "init", "-q")
        base = commit(repo, {paper: theme, "tools/ci/check_pr_body.py": SCRIPT.read_text(),
                             "tools/ci/paper_comments.mjs": SCRIPT.with_name("paper_comments.mjs").read_text()})
        commit(repo, {paper: updated})
        env = {"NODE_OPTIONS": "--no-global-search-paths", "PR_TITLE": "docs(paper): x", "PR_BODY": ""}
        result = subprocess.run([sys.executable, "tools/ci/check_pr_body.py", "--local", base], cwd=repo,
                                capture_output=True, text=True, env=os.environ | env)
        if (result.returncode != 1 or "Frontend runtime" not in result.stdout
                or "cd frontend && pnpm --filter paper-ui install" not in result.stderr):
            print("FAIL: missing TypeScript should require evidence and name the install command\n"
                  f"{result.stdout}{result.stderr}")
            harness.failures += 1
