#!/usr/bin/env python3
"""Runs tools/review/review.py in throwaway repositories against fake codex and claude CLIs, and checks the stamp it
prints with tools/ci/check_pr_body.py, the check CI runs on the pull request body."""

import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time

HERE = Path(__file__).resolve().parent
SCRIPT = HERE / "review.py"
sys.path.insert(0, str(HERE.parent / "ci"))
sys.dont_write_bytecode = True
import check_pr_body  # noqa: E402

RULES = "# Review rules\n\n- api1-11: A rule.\n- arch-53: Another rule.\n"
FINDING = {"findings": [{"rule": "arch-53", "file": "services/a.go", "line": 7, "quote": "func Changed() {}",
                         "problem": "decides access"}]}
# The fakes log each prompt to $FAKE_LOG and answer as $FAKE_<CLI> says: pass, finding,
# flaky (a finding on the first call only), chunked (a finding for the chunk with BIG-MARKER, no answer otherwise),
# error, hang, garbage, malformed (a finding without its fields), mistyped (a list as the file) or
# dotted (the finding, with ./ before the file on one of the calls).
FAKE_CODEX = r"""#!/usr/bin/env python3
import json, os, sys
args = sys.argv[1:]
prompt = sys.stdin.read()
open(os.environ["FAKE_LOG"], "a").write("codex\n" + prompt + "\0")
mode = os.environ.get("FAKE_CODEX", "pass")
schema = json.load(open(args[args.index("--output-schema") + 1]))
if mode == "flaky":  # the call that creates the marker reports the finding, the other passes
    try:
        os.close(os.open(os.environ["FAKE_LOG"] + ".flaky", os.O_CREAT | os.O_EXCL))
        mode = "finding"
    except FileExistsError:
        mode = "pass"
if mode == "dotted":  # the call that creates the marker names the file with ./
    try:
        os.close(os.open(os.environ["FAKE_LOG"] + ".dotted", os.O_CREAT | os.O_EXCL))
        mode = "dotted"
    except FileExistsError:
        mode = "finding"
assert "arch-53" in schema["properties"]["findings"]["items"]["properties"]["rule"]["enum"]
if mode == "chunked":  # a finding in the chunk with the big file, no answer for the rest
    mode = "finding" if "BIG-MARKER" in prompt else "error"
if mode == "error":
    sys.exit("not logged in")
if mode == "hang":
    import time
    time.sleep(60)
answer = {"pass": '{"findings": []}', "finding": json.dumps(FINDING), "garbage": "I could not decide.",
          "malformed": '{"findings": [{"rule": "arch-53"}]}',
          "dotted": json.dumps({"findings": [dict(FINDING["findings"][0], file="./services/a.go")]}),
          "mistyped": json.dumps({"findings": [dict(FINDING["findings"][0], file=["services/a.go"])]})}[mode]
open(args[args.index("-o") + 1], "w").write(answer)
""".replace("FINDING", repr(FINDING))
FAKE_CLAUDE = r"""#!/usr/bin/env python3
import json, os, sys
prompt = sys.stdin.read()
open(os.environ["FAKE_LOG"], "a").write("claude\n" + prompt + "\0")
mode = os.environ.get("FAKE_CLAUDE", "pass")
if mode == "error":
    print(json.dumps({"type": "result", "is_error": True, "result": "Not logged in"}))
    sys.exit(1)
print(json.dumps({"type": "result", "is_error": False, "structured_output": {"findings": []}}))
"""
failures = 0


def git(repo, *args):
    return subprocess.run(["git", "-C", repo, *args], check=True, capture_output=True, text=True).stdout.strip()


def write(repo, files):
    for path, content in files.items():
        Path(repo, path).parent.mkdir(parents=True, exist_ok=True)
        Path(repo, path).write_text(content)


def repository(work):
    repo = os.path.join(work, "repo")
    os.mkdir(repo)
    git(repo, "init", "-q")
    write(repo, {"tools/review/rules.md": RULES, "services/a.go": "package a\n", ".gitignore": "ignored.txt\n"})
    git(repo, "add", "-A")
    git(repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "base")
    git(repo, "update-ref", "refs/remotes/origin/main", "HEAD")
    return repo


def tools(work, clis):
    """A PATH with git, python3 and only the named fake CLIs."""
    bin_dir = os.path.join(work, "bin")
    os.makedirs(bin_dir, exist_ok=True)
    for tool in ("git", "python3"):
        os.symlink(shutil.which(tool), os.path.join(bin_dir, tool))
    for name in clis:
        Path(bin_dir, name).write_text({"codex": FAKE_CODEX, "claude": FAKE_CLAUDE}[name])
        Path(bin_dir, name).chmod(0o755)
    return bin_dir


def run(repo, bin_dir, log, env=None, args=()):
    clean = {k: v for k, v in os.environ.items() if k not in ("PR_TITLE", "PR_BODY", "PATH")}
    return subprocess.run([sys.executable, str(SCRIPT), *args], cwd=repo, capture_output=True, text=True,
                          env=clean | {"PATH": bin_dir, "FAKE_LOG": log} | (env or {}))


def stamp_errors(repo, output):
    """Commits the working tree as reviewed and checks the printed stamp against that commit, as CI does."""
    git(repo, "add", "-A")
    git(repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "reviewed")
    here = os.getcwd()
    os.chdir(repo)
    try:
        return check_pr_body.check_stamp(output, git(repo, "rev-parse", "HEAD"))
    finally:
        os.chdir(here)


CHANGES = {"services/a.go": "package a\n\nfunc Changed() {}\n", "services/new.go": "package a // untracked\n",
           "services/tadoku-api/generated/sqlc/q.go": "package q // GENERATED-MARKER\n",
           "ignored.txt": "IGNORED-MARKER\n"}


def case(name, clis, env=None, want_code=0, want=(), unwanted=(), stamped=False, calls=None, check=None,
         seconds=30, changes=CHANGES, setup=None, args=()):
    """Reviews changes (written on top of the base commit, after setup(repo)) with review.py args and the fake CLIs."""
    global failures
    with tempfile.TemporaryDirectory() as work:
        repo = repository(work)
        log = os.path.join(work, "prompts")
        Path(log).touch()
        if setup:
            setup(repo)
        write(repo, changes)
        started = time.monotonic()
        result = run(repo, tools(work, clis), log, env, args)
        elapsed = time.monotonic() - started
        output = result.stdout + result.stderr
        prompts = [p for p in Path(log).read_text().split("\0") if p]
        problems = []
        if elapsed > seconds:
            problems.append(f"took {elapsed:.0f}s, want at most {seconds}s")
        if result.returncode != want_code:
            problems.append(f"exit {result.returncode}, want {want_code}")
        problems += [f"missing {w!r}" for w in want if w not in output]
        problems += [f"unexpected {u!r}" for u in unwanted if u in output]
        if stamped != ("Review-Stamp:" in result.stdout):
            problems.append("stamp printed" if not stamped else "no stamp")
        if calls is not None and [p.split("\n", 1)[0] for p in prompts] != calls:
            problems.append(f"model calls {[p.split(chr(10), 1)[0] for p in prompts]}, want {calls}")
        if stamped and not problems:
            problems += stamp_errors(repo, result.stdout)
        if check and not problems:
            problems += check(repo, work, output, prompts, clis)
        if problems:
            print(f"FAIL: {name}:\n  " + "\n  ".join(problems) + f"\n  output:\n{output}")
            failures += 1


def prompt_contents(repo, work, output, prompts, clis):
    prompt = prompts[0]
    expected = ["api1-11: A rule.", "+func Changed() {}", "services/new.go", "fix(x): the title\n\nthe body"]
    return ([f"prompt lacks {e!r}" for e in expected if e not in prompt]
            + [f"prompt has {u!r}" for u in ("GENERATED-MARKER", "IGNORED-MARKER") if u in prompt])


def cached(repo, work, output, prompts, clis):
    """A second run on the same tree passes from the cache; a change asks the model again."""
    log = os.path.join(work, "prompts")
    second = run(repo, os.path.join(work, "bin"), log, {"PR_BODY": "the body"})
    problems = [] if "Review-Stamp:" in second.stdout and len(Path(log).read_text().split("\0")) == 3 else [
        "second run on the same tree asked the model again or printed no stamp"]
    write(repo, {"services/tadoku-api/generated/sqlc/q.go": "package q // regenerated\n"})
    third = run(repo, os.path.join(work, "bin"), log, {"PR_BODY": "the body"})
    if third.returncode or len([p for p in Path(log).read_text().split("\0") if p]) != 4:
        problems.append("a different tree with the same prompt did not ask the model again")
    return problems


case("no model CLI skips with a warning and no stamp", [], want=["skipped", "no Review-Stamp"])
case("passing review prints the stamp CI accepts", ["codex"], stamped=True, calls=["codex", "codex"],
     env={"PR_TITLE": "fix(x): the title", "PR_BODY": "the body"}, check=prompt_contents)
case("placeholder words in the description stay literal", ["codex"], stamped=True,
     env={"PR_BODY": "keep DIFF and RULES"},
     check=lambda repo, work, output, prompts, clis: [] if "keep DIFF and RULES</description>" in prompts[0]
     else ["the description's placeholder words were replaced"])
case("a finding both runs report fails with rule ID and location", ["codex"], env={"FAKE_CODEX": "finding"},
     want_code=1, want=["arch-53", "services/a.go:7", "decides access"], calls=["codex", "codex"])
case("a finding only one run reports passes", ["codex"], env={"FAKE_CODEX": "flaky"}, stamped=True,
     want=["unconfirmed arch-53 services/a.go:7"], calls=["codex", "codex"])
case("codex unavailable falls back to claude", ["codex", "claude"], env={"FAKE_CODEX": "error"}, stamped=True,
     calls=["codex", "codex", "claude", "claude"])
case("unreadable answer and no fallback skip with a warning", ["codex", "claude"],
     env={"FAKE_CODEX": "garbage", "FAKE_CLAUDE": "error"}, want=["skipped"],
     calls=["codex", "codex", "claude", "claude"])
case("claude alone", ["claude"], stamped=True, calls=["claude", "claude"])
case("a hung codex times out and claude reviews", ["codex", "claude"],
     env={"FAKE_CODEX": "hang", "TADOKU_REVIEW_TIMEOUT": "2"}, stamped=True,
     calls=["codex", "codex", "claude", "claude"], seconds=20)
case("a passed tree is cached", ["codex"], env={"PR_BODY": "the body"}, stamped=True, calls=["codex", "codex"],
     check=cached)


def branch_commit(repo):
    write(repo, {"services/b.go": "package a // committed on the branch\n"})
    git(repo, "add", "-A")
    git(repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "branch")


case("a description-only change is still reviewed", ["codex"], env={"FAKE_CODEX": "finding", "PR_BODY": "the body"},
     changes={}, want_code=1, want=["arch-53"], calls=["codex", "codex"])
case("a base other than the merge-base with origin/main gives no stamp", ["codex"], setup=branch_commit, changes={},
     args=["HEAD"], want=["prints no stamp"])
case("a confirmed finding in one chunk fails even when a later chunk gets no answer", ["codex", "claude"],
     env={"FAKE_CODEX": "chunked", "FAKE_CLAUDE": "pass"}, want_code=1, want=["arch-53"],
     changes={"services/big.go": "// BIG-MARKER\n" + "x\n" * 160_000, "services/small.go": "package a\n"})
case("without PR_TITLE and PR_BODY it warns that it reviews the commit messages", ["codex"], stamped=True,
     want=["PR_BODY is unset, so the description rules check the commit messages"])
case("a finding without its fields counts as no answer", ["codex"], env={"FAKE_CODEX": "malformed"}, want=["skipped"])
case("two runs naming the same file differently agree", ["codex"], env={"FAKE_CODEX": "dotted"}, want_code=1,
     want=["arch-53"], calls=["codex", "codex"])
case("a finding with a mistyped field counts as no answer and claude reviews", ["codex", "claude"],
     env={"FAKE_CODEX": "mistyped"}, stamped=True, calls=["codex", "codex", "claude", "claude"])
case("a title without PR_BODY warns that the body is missing", ["codex"], env={"PR_TITLE": "fix(x): the title"},
     stamped=True, want=["PR_BODY is unset"])

if failures == 0:
    print("review: all cases pass")
sys.exit(failures)
