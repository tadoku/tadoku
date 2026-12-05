#!/usr/bin/env python3
"""Usage: tools/ci/check_fixture_tokens.py [repository]  (default: this checkout)

Fails when a JWT in the tree names a signing key (kid) that is not a fixture key: one in a JWKS under a testdata/
directory, such as services/tadoku-api/e2e/testdata/authentication.jwks.json, or one whose kid names a fixture (an
unknown-key case). Never put a production token or signing key in fixtures. Tokens without a kid pass.
"""

import base64
import binascii
import json
from pathlib import Path
import subprocess
import sys

JWT = r"eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*"


def main():
    root = Path(sys.argv[1] if len(sys.argv) > 1 else
                subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True,
                               check=True).stdout.strip())
    found = subprocess.run(["git", "-C", root, "grep", "-I", "-o", "-E", "--untracked", "-e", JWT],
                           capture_output=True, text=True).stdout.splitlines()
    fixtures = set()
    for path in subprocess.run(["git", "-C", root, "ls-files", "-co", "--exclude-standard", "*/testdata/*jwks*.json"],
                               capture_output=True, text=True, check=True).stdout.splitlines():
        fixtures |= {key.get("kid") for key in json.loads((root / path).read_text()).get("keys", [])}
    errors = 0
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
