#!/usr/bin/env python3
"""Fail when a production config contract item no longer appears where the code consumes it.

Production manifests outside this repository depend on names this repository defines: runtime environment
variables, ingress hosts, probe paths, the auth cookie domain and feature flag keys. verify-repo-hygiene.yaml
runs this check on every pull request; verify-ci-tools.yaml runs self_check.py when tools/ or .github/ changes.

Each entry in contract.json names an item, a repository file and the text that must appear in it.
It must not be followed by a name character (a letter, digit, `_`, `$` or `-`). Text that starts with a name
character must not be preceded by one or a `.`, and text that ends with one must not be followed by a `.`
that starts another name: `NODE_ENV=production` does not match `NODE_ENV=production-preview`, `HOST=` does not match
`APP_HOST=` and `tadoku.app` does not match `tadoku.app.example`. Write entries whose text ends in
punctuation, such as a template literal, with their closing delimiter.

Matching ignores comments (`//` and `/* */` outside string literals in Go and JavaScript, `#` after whitespace
or at a line start elsewhere), so text left behind in a comment neither satisfies nor requires an entry. An equivalent rewrite of the consumer, such as `process.env['X']` for `process.env.X`,
needs its contract text updated too.
"""

import argparse
import json
from pathlib import Path
import re
import sys

NAME = r'[\w$-]'


def strip_comments(path, source):
    if path.name == 'Dockerfile':
        return re.sub(r'^\s*#.*$', '', source, flags=re.M)
    if path.suffix in ('.yaml', '.yml', '.py', '.sh'):
        return re.sub(r'(^|\s)#.*$', r'\1', source, flags=re.M)
    if path.suffix in ('.go', '.ts', '.tsx', '.js', '.mjs', '.cjs'):
        return strip_c_comments(source)
    return source


def strip_c_comments(source):
    out, i, quote = [], 0, None
    while i < len(source):
        c = source[i]
        if quote:
            out.append(c)
            if c == '\\' and quote != '`':
                out.append(source[i + 1:i + 2])
                i += 1
            elif c == quote or c == '\n' and quote != '`':
                quote = None
        elif c in '"\'`':
            quote = c
            out.append(c)
        elif source.startswith('//', i):
            i = source.find('\n', i)
            if i < 0:
                break
            continue
        elif source.startswith('/*', i):
            end = source.find('*/', i + 2)
            end = len(source) if end < 0 else end + 2
            out.append('\n' * source.count('\n', i, end) or ' ')
            i = end
            continue
        else:
            out.append(c)
        i += 1
    return ''.join(out)


def found(text, source):
    before = r'(?<![\w$.-])' if re.match(NAME, text) else ''
    after = rf'(?!{NAME}|\.\w)' if re.search(NAME + '$', text) else rf'(?!{NAME})'
    return re.search(before + re.escape(text) + after, source)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[3])
    root = parser.parse_args().root
    entries = json.loads((root / 'tools/ci/configcontract/contract.json').read_text())['entries']

    failures = []
    for entry in entries:
        path = root / entry['file']
        if not path.is_file():
            failures.append(f"{entry['item']}: expected file {entry['file']} does not exist")
        elif not found(entry['text'], strip_comments(path, path.read_text())):
            failures.append(f"{entry['item']}: {entry['text']!r} not found in {entry['file']}")

    if failures:
        print('Production config contract broken (see docs/docs/develop/ci-workflows.md):', file=sys.stderr)
        for failure in failures:
            print(f'  {failure}', file=sys.stderr)
        sys.exit(1)
    print(f'Production config contract holds: {len(entries)} entries checked.')


if __name__ == '__main__':
    main()
