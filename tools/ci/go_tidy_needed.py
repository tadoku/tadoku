#!/usr/bin/env python3
"""Determine whether `go mod tidy` must run for the diff between <base> and HEAD.

Prints `false` only when it proves that no Go module metadata, toolchain pin,
workflow/classifier file, Go file set, symlink, or Go file header (build
constraints, package clause, and leading import declarations) changed. Fails
closed (`true`) on any ambiguity, header parse error, or git error.
"""

from __future__ import annotations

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
TOP_LEVEL_DECL_KEYWORDS = frozenset(("func", "type", "var", "const"))
HEX_DIGITS = frozenset("0123456789abcdefABCDEF")
OCTAL_DIGITS = frozenset("01234567")
SIMPLE_ESCAPES = frozenset('abfnrtv\\"')
CAT_FILE_BATCH_SIZE = 256


class ParseError(Exception):
    """Raised when a Go file header cannot be parsed unambiguously."""


def _is_ident_start(ch: str) -> bool:
    return ch == "_" or ch.isalpha()


def _is_ident_part(ch: str) -> bool:
    return ch == "_" or ch.isalnum()


def _validate_go_string(raw: str) -> None:
    """Validate escape sequences inside a Go interpreted string literal."""
    i = 0
    n = len(raw)
    while i < n:
        ch = raw[i]
        if ch == "\x00":
            raise ParseError("NUL byte in string")
        if ch != "\\":
            i += 1
            continue
        i += 1
        if i >= n:
            raise ParseError("trailing backslash in string")
        esc = raw[i]
        if esc in SIMPLE_ESCAPES:
            i += 1
        elif esc == "x" and i + 2 < n and all(c in HEX_DIGITS for c in raw[i + 1 : i + 3]):
            i += 3
        elif esc == "u" and i + 4 < n and all(c in HEX_DIGITS for c in raw[i + 1 : i + 5]):
            code = int(raw[i + 1 : i + 5], 16)
            if 0xD800 <= code <= 0xDFFF:
                raise ParseError("surrogate escape in string")
            i += 5
        elif esc == "U" and i + 8 < n and all(c in HEX_DIGITS for c in raw[i + 1 : i + 9]):
            code = int(raw[i + 1 : i + 9], 16)
            if code > 0x10FFFF or 0xD800 <= code <= 0xDFFF:
                raise ParseError("invalid unicode escape in string")
            i += 9
        elif esc in OCTAL_DIGITS and i + 2 < n and all(c in OCTAL_DIGITS for c in raw[i : i + 3]):
            if int(raw[i : i + 3], 8) > 255:
                raise ParseError("octal escape out of range")
            i += 3
        else:
            raise ParseError(f"invalid string escape: \\{esc}")


def _header_bytes(data: bytes) -> bytes:
    """Validate and return the raw header bytes of a Go source file.

    Returns the exact bytes from byte 0 through the end of the last leading
    `import` declaration (or through the `package <name>` clause when the file
    has no imports), while also scanning any intervening comments/whitespace up
    to the first top-level `func`/`type`/`var`/`const` declaration (or EOF) to
    reject NUL bytes, unclosed block comments, missing statement separators, or
    unexpected tokens. Raises ParseError on any malformed header.
    """
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise ParseError("non-utf8 source") from exc

    n = len(text)
    i = 1 if text.startswith("\ufeff") else 0

    tokens: list[tuple[str, str, int]] = []  # (kind, value, end_char_offset)
    last_tok_kind = ""
    paren_depth = 0
    seen_package_kw = False
    seen_package_name = False
    in_import = False

    def maybe_insert_semi(pos: int) -> None:
        nonlocal last_tok_kind, in_import
        if last_tok_kind in ("IDENT", "STRING", ")"):
            tokens.append((";", ";", pos))
            last_tok_kind = ";"
            if paren_depth == 0:
                in_import = False

    while i < n:
        ch = text[i]

        if ch == "\x00":
            raise ParseError("NUL byte in header")

        if ch in (" ", "\t", "\r"):
            i += 1
            continue

        if ch == "\n":
            maybe_insert_semi(i)
            i += 1
            continue

        if ch == "/" and i + 1 < n and text[i + 1] == "/":
            end = text.find("\n", i + 2)
            if end == -1:
                end = n
            if "\x00" in text[i:end]:
                raise ParseError("NUL byte in line comment")
            i = end
            continue

        if ch == "/" and i + 1 < n and text[i + 1] == "*":
            end = text.find("*/", i + 2)
            if end == -1:
                raise ParseError("unclosed block comment")
            body = text[i + 2 : end]
            if "\x00" in body:
                raise ParseError("NUL byte in block comment")
            if "\n" in body:
                maybe_insert_semi(end + 2)
            i = end + 2
            continue

        if ch == '"':
            i += 1
            start = i
            while i < n:
                c = text[i]
                if c == "\x00":
                    raise ParseError("NUL byte in string")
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
            raw_str = text[start:i]
            _validate_go_string(raw_str)
            i += 1
            tokens.append(("STRING", raw_str, i))
            last_tok_kind = "STRING"
            continue

        if ch == "`":
            i += 1
            start = i
            end = text.find("`", start)
            if end == -1:
                raise ParseError("unclosed raw string")
            raw_str = text[start:end]
            if "\x00" in raw_str:
                raise ParseError("NUL byte in raw string")
            i = end + 1
            tokens.append(("STRING", raw_str, i))
            last_tok_kind = "STRING"
            continue

        if ch in ("(", ")", ";", "."):
            if ch == "(":
                paren_depth += 1
            elif ch == ")":
                paren_depth -= 1
                if paren_depth < 0:
                    raise ParseError("unmatched )")
            i += 1
            tokens.append((ch, ch, i))
            last_tok_kind = ch
            if ch == ";" and paren_depth == 0:
                in_import = False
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
            elif paren_depth == 0 and not in_import and last_tok_kind == ";":
                if ident == "import":
                    in_import = True
                elif ident in TOP_LEVEL_DECL_KEYWORDS:
                    break
                else:
                    raise ParseError(f"unexpected top-level token {ident!r}")
            tokens.append(("IDENT", ident, i))
            last_tok_kind = "IDENT"
            continue

        raise ParseError(f"unexpected character {ch!r} in header")

    if not seen_package_name:
        raise ParseError("missing package declaration")

    # Parse `package` IDENT `;`? ( `import` ( spec | `(` (spec `;`?)* `)` ) `;`? )*
    pos = 0
    ntok = len(tokens)

    def peek() -> tuple[str, str, int] | None:
        return tokens[pos] if pos < ntok else None

    def consume() -> tuple[str, str, int]:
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
    if kw[:2] != ("IDENT", "package"):
        raise ParseError("missing package keyword")
    pkg_tok = consume()
    if pkg_tok[0] != "IDENT":
        raise ParseError("invalid package name")
    header_end = pkg_tok[2]

    if peek() is not None and peek()[0] != ";":
        raise ParseError("expected separator after package name")
    skip_semis()

    def parse_spec() -> int:
        tok = consume()
        if tok[0] == "STRING":
            return tok[2]
        if tok[0] in ("IDENT", "."):
            path_tok = consume()
            if path_tok[0] != "STRING":
                raise ParseError("expected import path string after alias")
            return path_tok[2]
        raise ParseError(f"unexpected token in import spec: {tok[:2]!r}")

    while True:
        skip_semis()
        nxt = peek()
        if nxt is None:
            break
        if nxt[:2] != ("IDENT", "import"):
            raise ParseError(f"unexpected token after imports: {nxt[:2]!r}")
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
                    header_end = consume()[2]
                    break
                parse_spec()
                after = peek()
                if after is not None and after[0] not in (";", ")"):
                    raise ParseError(f"expected separator after import spec, got {after[:2]!r}")
            after_block = peek()
            if after_block is not None and after_block[0] != ";":
                raise ParseError("expected separator after import block")
        else:
            header_end = parse_spec()
            after_single = peek()
            if after_single is not None and after_single[0] != ";":
                raise ParseError("expected separator after import")

    return text[:header_end].encode("utf-8")


def _run_git(root: str, args: list[str], input_bytes: bytes | None = None) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(
        ["git", "-C", root, *args],
        input=input_bytes,
        capture_output=True,
        check=False,
    )


def _has_non_regular_go_files(root: str, rev: str) -> bool:
    """Return True if any tracked `.go` file at `rev` is a symlink or non-regular entry."""
    res = _run_git(root, ["ls-tree", "-r", "-z", rev])
    if res.returncode != 0:
        return True
    for entry in res.stdout.split(b"\0"):
        if not entry:
            continue
        meta, sep, path = entry.partition(b"\t")
        if not sep:
            return True
        if not path.endswith(b".go"):
            continue
        mode = meta.split(b" ", 1)[0].decode("ascii", errors="replace")
        if mode not in REGULAR_MODES:
            return True
    return False


def _read_blobs(root: str, shas: list[str]) -> dict[str, bytes]:
    if not shas:
        return {}
    unique = list(dict.fromkeys(shas))
    blobs: dict[str, bytes] = {}
    for start in range(0, len(unique), CAT_FILE_BATCH_SIZE):
        batch = unique[start : start + CAT_FILE_BATCH_SIZE]
        payload = ("\n".join(batch) + "\n").encode("ascii")
        res = _run_git(root, ["cat-file", "--batch"], input_bytes=payload)
        if res.returncode != 0:
            raise RuntimeError(
                f"git cat-file --batch exited {res.returncode}: {res.stderr.decode(errors='replace')}"
            )
        out = res.stdout
        pos = 0
        out_len = len(out)
        for sha in batch:
            nl = out.find(b"\n", pos)
            if nl == -1:
                raise RuntimeError(f"missing cat-file header for {sha}")
            header = out[pos:nl].decode("ascii", errors="replace").strip()
            parts = header.split()
            if len(parts) != 3 or parts[0] != sha or parts[1] != "blob":
                raise RuntimeError(f"unexpected cat-file header for {sha}: {header!r}")
            size = int(parts[2])
            body_start = nl + 1
            body_end = body_start + size
            if body_end >= out_len or out[body_end : body_end + 1] != b"\n":
                raise RuntimeError(f"truncated blob for {sha}")
            blobs[sha] = out[body_start:body_end]
            pos = body_end + 1
    return blobs


def go_tidy_needed(root: str, base: str) -> bool:
    if not base or base.startswith("-"):
        return True

    # Resolve both base and HEAD to concrete 40-character commit SHAs before diffing.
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

    # An unchanged `.go` symlink can still change imports when its non-Go target changes.
    if _has_non_regular_go_files(root, base_sha) or _has_non_regular_go_files(root, head_sha):
        return True

    # Inspect all changed .go files using full, unambiguous blob SHAs.
    raw = _run_git(root, ["diff", "--raw", "--no-abbrev", "-z", base_sha, head_sha, "--", ":(glob)**/*.go"])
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
            return True
        if idx >= len(parts):
            return True
        idx += 1  # consume path
        if status != "M":
            return True
        if old_mode not in REGULAR_MODES or new_mode not in REGULAR_MODES:
            return True
        if len(old_sha) != 40 or len(new_sha) != 40:
            return True
        if old_sha == new_sha:
            continue
        modified_pairs.append((old_sha, new_sha))

    if not modified_pairs:
        return False

    shas = [sha for pair in modified_pairs for sha in pair]
    blobs = _read_blobs(root, shas)

    for old_sha, new_sha in modified_pairs:
        if _header_bytes(blobs[old_sha]) != _header_bytes(blobs[new_sha]):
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
