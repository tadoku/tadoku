#!/usr/bin/env python3
"""Determine whether `go mod tidy` must run for the diff between <base> and HEAD.

Prints `false` only when it proves that no Go module metadata, toolchain pin,
workflow/classifier file, Go file set, build constraint, package declaration,
or import specification changed. Fails closed (`true`) on any ambiguity, parse
error, or git error.
"""

from __future__ import annotations

import re
import subprocess
import sys

ALWAYS_PATHS = (
    ":(glob)**/go.mod",
    ":(glob)**/go.sum",
    ":(glob)**/go.work",
    ":(glob)**/go.work.sum",
    "MODULE.bazel",
    "MODULE.bazel.lock",
    ".bazelversion",
    ".bazelrc",
    "REPO.bazel",
    "tools/bazel",
    "tools/ci/ci_input_changes.sh",
    "tools/ci/go_tidy_needed.py",
    ".github/workflows/build-bazel.yaml",
    ".github/workflows/release-bazel.yaml",
)

REGULAR_MODES = frozenset(("100644", "100755"))
PLUS_BUILD_RE = re.compile(r"^//[ \t]*\+build(?:[ \t].*)?$")


class ParseError(Exception):
    """Raised when a Go file header cannot be parsed unambiguously."""


def _is_go_build_comment(line: str) -> bool:
    return line == "//go:build" or line.startswith(("//go:build ", "//go:build\t"))


def _is_build_constraint_comment(line: str) -> bool:
    return _is_go_build_comment(line) or bool(PLUS_BUILD_RE.match(line))


def _is_ident_start(ch: str) -> bool:
    return ch == "_" or ch.isalpha()


def _is_ident_part(ch: str) -> bool:
    return ch == "_" or ch.isalnum()


def _unescape_go_string(raw: str) -> str:
    """Decode a Go interpreted string literal (without surrounding quotes)."""
    out: list[str] = []
    i = 0
    n = len(raw)
    simple = {
        "a": "\a",
        "b": "\b",
        "f": "\f",
        "n": "\n",
        "r": "\r",
        "t": "\t",
        "v": "\v",
        "\\": "\\",
        '"': '"',
    }
    while i < n:
        ch = raw[i]
        if ch != "\\":
            out.append(ch)
            i += 1
            continue
        i += 1
        if i >= n:
            raise ParseError("trailing backslash in string")
        esc = raw[i]
        if esc in simple:
            out.append(simple[esc])
            i += 1
        elif esc == "x" and i + 2 < n:
            out.append(chr(int(raw[i + 1 : i + 3], 16)))
            i += 3
        elif esc == "u" and i + 4 < n:
            out.append(chr(int(raw[i + 1 : i + 5], 16)))
            i += 5
        elif esc == "U" and i + 8 < n:
            out.append(chr(int(raw[i + 1 : i + 9], 16)))
            i += 9
        elif "0" <= esc <= "7" and i + 2 < n and all("0" <= c <= "7" for c in raw[i : i + 3]):
            val = int(raw[i : i + 3], 8)
            if val > 255:
                raise ParseError("octal escape out of range")
            out.append(chr(val))
            i += 3
        else:
            raise ParseError(f"invalid string escape: \\{esc}")
    return "".join(out)


def _header_signature(data: bytes) -> tuple[tuple[tuple[str, bool], ...], str, tuple[tuple[str, str], ...]]:
    """Extract (build_tags, package_name, sorted_imports) from a Go source file.

    Raises ParseError on any malformed UTF-8, unclosed comment/string, missing
    package declaration, or malformed import clause.
    """
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise ParseError("non-utf8 source") from exc

    if text.startswith("\ufeff"):
        text = text[1:]

    n = len(text)
    i = 0
    in_preamble = True
    blank_epoch = 0
    saw_newline_since_content = False
    raw_build_tags: list[tuple[str, int]] = []
    tokens: list[tuple[str, str]] = []
    last_tok_kind = ""

    def maybe_insert_semi() -> None:
        nonlocal last_tok_kind, in_import
        if last_tok_kind in ("IDENT", "STRING", ")"):
            tokens.append((";", ";"))
            last_tok_kind = ";"
            if paren_depth == 0:
                in_import = False

    # Lex only through the package clause and leading import declarations.
    # We stop once we have lexed past `package <name>` and hit the first
    # top-level token that cannot start or continue an import declaration.
    paren_depth = 0
    seen_package_kw = False
    seen_package_name = False
    in_import = False

    while i < n:
        ch = text[i]

        if ch in (" ", "\t", "\r"):
            i += 1
            continue

        if ch == "\n":
            maybe_insert_semi()
            if in_preamble:
                if saw_newline_since_content:
                    blank_epoch += 1
                else:
                    saw_newline_since_content = True
            i += 1
            continue

        if ch == "/" and i + 1 < n and text[i + 1] == "/":
            start = i
            end = text.find("\n", i + 2)
            if end == -1:
                end = n
            line = text[start:end].rstrip("\r")
            if in_preamble:
                saw_newline_since_content = False
                if _is_build_constraint_comment(line):
                    raw_build_tags.append((line.rstrip(" \t"), blank_epoch))
            i = end
            continue

        if ch == "/" and i + 1 < n and text[i + 1] == "*":
            end = text.find("*/", i + 2)
            if end == -1:
                raise ParseError("unclosed block comment")
            comment_body = text[i + 2 : end]
            if "\n" in comment_body:
                maybe_insert_semi()
            if in_preamble:
                saw_newline_since_content = False
            i = end + 2
            continue

        # Any non-comment token ends the pre-package preamble if not already ended.
        if in_preamble:
            in_preamble = False
            package_epoch = blank_epoch

        if ch == '"':
            i += 1
            start = i
            while i < n:
                c = text[i]
                if c == "\\":
                    i += 2
                    if i > n:
                        raise ParseError("unclosed escaped string")
                    continue
                if c == "\n":
                    raise ParseError("newline in interpreted string")
                if c == '"':
                    break
                i += 1
            else:
                raise ParseError("unclosed interpreted string")
            val = _unescape_go_string(text[start:i])
            tokens.append(("STRING", val))
            last_tok_kind = "STRING"
            i += 1
            continue

        if ch == "`":
            i += 1
            start = i
            end = text.find("`", start)
            if end == -1:
                raise ParseError("unclosed raw string")
            val = text[start:end].replace("\r", "")
            tokens.append(("STRING", val))
            last_tok_kind = "STRING"
            i = end + 1
            continue

        if ch in ("(", ")", ";", "."):
            if ch == "(":
                paren_depth += 1
            elif ch == ")":
                paren_depth -= 1
                if paren_depth < 0:
                    raise ParseError("unmatched )")
            tokens.append((ch, ch))
            last_tok_kind = ch
            if ch == ";" and paren_depth == 0:
                in_import = False
            i += 1
            continue

        if _is_ident_start(ch):
            start = i
            i += 1
            while i < n and _is_ident_part(text[i]):
                i += 1
            ident = text[start:i]
            if not seen_package_kw:
                if ident != "package":
                    raise ParseError(f"expected 'package', got {ident!r}")
                seen_package_kw = True
            elif not seen_package_name:
                seen_package_name = True
            elif paren_depth == 0 and not in_import:
                if ident == "import":
                    in_import = True
                else:
                    # First non-import top-level declaration reached; imports are complete.
                    break
            tokens.append(("IDENT", ident))
            last_tok_kind = "IDENT"
            continue

        # Unexpected punctuation before finishing package/imports fails closed;
        # once at top level after package + imports, stop only on valid decl starts.
        raise ParseError(f"unexpected character {ch!r} in header")

    if not seen_package_name:
        raise ParseError("missing package declaration")

    build_tags = tuple((line, epoch < package_epoch) for line, epoch in raw_build_tags)

    # Parse tokens: `package` IDENT `;`? ( `import` ( spec | `(` (spec `;`?)* `)` ) `;`? )*
    pos = 0
    ntok = len(tokens)

    def peek() -> tuple[str, str] | None:
        return tokens[pos] if pos < ntok else None

    def consume() -> tuple[str, str]:
        nonlocal pos
        if pos >= ntok:
            raise ParseError("unexpected EOF")
        tok = tokens[pos]
        pos += 1
        return tok

    def skip_semis() -> None:
        nonlocal pos
        while pos < ntok and tokens[pos][0] == ";":
            pos += 1

    kw = consume()
    if kw != ("IDENT", "package"):
        raise ParseError("missing package keyword")
    pkg_tok = consume()
    if pkg_tok[0] != "IDENT":
        raise ParseError("invalid package name")
    package_name = pkg_tok[1]

    if peek() is not None and peek()[0] != ";":
        raise ParseError("expected separator after package name")
    skip_semis()

    imports: list[tuple[str, str]] = []

    def parse_spec() -> tuple[str, str]:
        tok = consume()
        if tok[0] == "STRING":
            return ("", tok[1])
        if tok[0] in ("IDENT", "."):
            alias = tok[1]
            path_tok = consume()
            if path_tok[0] != "STRING":
                raise ParseError("expected import path string after alias")
            return (alias, path_tok[1])
        raise ParseError(f"unexpected token in import spec: {tok!r}")

    while True:
        skip_semis()
        nxt = peek()
        if nxt is None:
            break
        if nxt != ("IDENT", "import"):
            raise ParseError(f"unexpected token after imports: {nxt!r}")
        consume()
        nxt = peek()
        if nxt is None:
            raise ParseError("incomplete import declaration")
        if nxt[0] == "(":
            consume()
            while True:
                skip_semis()
                cur = peek()
                if cur is None:
                    raise ParseError("unclosed import block")
                if cur[0] == ")":
                    consume()
                    break
                imports.append(parse_spec())
                after = peek()
                if after is not None and after[0] not in (";", ")"):
                    raise ParseError(f"expected separator after import spec, got {after!r}")
            after_block = peek()
            if after_block is not None and after_block[0] != ";":
                raise ParseError("expected separator after import block")
        else:
            imports.append(parse_spec())
            after_single = peek()
            if after_single is not None and after_single[0] != ";":
                raise ParseError("expected separator after import")

    return (build_tags, package_name, tuple(sorted(imports)))


def _run_git(root: str, args: list[str]) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(
        ["git", "-C", root, *args],
        capture_output=True,
        check=False,
    )


def _read_blobs(root: str, shas: list[str]) -> dict[str, bytes]:
    if not shas:
        return {}
    unique = list(dict.fromkeys(shas))
    proc = subprocess.Popen(
        ["git", "-C", root, "cat-file", "--batch"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    assert proc.stdin is not None and proc.stdout is not None and proc.stderr is not None
    proc.stdin.write(("\n".join(unique) + "\n").encode("ascii"))
    proc.stdin.close()

    blobs: dict[str, bytes] = {}
    for sha in unique:
        header = proc.stdout.readline()
        if not header:
            raise RuntimeError(f"missing cat-file header for {sha}")
        parts = header.decode("ascii").strip().split()
        if len(parts) != 3 or parts[1] != "blob":
            raise RuntimeError(f"unexpected cat-file header for {sha}: {header!r}")
        size = int(parts[2])
        content = proc.stdout.read(size)
        if len(content) != size:
            raise RuntimeError(f"short read for {sha}")
        trailing = proc.stdout.read(1)
        if trailing != b"\n":
            raise RuntimeError(f"missing trailing newline for {sha}")
        blobs[sha] = content

    rc = proc.wait()
    if rc != 0:
        raise RuntimeError(f"git cat-file --batch exited {rc}: {proc.stderr.read().decode(errors='replace')}")
    return blobs


def go_tidy_needed(root: str, base: str) -> bool:
    if not base or base.startswith("-"):
        return True

    # Resolve both base and HEAD to concrete commit SHAs before diffing.
    base_res = _run_git(root, ["rev-parse", "--verify", "--quiet", f"{base}^{{commit}}"])
    head_res = _run_git(root, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"])
    if base_res.returncode != 0 or head_res.returncode != 0:
        return True
    base_sha = base_res.stdout.decode("ascii").strip()
    head_sha = head_res.stdout.decode("ascii").strip()
    if len(base_sha) != 40 or len(head_sha) != 40:
        return True

    # Any change to module metadata, toolchain pins, or CI workflow/classifier forces tidy.
    always = _run_git(root, ["diff", "--quiet", base_sha, head_sha, "--", *ALWAYS_PATHS])
    if always.returncode != 0:
        return True

    # Inspect all changed .go files using raw git diff output.
    raw = _run_git(root, ["diff", "--raw", "-z", base_sha, head_sha, "--", ":(glob)**/*.go"])
    if raw.returncode != 0:
        return True
    if not raw.stdout:
        return False

    parts = raw.stdout.split(b"\0")
    if parts and parts[-1] == b"":
        parts.pop()

    modified_pairs: list[tuple[str, str]] = []
    idx = 0
    while idx < len(parts):
        meta = parts[idx].decode("ascii")
        idx += 1
        if not meta.startswith(":"):
            return True
        fields = meta[1:].split()
        if len(fields) != 5:
            return True
        old_mode, new_mode, old_sha, new_sha, status = fields
        if status.startswith(("R", "C")):
            # Rename or copy of a .go file can change package membership or file-level build tags.
            return True
        if idx >= len(parts):
            return True
        idx += 1  # consume path
        if status != "M":
            return True
        if old_mode not in REGULAR_MODES or new_mode not in REGULAR_MODES:
            return True
        if old_sha == new_sha:
            continue
        modified_pairs.append((old_sha, new_sha))

    if not modified_pairs:
        return False

    shas = [sha for pair in modified_pairs for sha in pair]
    blobs = _read_blobs(root, shas)

    for old_sha, new_sha in modified_pairs:
        if _header_signature(blobs[old_sha]) != _header_signature(blobs[new_sha]):
            return True

    return False


def main(argv: list[str]) -> int:
    if len(argv) != 3:
        print("true")
        return 0
    root, base = argv[1], argv[2]
    try:
        needed = go_tidy_needed(root, base)
    except Exception as exc:  # fail closed on any unexpected error
        print(f"go_tidy_needed: falling back to true: {exc}", file=sys.stderr)
        needed = True
    print("true" if needed else "false")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
