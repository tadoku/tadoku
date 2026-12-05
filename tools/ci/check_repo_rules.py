#!/usr/bin/env python3
"""Usage: tools/ci/check_repo_rules.py [repository]  (default: this checkout)

Checks rules that hold for the whole tree, tracked and untracked files alike:
- Tadoku API, with its worker, is the only backend. services/ holds only the directories and Go binaries in
  SERVICES and BINARIES; a new one needs the maintainer's review of this list.
- Development scripts (scripts/dev/, infra/dev/, tools/, the Makefile) pass kubectl a --context, directly or
  through a helper such as kube() { kubectl --context homelab-talos-dev "$@"; }.
- scripts/dev/ names no production namespace (tdk-prod-*), host (*.tadoku.app URLs), PlanetScale or prod image tag.
- One pnpm version: every packageManager, Dockerfile pnpm@, pnpm/action-setup version and Renovate's constraints.pnpm
  equals frontend/package.json's packageManager.
- Each frontend/patches/ file has a pnpm.patchedDependencies entry in frontend/package.json and the reverse, and the
  patched version is in frontend/pnpm-lock.yaml. Delete a patch with its entry once the dependency no longer needs it.
- A go_test that depends on rapid (property tests) is tagged no-cache, so each run draws fresh seeds, and passes
  -rapid.nofailfile in args; no other go_test is tagged no-cache.
- TLA+ models: each .cfg in services/tadoku-api/spec/tla has exactly one tlc_test, which runs TLC (bazel test
  //services/tadoku-api/spec/tla/... runs every CI model; manual targets run by name), no sh_test there runs TLC
  directly, no model uses PlusCal, and no model has a clock variable: let a lease or deadline lapse through its
  own action so TLC tries it at every point.
- race-bazel.yaml's service images equal build-bazel.yaml's, which the runner Pods pre-pull.
- scripts/dev/bootstrap-gitops-secrets.sh writes no file: generated keys go only into development Secrets.
- OpenAPI fragments are named paths/<source>[-<area>].yaml and schemas/<source>[-<area>].yaml after a key of root.yaml's
  x-tadoku-sources in kebab case: every operation in a paths fragment has that x-tadoku-source, and every schema in a
  schemas fragment carries that source's prefix. scripts/generate-openapi.sh lists them and their headers.
- go.mod lists direct dependencies in its first require block and only // indirect ones after it; go mod tidy
  keeps the markers right, MODULE.bazel's use_repo is checked by Bazel itself.
- .dev/ tasks take password, secret and token environment variables from a secretKeyRef, never a literal value.
"""

import ast
import itertools
import json
from pathlib import Path
import re
import subprocess
import sys

SERVICES = {"common", "image-webhook-gateway", "tadoku-api", "tadoku-email", "token-reflector"}
BINARIES = {"services/common/migrate-recovery", "services/common/migrate-runner", "services/image-webhook-gateway",
            "services/tadoku-api/cmd/tadoku-api", "services/tadoku-api/cmd/tadoku-tenant",
            "services/tadoku-api/cmd/tadoku-worker", "services/token-reflector"}
TLA = "services/tadoku-api/spec/tla"
PRODUCTION = re.compile(r"\btdk-prod-|planetscale|psdb\.cloud|\bpscale\b|https?://([\w-]+\.)*tadoku\.app\b|:prod\b", re.I)
KUBECTL = re.compile(r"(?:^|[\s;&|(`])kubectl\s+(?!config\b)")
CLOCK = re.compile(r"(?i)clock|^ticks?$|^(current_?)?time$")  # a per-process now reading is not a clock


def calls(text, name):
    """The keyword arguments of each top-level call to name in a BUILD file. Values are evaluated through the file's
    top-level assignments and list concatenation; anything else, such as a select(), becomes Unknown."""
    tree, names = ast.parse(text), {}

    def value(node):
        if isinstance(node, ast.Constant):
            return node.value
        if isinstance(node, ast.List):
            return [value(item) for item in node.elts]
        if isinstance(node, ast.Name):
            return names.get(node.id, Unknown(node.id))
        if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
            left, right = value(node.left), value(node.right)
            if isinstance(left, list) and isinstance(right, list):
                return left + right
        return Unknown(ast.unparse(node))

    found = []
    for node in tree.body:
        if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
            names[node.targets[0].id] = value(node.value)
        if isinstance(node, ast.Expr) and isinstance(node.value, ast.Call) and getattr(node.value.func, "id", "") == name:
            found.append({kw.arg: value(kw.value) for kw in node.value.keywords})
    return found


class Unknown(str):
    """A BUILD attribute the check cannot evaluate statically."""


def main():
    root = Path(sys.argv[1] if len(sys.argv) > 1 else
                subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True,
                               check=True).stdout.strip())
    listed = subprocess.run(["git", "-C", root, "ls-files", "-z", "-co", "--exclude-standard"], capture_output=True,
                            text=True, check=True).stdout.split("\0")
    files = sorted(path for path in listed if path and (root / path).is_file())
    errors = []

    def read(path):
        return (root / path).read_text(errors="replace")

    for path in files:
        parts = path.split("/")
        if parts[0] == "services" and len(parts) > 2 and parts[1] not in SERVICES:
            errors.append(f"{path}: services/{parts[1]} is a new backend; Tadoku API and its worker are the only "
                          "backend. Add a feature to services/tadoku-api instead.")
        if path.startswith("services/") and path.endswith(".go") and not path.endswith("_test.go") and \
                re.search(r"^package main\b", read(path), re.M) and path.rsplit("/", 1)[0] not in BINARIES:
            errors.append(f"{path}: a new binary under services/ is a new backend; Tadoku API and its worker are the "
                          "only backend.")
        if re.match(r"(scripts/dev|infra/dev|tools)/.*\.(sh|bash)$|Makefile$", path) or (
                path.startswith(("scripts/dev/", "infra/dev/")) and "." not in path.rsplit("/", 1)[1]):
            for number, line in enumerate(read(path).splitlines(), 1):
                code = line.split("#", 1)[0] if not line.lstrip().startswith("#") else ""
                if KUBECTL.search(code) and "--context" not in code and not re.search(
                        r"(printf|echo|command -v|require_cmd)\b[^|;]*kubectl", code):
                    errors.append(f"{path}:{number}: pass kubectl --context homelab-talos-dev, or call it through a "
                                  "helper that does.")
        if path.startswith("scripts/dev/"):
            for number, line in enumerate(read(path).splitlines(), 1):
                if PRODUCTION.search(line):
                    errors.append(f"{path}:{number}: names a production namespace, host, PlanetScale or prod image; "
                                  "development provisioning uses no production data or credentials.")

    pnpm = re.search(r"pnpm@([\d.]+)", json.loads(read("frontend/package.json")).get("packageManager", ""))[1]
    for path in files:
        found = []
        if path in ("package.json", "docs/package.json", "frontend/package.json"):
            found = re.findall(r'"packageManager"\s*:\s*"pnpm@([\d.]+)', read(path)) or ["none"]
        elif Path(path).name.startswith("Dockerfile"):
            found = re.findall(r"pnpm@([\d.]+)", read(path))
        elif path == "renovate.json":
            found = re.findall(r'"pnpm"\s*:\s*"([\d.]+)"', read(path))  # Renovate allows JSON5
        elif path.startswith(".github/workflows/"):
            found = re.findall(r"pnpm/action-setup@\S*[^\n]*\n\s+with:\n(?:\s+\w[\w-]*:.*\n)*?\s+version:\s*['\"]?([\d.]+)",
                               read(path))
        errors += [f"{path}: pins pnpm {version}; frontend/package.json's packageManager is pnpm@{pnpm}. Keep one "
                   "pnpm version everywhere." for version in found if version != pnpm]

    package = json.loads(read("frontend/package.json"))
    patched = package.get("pnpm", {}).get("patchedDependencies", {})
    patches = {path.removeprefix("frontend/") for path in files if path.startswith("frontend/patches/")}
    lock = read("frontend/pnpm-lock.yaml") if "frontend/pnpm-lock.yaml" in files else ""
    lock = (re.search(r"^packages:(.*?)(?=^\S|\Z)", lock, re.M | re.S) or [None, ""])[1]  # not patchedDependencies:
    for dependency, patch in patched.items():
        if patch not in patches:
            errors.append(f"frontend/package.json: patchedDependencies names {patch}, which does not exist.")
        if f"{dependency}:" not in lock and f"'{dependency}':" not in lock:
            errors.append(f"frontend/package.json: {dependency} is patched but not in pnpm-lock.yaml; delete the "
                          "patch and its entry, or update both to the locked version.")
    for patch in sorted(patches - set(patched.values())):
        errors.append(f"frontend/{patch}: no patchedDependencies entry applies this patch; delete it.")

    for path in files:
        if Path(path).name not in ("BUILD.bazel", "BUILD"):
            continue
        for test in calls(read(path), "go_test"):
            deps, tags, args, name = (test.get(key, []) for key in ("deps", "tags", "args", "name"))
            unknown = [attr for attr, v in (("deps", deps), ("tags", tags), ("args", args))
                       if not isinstance(v, list) or any(isinstance(item, Unknown) for item in v)]
            if unknown:
                errors.append(f"{path}: write go_test {name}'s {', '.join(unknown)} as lists of string literals and "
                              "named lists, so this check can read them.")
                continue
            rapid = any(dep.endswith("@net_pgregory_rapid//:rapid") for dep in deps)
            if rapid and "no-cache" not in tags:
                errors.append(f"{path}: {name} runs property tests; tag it no-cache so every run draws new seeds.")
            if rapid and "-rapid.nofailfile" not in args:
                errors.append(f"{path}: {name} runs property tests; pass -rapid.nofailfile in its args.")
            if not rapid and "no-cache" in tags:
                errors.append(f"{path}: {name} is tagged no-cache without property tests; cache its results.")

    build = f"{TLA}/BUILD.bazel"
    if build in files:
        configs = [test.get("config") for test in calls(read(build), "tlc_test")]
        for path in files:
            if re.fullmatch(rf"{TLA}/[^/]+\.cfg", path) and configs.count(Path(path).name) != 1:
                errors.append(f"{path}: needs exactly one tlc_test in {build}, not {configs.count(Path(path).name)}.")
        if any("tlc_test.sh" in str(test.get("srcs")) or "tla2tools" in str(test) for test in calls(read(build), "sh_test")):
            errors.append(f"{build}: run TLC only through the tlc_test macro in tlc.bzl, not a raw sh_test.")
    for path in files:
        if not re.fullmatch(rf"{TLA}/[^/]+\.tla", path):
            continue
        text = read(path)
        if re.search(r"--(fair\s+)?algorithm\b", text):
            errors.append(f"{path}: write plain TLA+, not PlusCal.")
        block = re.search(r"^VARIABLES?\b(.*?)(?=^\s*$|^\S)", text, re.M | re.S)
        for name in re.findall(r"[A-Za-z_]\w*", re.sub(r"\\\*.*", "", block[1] if block else "")):
            if CLOCK.search(name):
                errors.append(f"{path}: {name} models a clock; let a lease or deadline lapse through its own action.")

    def images(path):
        return sorted(re.findall(r"^\s+image:\s*(\S+)", read(path), re.M)) if path in files else []
    if images(".github/workflows/race-bazel.yaml") != images(".github/workflows/build-bazel.yaml"):
        errors.append(".github/workflows/race-bazel.yaml: its service images differ from build-bazel.yaml's; keep them "
                      "identical, since the runner Pods pre-pull those.")

    bootstrap = "scripts/dev/bootstrap-gitops-secrets.sh"
    if bootstrap in files:
        for number, line in enumerate(read(bootstrap).splitlines(), 1):
            if re.search(r"\btee\b|(?<![<>&\d])>>?\s*(?!/dev/null\b|&)[\"'$A-Za-z/.~_]", line.split("#", 1)[0]):
                errors.append(f"{bootstrap}:{number}: the bootstrap writes no file; pipe generated keys straight "
                              "into development Secrets.")

    for path in files:
        if re.fullmatch(r"\.dev/[^/]+\.ya?ml", path):
            lines = read(path).splitlines()
            for number, line in enumerate(lines, 1):
                item = re.match(r"(\s*)- (?:\{\s*)?name:\s*['\"]?([A-Z0-9_]*(PASSWORD|SECRET|TOKEN)[A-Z0-9_]*)", line)
                if not item:
                    continue
                # The env entry: this line, plus deeper-indented lines for block style.
                body = [line] + list(itertools.takewhile(
                    lambda next_line: not next_line.strip() or len(next_line) - len(next_line.lstrip()) > len(item[1]),
                    lines[number:])) if "{" not in line else [line]
                if not re.search(r"valueFrom:\s*(\{\s*)?\n?\s*secretKeyRef:|valueFrom:\s*\{\s*secretKeyRef:",
                                 "\n".join(body)):
                    errors.append(f"{path}:{number}: take {item[2]} from a secretKeyRef, not a literal value.")

    blocks = re.findall(r"^require\s*\((.*?)^\)|^require\s+(\S+ \S+.*)$", read("go.mod"), re.M | re.S) \
        if "go.mod" in files else []
    for index, (block, single) in enumerate(blocks):
        for line in filter(str.strip, (block or single).splitlines()):
            if ("// indirect" in line) != (index > 0):
                errors.append(f"go.mod: {line.strip()} belongs in the {'second' if index == 0 else 'first'} require "
                              "block: direct dependencies first, then one block of // indirect ones.")

    spec = "services/tadoku-api/spec/openapi"
    if f"{spec}/root.yaml" in files:
        block = re.search(r"^x-tadoku-sources:\n((?:  .*\n|\n)*)", read(f"{spec}/root.yaml"), re.M)
        sources = re.findall(r"^  (\w+):", block[1] if block else "", re.M)
        kebab = {source: re.sub(r"(?<!^)(?=[A-Z])", "-", source).lower() for source in sources}
        for path in files:
            match = re.fullmatch(rf"{spec}/(paths|schemas)/([\w-]+)\.yaml", path)
            if not match:
                continue
            owners = [s for s in sources if match[2] == kebab[s] or match[2].startswith(kebab[s] + "-")]
            if match[1] == "paths":
                used = re.findall(r"x-tadoku-source:\s*(\w+)", read(path))
            else:
                used = [max((s for s in sources if name.startswith(s)), key=len, default=name)
                        for name in re.findall(r"^    (\w+):", read(path), re.M)]
            for source in sorted(set(used) - set(owners)) if owners else ["none"]:
                errors.append(f"{path}: name a fragment <source>[-<area>] after the x-tadoku-source of everything in "
                              f"it ({', '.join(owners) or 'no source matches its name'}); it holds {source}.")

    for error in errors:
        print(f"::error::{error}")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
