#!/usr/bin/env python3
"""Usage: tools/ci/summarize_test_failures.py <bazel-testlogs> <artifacts URL>

Prints Markdown naming every failed test case in Bazel's test.xml files with the end of its output, for the
job summary, so a failure reads without downloading the HTTP E2E artifact. Prints nothing when none failed.
"""

from pathlib import Path
import sys
import xml.etree.ElementTree as ET


def main():
    logs, artifacts = Path(sys.argv[1]), sys.argv[2]
    failed = []
    for report in sorted(logs.glob("**/test.xml")):
        for case in ET.parse(report).iter("testcase"):
            problem = case.find("failure")
            if problem is None:
                problem = case.find("error")
            if problem is not None:
                output = (problem.text or problem.get("message") or "").strip().splitlines()[-30:]
                failed.append((str(report.parent.relative_to(logs)), case.get("name"), "\n".join(output)))
    if not failed:
        return
    print(f"### {len(failed)} failed test case{'s' * (len(failed) != 1)}\n")
    print(f"The HTTP E2E target's test.log and test.xml are in the [workflow artifacts]({artifacts}).\n")
    for target, name, output in failed:
        print(f"<details><summary><code>{target}</code> {name}</summary>\n\n~~~text\n{output}\n~~~\n</details>\n")


if __name__ == "__main__":
    main()
