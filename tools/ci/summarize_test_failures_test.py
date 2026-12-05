#!/usr/bin/env python3
"""Runs tools/ci/summarize_test_failures.py on fixture test.xml files: failures are listed, passes print nothing."""

from pathlib import Path
import subprocess
import sys
import tempfile

SCRIPT = Path(__file__).resolve().parent / "summarize_test_failures.py"
FAILING = """<testsuites><testsuite name="x"><testcase name="TestOK"/>
<testcase name="TestBroken"><failure message="Failed">x_test.go:12: got 1, want 2</failure></testcase>
<testcase name="TestPanics"><error message="panic: boom"/></testcase></testsuite></testsuites>"""
PASSING = '<testsuites><testsuite name="x"><testcase name="TestOK"/></testsuite></testsuites>'


def summary(xml):
    with tempfile.TemporaryDirectory() as logs:
        report = Path(logs, "services/x/x_test/test.xml")
        report.parent.mkdir(parents=True)
        report.write_text(xml)
        return subprocess.run([sys.executable, str(SCRIPT), logs, "https://example.invalid/run"], check=True,
                              capture_output=True, text=True).stdout


failing, passing = summary(FAILING), summary(PASSING)
problems = [want for want in ("2 failed test cases", "services/x/x_test", "TestBroken", "got 1, want 2", "TestPanics",
                              "panic: boom", "https://example.invalid/run") if want not in failing]
problems += ["TestOK listed"] if "TestOK" in failing else []
problems += [f"output for passing tests: {passing!r}"] if passing else []
for problem in problems:
    print(f"FAIL: {problem}")
if not problems:
    print("summarize_test_failures: all cases pass")
sys.exit(len(problems))
