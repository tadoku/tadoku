#!/usr/bin/env python3
"""Usage: tools/ci/check_repo_rules.py [repository]  (default: this checkout)

Checks rules that hold for the whole tree, tracked and untracked files alike:
- Tadoku API, with its worker, is the only backend. services/ holds only the directories and Go binaries in
  SERVICES and BINARIES; a new one needs the maintainer's review of this list.
- Development scripts (scripts/dev/, tools/ shell scripts, the Makefile) call kubectl only through
  kube() { kubectl --context homelab-talos-prod "$@"; }, so a bare kubectl is the violation. Allowed: that definition,
  command -v / require_cmd kubectl, kubectl config, comment lines, *_test.sh and testdata/ stand-ins, and a line ending
  in "# bare kubectl: <reason>", the reason plain text without double quotes, backticks or ;&| (a backgrounded
  function's $! is a subshell, not kubectl).
- scripts/dev/ names no production namespace (tdk-prod-*), host (*.tadoku.app URLs), PlanetScale or prod image tag.
- One pnpm version: every packageManager, Dockerfile pnpm@, pnpm/action-setup version, Renovate's required
  constraints.pnpm and the dev image's pnpm archive in MODULE.bazel equals frontend/package.json's packageManager.
- Each frontend/patches/ file has a pnpm.patchedDependencies entry in frontend/package.json and the reverse, and the
  patched version is in frontend/pnpm-lock.yaml. Delete a patch with its entry once the dependency no longer needs it.
- A go_test that depends on rapid (property tests) is tagged no-cache, so each run draws fresh seeds, and passes
  -rapid.nofailfile in args; no other go_test is tagged no-cache.
- TLA+ models: each .cfg in services/tadoku-api/spec/tla has exactly one tlc_test, which runs TLC (bazel test
  //services/tadoku-api/spec/tla/... runs every CI model; manual targets run by name), no sh_test there runs TLC
  directly, no model uses PlusCal, and no model has a clock variable: let a lease or deadline lapse through its
  own action so TLC tries it at every point.
- race-bazel.yaml's service images equal build-bazel.yaml's, which the runner Pods pre-pull.
- Every PostgreSQL image (CI, tools/test-services.sh, perf, the dev Jobs and their E2E, migration-incident, the dev
  tenant image in MODULE.bazel, under its major tag only) is build-bazel.yaml's, pinned by digest to the version
  production runs.
- OpenAPI fragments are named paths/<source>[-<area>].yaml and schemas/<source>[-<area>].yaml after a key of root.yaml's
  x-tadoku-sources in kebab case: every operation in a paths fragment has that x-tadoku-source, and every schema in a
  schemas fragment carries that source's prefix. scripts/generate-openapi.sh lists them and their headers.
- go.mod lists direct dependencies in its first require block and only // indirect ones after it; go mod tidy
  keeps the markers right, MODULE.bazel's use_repo is checked by Bazel itself.
- .dev/ tasks take *_PASSWORD, *_SECRET, *_TOKEN and *_API_KEY environment variables from a secretKeyRef, never a
  literal value.
"""

import ast
import json
from pathlib import Path
import re
import subprocess
import sys

import yaml


SERVICES = {"common", "image-webhook-gateway", "tadoku-api", "tadoku-email", "token-reflector"}
BINARIES = {"services/common/migrate-recovery", "services/common/migrate-runner", "services/image-webhook-gateway",
            "services/tadoku-api/cmd/tadoku-api", "services/tadoku-api/cmd/tadoku-tenant",
            "services/tadoku-api/cmd/tadoku-worker", "services/token-reflector"}
TLA = "services/tadoku-api/spec/tla"
PRODUCTION = re.compile(r"\btdk-prod-|planetscale|psdb\.cloud|\bpscale\b|https?://([\w-]+\.)*tadoku\.app\b|:prod\b", re.I)
KUBE_HELPER = re.compile(r'\s*kube\(\) \{ kubectl --context \S+ "\$@"; \}')
KUBECTL_OK = re.compile(r"(command -v|require_cmd) kubectl\b|\bkubectl config\b")
CLOCK = re.compile(r"(?i)clock|^ticks?$|^(current_?)?time$")  # a per-process now reading is not a clock


def targets(text):
    """Each top-level rule call in a BUILD file as (rule, attributes), where an attribute is every string literal in
    its value, following the file's top-level assignments; that reads lists, concatenation and select() alike."""
    tree, names, always_names, dicts = ast.parse(text), {}, {}, {}

    def strings(node):
        found = []
        for child in ast.walk(node):
            if isinstance(child, ast.Constant) and isinstance(child.value, str):
                found.append(child.value)
            elif isinstance(child, ast.Name):
                found += names.get(child.id, [])
        return found

    def always(node):
        """The strings every configuration gets: a select() contributes only what all of its branches share."""
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == "select":
            choices = node.args[0] if node.args else None
            choices = dicts.get(choices.id) if isinstance(choices, ast.Name) else choices
            if not isinstance(choices, ast.Dict):
                return []  # unreadable: guarantees nothing
            branches = [set(always(value)) for value in choices.values]
            return sorted(set.intersection(*branches)) if branches else []
        if isinstance(node, ast.BinOp):
            return always(node.left) + always(node.right)
        if isinstance(node, (ast.List, ast.Tuple)):
            return [value for element in node.elts for value in always(element)]
        if isinstance(node, ast.Name):
            return always_names.get(node.id, [])
        return strings(node)

    rules = []
    for node in tree.body:
        if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
            names[node.targets[0].id] = strings(node.value)
            always_names[node.targets[0].id] = always(node.value)
            if isinstance(node.value, ast.Dict):
                dicts[node.targets[0].id] = node.value
        if isinstance(node, ast.Expr) and isinstance(node.value, ast.Call) and isinstance(node.value.func, ast.Name):
            attributes = {kw.arg: strings(kw.value) for kw in node.value.keywords}
            # "always:args" holds the args every configuration passes, for rules that require one.
            attributes.update({f"always:{kw.arg}": always(kw.value) for kw in node.value.keywords})
            rules.append((node.value.func.id, attributes))
    return rules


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
        if (re.match(r"(scripts/dev|tools)/.*\.(sh|bash)$|Makefile$", path) or path.startswith(
                "scripts/dev/") and "." not in path.rsplit("/", 1)[1] or path.startswith("tools/") and
                "." not in path.rsplit("/", 1)[1] and re.match(r"#!.*\b(ba)?sh\b", read(path))) and \
                not re.search(r"_test\.sh$|/testdata/", path):
            for number, line in enumerate(read(path).splitlines(), 1):
                if not KUBE_HELPER.fullmatch(line) and not line.lstrip().startswith("#") and \
                        not re.search(r"# bare kubectl: (?=\S)[^\"`;&|]+$", line) and \
                        re.search(r"\bkubectl\b", KUBECTL_OK.sub("", line)):
                    errors.append(f"{path}:{number}: call kubectl through kube() {{ kubectl --context homelab-talos-prod "
                                  '"$@"; }, or end the line with "# bare kubectl: <reason>" if it must not run in a function.')
        if path.startswith("scripts/dev/"):
            for number, line in enumerate(read(path).splitlines(), 1):
                if PRODUCTION.search(line):
                    errors.append(f"{path}:{number}: names a production namespace, host, PlanetScale or prod image; "
                                  "development provisioning uses no production data or credentials.")

    def steps(node):  # workflow step mappings
        if isinstance(node, dict):
            yield from (step for step in node.get("steps") or [] if isinstance(step, dict))
            for value in node.values():
                if isinstance(value, (dict, list)):
                    yield from steps(value)
        elif isinstance(node, list):
            for value in node:
                yield from steps(value)

    pnpm = re.search(r"pnpm@([^+\s]+)", json.loads(read("frontend/package.json")).get("packageManager", ""))[1]
    for path in files:
        found = []
        if path in ("package.json", "docs/package.json", "frontend/package.json"):
            found = re.findall(r'"packageManager"\s*:\s*"pnpm@([^+"]+)', read(path)) or ["none"]
        elif Path(path).name.startswith("Dockerfile"):
            text = read(path)
            found = re.findall(r"pnpm@([^\s'\"&;|]+)", text)  # latest, a range or $ARG is not the pin
            # `npm install -g pnpm` or `corepack prepare pnpm` without a version installs whatever is latest.
            if re.search(r"(?:npm\s+(?:install|i|add)|corepack\s+(?:prepare|install|use))\s+(?:-\S+\s+)*pnpm(?![@\w-])", text):
                found.append("none")
        elif path == "renovate.json":  # JSON5: read the pin as text; without it Renovate falls back to pnpm@latest
            found = re.findall(r'"pnpm"\s*:\s*"([\d.]+)"', read(path)) or ["none"]
        elif path == "MODULE.bazel":  # the dev image's pnpm
            found = re.findall(r"pnpm/-/pnpm-(\d+(?:\.\d+)*)\.tgz", read(path))
        elif path.startswith(".github/workflows/"):
            found = [str((step.get("with") or {})["version"]) for step in steps(yaml.safe_load(read(path)))
                     if str(step.get("uses", "")).startswith("pnpm/action-setup") and "version" in (step.get("with") or {})]
        errors += [f"{path}: pins pnpm {version}; frontend/package.json's packageManager is pnpm@{pnpm}. Keep one "
                   "pnpm version everywhere." for version in found if version != pnpm]

    package = json.loads(read("frontend/package.json"))
    patched = package.get("pnpm", {}).get("patchedDependencies", {})
    patches = {path.removeprefix("frontend/") for path in files if path.startswith("frontend/patches/")}
    lock = read("frontend/pnpm-lock.yaml") if "frontend/pnpm-lock.yaml" in files else ""
    lock = (re.search(r"^packages:(.*?)(?=^\S|\Z)", lock, re.M | re.S) or [None, ""])[1]  # not patchedDependencies:
    locked = set(re.findall(r"^  '?([^'\s]+?)'?:\s*$", lock, re.M))
    for dependency, patch in patched.items():
        if patch not in patches:
            errors.append(f"frontend/package.json: patchedDependencies names {patch}, which does not exist.")
        if dependency not in locked and not any(key.startswith(dependency + "@") for key in locked):
            errors.append(f"frontend/package.json: {dependency} is patched but not in pnpm-lock.yaml; delete the "
                          "patch and its entry, or update both to the locked version.")
    for patch in sorted(patches - set(patched.values())):
        errors.append(f"frontend/{patch}: no patchedDependencies entry applies this patch; delete it.")

    rules = {}  # //package:name -> (rule, attributes, BUILD file)
    for path in files:
        if Path(path).name in ("BUILD.bazel", "BUILD"):
            for rule, attributes in targets(read(path)):
                if attributes.get("name"):
                    rules[f"//{path.rpartition('/')[0]}:{attributes['name'][0]}"] = (rule, attributes, path)
    rapid = {}

    def uses_rapid(label):  # directly or through the repository's own libraries
        if label not in rapid:
            rapid[label] = False
            package = label[2:].split(":")[0]
            attributes = rules.get(label, ("", {}))[1]
            rapid[label] = any(dep.endswith("@net_pgregory_rapid//:rapid") or uses_rapid(
                f"//{package}{dep}" if dep.startswith(":") else f"//{package}:{dep}" if not dep.startswith(("//", "@"))
                else dep if ":" in dep else f"{dep}:{dep.rsplit('/', 1)[-1]}")
                for dep in attributes.get("deps", []) + attributes.get("embed", []))
        return rapid[label]

    for label, (rule, attributes, path) in sorted(rules.items()):
        if rule != "go_test":
            continue
        name, tags, args = label.split(":")[1], attributes.get("tags", []), attributes.get("always:args", [])
        if uses_rapid(label) and "no-cache" not in attributes.get("always:tags", []):
            errors.append(f"{path}: {name} runs property tests; tag it no-cache so every run draws new seeds.")
        if uses_rapid(label) and "-rapid.nofailfile" not in args:
            errors.append(f"{path}: {name} runs property tests; pass -rapid.nofailfile in its args.")
        if not uses_rapid(label) and "no-cache" in tags:
            errors.append(f"{path}: {name} is tagged no-cache without property tests; cache its results.")

    if any(path.startswith(f"{TLA}/") for path in files):
        builds = [path for path in files if path.startswith(f"{TLA}/") and Path(path).name in ("BUILD.bazel", "BUILD")]
        # tlc_test configs below spec/tla
        configs = [str(Path(path).parent.relative_to(TLA) / (attributes.get("config") or [""])[0]) for path in builds
                   for rule, attributes in targets(read(path)) if rule == "tlc_test"]
        for path in files:
            relative = path[len(TLA) + 1:]
            if re.fullmatch(rf"{TLA}/.+\.cfg", path) and configs.count(relative) != 1:
                errors.append(f"{path}: needs exactly one tlc_test in its spec/tla package, not {configs.count(relative)}.")
        for path in builds:
            if any("tlc_test.sh" in str(attributes.get("srcs")) or "tla2tools" in str(attributes)
                   for rule, attributes in targets(read(path)) if rule == "sh_test"):
                errors.append(f"{path}: run TLC only through the tlc_test macro in tlc.bzl, not a raw sh_test.")
    for path in files:
        if not re.fullmatch(rf"{TLA}/.+\.tla", path):
            continue
        text = read(path)
        if re.search(r"--(fair\s+)?algorithm\b", text):
            errors.append(f"{path}: write plain TLA+, not PlusCal.")
        code = re.sub(r"\\\*.*", "", re.sub(r"\(\*.*?\*\)", " ", text, flags=re.S))
        for name in re.findall(r"\w+", " ".join(re.findall(r"^\s*VARIABLES?\s+(\w+(?:\s*,\s*\w+)*)", code, re.M))):
            if CLOCK.search(name):
                errors.append(f"{path}: {name} models a clock; let a lease or deadline lapse through its own action.")

    def images(path):
        return sorted(re.findall(r"^\s+image:\s*(\S+)", read(path), re.M)) if path in files else []
    if images(".github/workflows/race-bazel.yaml") != images(".github/workflows/build-bazel.yaml"):
        errors.append(".github/workflows/race-bazel.yaml: its service images differ from build-bazel.yaml's; keep them "
                      "identical, since the runner Pods pre-pull those.")

    postgres = [image for image in images(".github/workflows/build-bazel.yaml") if image.startswith("postgres:")]
    for path in files if postgres else []:
        if path.startswith("tools/ci/check_repo_rules"):  # its fixtures
            continue
        text = read(path)
        found = [m.removeprefix("docker.io/library/") for m in re.findall(
            r"(?<![\w.-])(?:docker\.io/library/)?postgres(?::[\w.-]+)?@sha256:\w+|(?<![\w./-])postgres:\d[\w.-]*(?!@)",
            text)]
        want = postgres[0]
        if path == "MODULE.bazel":  # the tenant image's base; gopolicy's dev-image-pin wants a major-version tag
            want = re.sub(r":(\d+)[^@]*@", r":\1@", want)
            pulls = [dict(re.findall(r'(\w+) = "([^"]*)"', pull)) for pull in re.findall(r"oci\.pull\(([^)]*)\)", text)]
            found += [f"postgres:{p.get('tag')}@{p.get('digest')}" for p in pulls
                      if p.get("image", "").endswith("/library/postgres")]
        errors += [f"{path}: pins {image}; every PostgreSQL image is build-bazel.yaml's {want}, the version "
                   "production runs. Change them together." for image in found if image != want]

    def env(node):  # every env entry in a parsed YAML document
        if isinstance(node, dict):
            for key, value in node.items():
                yield from (item for item in value if isinstance(item, dict)) if key == "env" and isinstance(value, list) else ()
                yield from env(value)
        elif isinstance(node, list):
            for value in node:
                yield from env(value)

    for path in files:
        if re.fullmatch(r"\.dev/[^/]+\.ya?ml", path):
            for item in (item for document in yaml.safe_load_all(read(path)) for item in env(document)):
                name = str(item.get("name", ""))
                if re.search(r"(PASSWORD|SECRET|TOKEN|API_KEY|SECRET_KEY)$", name) and "secretKeyRef" not in (
                        item.get("valueFrom") or {}):
                    errors.append(f"{path}: take {name} from a secretKeyRef, not a literal value.")
                if re.fullmatch(r"TADOKU_DEV_(ADMIN|READER)_(EMAIL|PASSWORD)", name) and "value" in item:
                    errors.append(f"{path}: {name} is a fixture credential; take it from a secretKeyRef or set it outside Git.")

    blocks = re.findall(r"^require\s*\((.*?)^\)|^require\s+(\S+ \S+.*)$", read("go.mod"), re.M | re.S) \
        if "go.mod" in files else []
    for index, (block, single) in enumerate(blocks):
        for line in (line for line in (block or single).splitlines() if line.strip() and not line.strip().startswith("//")):
            if ("// indirect" in line) != (index > 0):
                errors.append(f"go.mod: {line.strip()} belongs in the {'second' if index == 0 else 'first'} require "
                              "block: direct dependencies first, then one block of // indirect ones.")

    spec = "services/tadoku-api/spec/openapi"
    if f"{spec}/root.yaml" in files:
        block = re.search(r"^x-tadoku-sources:\n((?:  .*\n|\n)*)", read(f"{spec}/root.yaml"), re.M)
        sources = re.findall(r"^  (\w+):", block[1] if block else "", re.M)
        kebab = {source: re.sub(r"(?<!^)(?=[A-Z])", "-", source).lower() for source in sources}
        for path in files:
            match = re.fullmatch(rf"{spec}/(paths|schemas)/([^/]+)\.yaml", path)
            if not match:
                continue
            owners = [s for s in sources if match[2] == kebab[s] or match[2].startswith(kebab[s] + "-")]
            owners = [max(owners, key=lambda s: len(kebab[s]))] if owners else []  # the longest source prefix
            fragment = yaml.safe_load(read(path)) or {}
            if match[1] == "paths":
                used = re.findall(r"'x-tadoku-source': '?(\w+)", str(fragment))
            else:
                used = [max((s for s in sources if str(name).startswith(s)), key=len, default=str(name))
                        for name in (fragment.get("components") or {}).get("schemas") or {}]
            for source in sorted(set(used) - set(owners)) if owners else ["none"]:
                errors.append(f"{path}: name a fragment <source>[-<area>] after the x-tadoku-source of everything in "
                              f"it ({', '.join(owners) or 'no source matches its name'}); it holds {source}.")

    for error in errors:
        print(f"::error::{error}")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
