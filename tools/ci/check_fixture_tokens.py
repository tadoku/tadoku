#!/usr/bin/env python3
"""Usage: tools/ci/check_fixture_tokens.py [repository]  (default: this checkout)

Fails when a JWT in the tree names a signing key (kid) that is not a fixture key: one in a JWKS under a testdata/
directory, such as services/tadoku-api/e2e/testdata/authentication.jwks.json, or one whose kid names a fixture (an
unknown-key case). Also fails when a testdata JWKS holds a key whose kid does not name a fixture, so a production
public key cannot join the fixture keys under its own kid. Never put a production token or signing key in fixtures.
Tokens without a kid pass.
"""

import base64
import binascii
import json
from pathlib import Path
import subprocess
import sys

JWT = r"eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*"
# Fixture keys added before this check whose kid does not name a fixture. Shrink-only.
GRANDFATHERED = {"contest-permissions-f1cf9b99-4022-43d7-9a44-0be5181f23a7",
                 "tadoku-isolation-journey-cf909639-980b-4cc5-a6c7-5af4b82f6576",
                 "tadoku-production-baseline-6ef5bb55-3efe-485a-b3ef-fb53d6c0167f"}


def main():
    root = Path(sys.argv[1] if len(sys.argv) > 1 else
                subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True,
                               check=True).stdout.strip())
    found = subprocess.run(["git", "-C", root, "grep", "-I", "-o", "-E", "--untracked", "-e", JWT],
                           capture_output=True, text=True).stdout.splitlines()
    fixtures = set()
    errors = 0
    for path in subprocess.run(["git", "-C", root, "ls-files", "-co", "--exclude-standard", "*/testdata/*jwks*.json"],
                               capture_output=True, text=True, check=True).stdout.splitlines():
        for key in json.loads((root / path).read_text()).get("keys", []):
            kid = str(key.get("kid"))
            if "fixture" not in kid and kid not in GRANDFATHERED:
                print(f"::error file={path}::{path} holds key {kid}; a fixture JWKS key's kid must name fixture, so "
                      "no production key joins the fixture keys.")
                errors += 1
            fixtures.add(kid)
    for line in found:
        path, token = line.split(":", 1)
        header = token.split(".")[0]
        try:
            kid = json.loads(base64.urlsafe_b64decode(header + "=" * (-len(header) % 4))).get("kid")
        except (binascii.Error, ValueError, AttributeError):
            continue
        if kid is not None and kid not in fixtures and "fixture" not in str(kid):
            print(f"::error file={path}::{path} has a token signed with key {kid}; sign fixture tokens only with a "
                  "fixture key (a kid naming fixture) from the test JWKS, never a production key.")
            errors += 1
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
