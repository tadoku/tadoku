#!/usr/bin/env python3
"""Tests tools/ci/check_fixture_tokens.py on throwaway Git trees."""

import base64
import json
from pathlib import Path
import subprocess
import sys
import tempfile

CHECK = Path(__file__).with_name("check_fixture_tokens.py")


def token(header):
    part = lambda value: base64.urlsafe_b64encode(json.dumps(value).encode()).decode().rstrip("=")
    return f"{part(header)}.{part({'sub': 'u', 'iss': 'http://oathkeeper-api/'})}.c2ln"


CASES = [
    ("pass", "fixture key", {"e2e/testdata/a/request.http": f"Authorization: Bearer {token({'alg': 'RS256', 'kid': 'tenant-fixture'})}\n"}),
    ("pass", "token without a key ID", {"e2e/testdata/a/request.http": f"Bearer {token({'alg': 'RS256'})}\n"}),
    ("pass", "no tokens", {"README.md": "eyJ is how a JWT starts\n"}),
    ("pass", "key from a testdata JWKS", {"e2e/testdata/keys.jwks.json": '{"keys": [{"kid": "journey-fixture-cf90"}]}',
                                          "e2e/testdata/a/request.http": f"Bearer {token({'alg': 'RS256', 'kid': 'journey-fixture-cf90'})}\n"}),
    ("fail", "a testdata JWKS key whose kid does not name a fixture",
     {"e2e/testdata/keys.jwks.json": '{"keys": [{"kid": "prod-2026-01", "kty": "RSA", "n": "x", "e": "AQAB"}]}'}),
    ("pass", "a grandfathered fixture JWKS key",
     {"e2e/testdata/keys.jwks.json": '{"keys": [{"kid": "tadoku-production-baseline-6ef5bb55-3efe-485a-b3ef-fb53d6c0167f"}]}'}),
    ("fail", "token signed by another key", {"e2e/testdata/a/request.http": f"Bearer {token({'alg': 'RS256', 'kid': 'prod-2026-01'})}\n"}),
    ("fail", "token outside testdata", {"services/x/main_test.go": f'const t = "{token({"alg": "RS256", "kid": "a1b2"})}"\n'}),
]

failures = 0
for want, name, files in CASES:
    with tempfile.TemporaryDirectory() as root:
        for path, text in files.items():
            (Path(root) / path).parent.mkdir(parents=True, exist_ok=True)
            (Path(root) / path).write_text(text)
        subprocess.run(["git", "init", "-q", root], check=True)
        result = subprocess.run([sys.executable, CHECK, root], capture_output=True, text=True)
        got = "pass" if result.returncode == 0 else "fail"
        if got != want or (want == "fail" and "fixture" not in result.stdout):
            print(f"FAIL: {name}: got {got}, want {want}: {result.stdout}{result.stderr}")
            failures += 1
print("check_fixture_tokens: all cases pass" if not failures else f"check_fixture_tokens: {failures} failing cases")
sys.exit(1 if failures else 0)
