#!/usr/bin/env python3
"""Runs tools/ci/check_repo_rules.py against throwaway trees: one violating and one allowed case per rule."""

from pathlib import Path
import subprocess
import sys
import tempfile

SCRIPT = Path(__file__).resolve().parent / "check_repo_rules.py"
TLA = "services/tadoku-api/spec/tla"
RAPID_TEST = '''go_test(
    name = "authz_test",
    args = ["-rapid.nofailfile"],
    tags = ["no-cache", "race"],
    deps = ["@net_pgregory_rapid//:rapid"],
)
'''
WORKFLOW = '''jobs:
  build:
    services:
      postgres:
        image: postgres:17@sha256:aa
    steps:
      - uses: pnpm/action-setup@b906affcce14559ad1aafd4ab0e942779e9f58b1 # v4
        with:
          version: 10.10.0
'''
BASE = {
    "services/tadoku-api/cmd/tadoku-api/main.go": "package main\n",
    "services/tadoku-api/features/logs/logs.go": "package logs\n",
    "services/token-reflector/main.go": "package main\n",
    "services/tadoku-email/package.json": "{}\n",
    "tools/ci/gopolicy/main.go": "package main\n",
    "scripts/dev/seed-db.sh": 'kubectl --context "$KUBE_CONTEXT" get pods\nrequire_cmd kubectl\n'
                              "printf 'kubectl is required\\n' >&2\n# kubectl get pods\n",
    "scripts/dev/bootstrap-gitops-secrets.sh": "kube() { kubectl --context homelab-talos-dev \"$@\"; }\n"
                                               "kube get secret x >/dev/null 2>&1\njq 'length > 0' <<<\"$x\"\n",
    "infra/dev/kubeconfig.sh": 'KUBECONFIG="$tmp" kubectl config use-context dev\ncommand -v kubectl\n',
    ".dev/tenant.yaml": "env:\n  - name: FIXTURE_PASSWORD\n    valueFrom:\n      secretKeyRef:\n        name: x\n"
                        "  - name: TENANT\n    value: tadoku/x\n",
    "package.json": '{"packageManager": "pnpm@10.10.0"}\n',
    "docs/package.json": '{"packageManager": "pnpm@10.10.0"}\n',
    "go.mod": "module x\n\ngo 1.26\n\nrequire (\n\tgithub.com/a/direct v1.0.0\n)\n\nrequire (\n\tgithub.com/b/x v1.0.0 // indirect\n)\n",
    "frontend/package.json": '{"packageManager": "pnpm@10.10.0+sha512.abc", "pnpm": {"patchedDependencies": '
                             '{"react-dom@18.2.0": "patches/react-dom@18.2.0.patch"}}}\n',
    "frontend/patches/react-dom@18.2.0.patch": "diff\n",
    "frontend/pnpm-lock.yaml": "patchedDependencies:\n  react-dom@18.2.0:\n    hash: x\n\npackages:\n\n  react-dom@18.2.0:\n"
                               "    resolution: {}\n",
    "frontend/apps/webv3/Dockerfile": "RUN corepack prepare pnpm@10.10.0 --activate\n",
    "renovate.json": '{"constraints": {"pnpm": "10.10.0"}}\n',
    "MODULE.bazel": 'http_archive(\n    urls = ["https://registry.npmjs.org/pnpm/-/pnpm-10.10.0.tgz"],\n)\n',
    ".github/workflows/build-bazel.yaml": WORKFLOW,
    ".github/workflows/race-bazel.yaml": WORKFLOW,
    "services/tadoku-api/features/authz/BUILD.bazel": RAPID_TEST,
    "tools/ci/setup/BUILD.bazel": 'sh_test(\n    name = "policies_test",\n    tags = ["external", "no-cache"],\n)\n',
    f"{TLA}/Jobs.tla": "---- MODULE Jobs ----\nVARIABLES\n    state,  \\* jobs.state\n    leaseAt \\* lease\n\nInit == TRUE\n====\n",
    f"{TLA}/Jobs.cfg": "INIT Init\n",
    f"{TLA}/Jobs_large.cfg": "INIT Init\n",
    f"{TLA}/BUILD.bazel": 'load(":tlc.bzl", "tlc_test")\n\ntlc_test(\n    name = "jobs_test",\n    config = "Jobs.cfg",\n'
                          '    spec = "Jobs.tla",\n)\n\ntlc_test(\n    name = "jobs_large_test",\n'
                          '    config = "Jobs_large.cfg",\n    spec = "Jobs.tla",\n    tags = ["manual"],\n)\n',
}
SPEC = "services/tadoku-api/spec/openapi"
BASE.update({
    f"{SPEC}/root.yaml": "x-tadoku-sources:\n  Immersion:\n    domain: immersion\n  AuthzProxy:\n    domain: authz\n",
    f"{SPEC}/paths/immersion-logs.yaml": "paths:\n  /logs:\n    get:\n      x-tadoku-source: Immersion\n",
    f"{SPEC}/schemas/authz-proxy.yaml": "components:\n  schemas:\n    AuthzProxyCheck:\n      type: object\n",
})
CASES = [
    # (want, name, changes, expected message fragment)
    ("pass", "the base tree", {}, ""),
    ("fail", "a new Go backend under services", {"services/search/main.go": "package main\n"}, "backend"),
    ("fail", "a new non-Go service", {"services/notifier/package.json": "{}\n"}, "backend"),
    ("pass", "a new tool binary", {"tools/ci/newcheck/main.go": "package main\n"}, ""),
    ("fail", "kubectl without a context", {"scripts/dev/x.sh": "kubectl -n tdk-dev-data get pods\n"}, "--context"),
    ("fail", "kubectl in a pipeline without a context",
     {"tools/x.sh": 'pods=$(kubectl get pods | wc -l)\n'}, "--context"),
    ("fail", "kubectl in the Makefile without a context", {"Makefile": "dev:\n\tkubectl apply -k k8s/dev/base\n"},
     "--context"),
    ("pass", "kubectl through a helper or with a context",
     {"scripts/dev/x.sh": 'kube() { kubectl --context homelab-talos-dev "$@"; }\nkube get pods\n'}, ""),
    ("fail", "production host in a development script",
     {"scripts/dev/x.sh": "curl https://api.tadoku.app/health\n"}, "production"),
    ("fail", "production namespace in a development script", {"scripts/dev/x.sh": "ns=tdk-prod-data\n"}, "production"),
    ("fail", "PlanetScale in a development script", {"scripts/dev/x.sh": "pscale branch list\n"}, "production"),
    ("pass", "fixture email on the production domain", {"scripts/dev/x.sh": "email=dev@tadoku.app\n"}, ""),
    ("fail", "pnpm version differs in a Dockerfile",
     {"frontend/apps/webv3/Dockerfile": "RUN corepack prepare pnpm@10.11.0 --activate\n"}, "pnpm"),
    ("fail", "pnpm version differs in a workflow",
     {".github/workflows/x.yaml": WORKFLOW.replace("10.10.0", "10.9.0")}, "pnpm"),
    ("fail", "pnpm version differs in Renovate", {"renovate.json": '{"constraints": {"pnpm": "10.9.0"}}\n'}, "pnpm"),
    ("fail", "pnpm version differs in a packageManager", {"package.json": '{"packageManager": "pnpm@9.0.0"}\n'}, "pnpm"),
    ("fail", "patch without a patchedDependencies entry", {"frontend/patches/left-pad@1.0.0.patch": "diff\n"}, "patch"),
    ("fail", "patchedDependencies entry without its patch", {"frontend/patches/react-dom@18.2.0.patch": None}, "patch"),
    ("fail", "patched version missing from the lockfile",
     {"frontend/pnpm-lock.yaml": "packages:\n  react-dom@18.3.0:\n    resolution: {}\n"}, "patch"),
    ("fail", "property-test target without no-cache",
     {"services/tadoku-api/features/authz/BUILD.bazel": RAPID_TEST.replace('"no-cache", ', "")}, "no-cache"),
    ("fail", "property-test target without -rapid.nofailfile",
     {"services/tadoku-api/features/authz/BUILD.bazel": RAPID_TEST.replace('"-rapid.nofailfile"', "")},
     "nofailfile"),
    ("fail", "no-cache go_test without property tests",
     {"services/tadoku-api/features/logs/BUILD.bazel": 'go_test(\n    name = "logs_test",\n    tags = ["no-cache"],\n)\n'},
     "no-cache"),
    ("fail", "TLC configuration without a target", {f"{TLA}/Jobs_replay.cfg": "INIT Init\n"}, "tlc_test"),
    ("fail", "TLC configuration with two targets",
     {f"{TLA}/BUILD.bazel": BASE[f"{TLA}/BUILD.bazel"].replace("Jobs_large.cfg", "Jobs.cfg")}, "tlc_test"),
    ("fail", "TLC run by a raw sh_test",
     {f"{TLA}/BUILD.bazel": BASE[f"{TLA}/BUILD.bazel"] + 'sh_test(\n    name = "raw",\n    srcs = ["tlc_test.sh"],\n)\n'},
     "tlc_test"),
    ("fail", "PlusCal algorithm", {f"{TLA}/Jobs.tla": BASE[f"{TLA}/Jobs.tla"].replace(
        "Init == TRUE", "(* --algorithm jobs\nbegin skip; end algorithm; *)\nInit == TRUE")}, "PlusCal"),
    ("fail", "clock variable", {f"{TLA}/Jobs.tla": BASE[f"{TLA}/Jobs.tla"].replace("leaseAt", "clock")}, "clock"),
    ("fail", "race workflow service image differs",
     {".github/workflows/race-bazel.yaml": WORKFLOW.replace("sha256:aa", "sha256:bb")}, "image"),
    ("fail", "bootstrap writes a key to a file",
     {"scripts/dev/bootstrap-gitops-secrets.sh": 'openssl genrsa 2048 > "$dir/key.pem"\n'}, "bootstrap"),
    ("fail", "bootstrap tees a key", {"scripts/dev/bootstrap-gitops-secrets.sh": "openssl genrsa 2048 | tee key.pem\n"},
     "bootstrap"),
    ("fail", "path fragment named after no source", {f"{SPEC}/paths/logs.yaml": "paths:\n  /x:\n    get:\n"
                                                     "      x-tadoku-source: Immersion\n"}, "x-tadoku-source"),
    ("fail", "path fragment with another source's operation", {f"{SPEC}/paths/immersion-logs.yaml":
     "paths:\n  /logs:\n    get:\n      x-tadoku-source: AuthzProxy\n"}, "x-tadoku-source"),
    ("fail", "schema without its fragment's source prefix", {f"{SPEC}/schemas/authz-proxy.yaml":
     "components:\n  schemas:\n    ImmersionLog:\n      type: object\n"}, "x-tadoku-source"),
    ("fail", "docs manifest without its pnpm pin", {"docs/package.json": "{}\n"}, "pnpm"),
    ("fail", "patched version only in the lockfile's patch metadata", {"frontend/pnpm-lock.yaml":
     "patchedDependencies:\n  react-dom@18.2.0:\n    hash: x\n\npackages: {}\n"}, "patch"),
    ("fail", "direct dependency in a later require block", {"go.mod": BASE["go.mod"].replace(
        "github.com/b/x v1.0.0 // indirect", "github.com/b/x v1.0.0")}, "require"),
    ("fail", "indirect dependency in the first require block", {"go.mod": BASE["go.mod"].replace(
        "github.com/a/direct v1.0.0\n", "github.com/a/direct v1.0.0\n\tgithub.com/c/y v1.0.0 // indirect\n")}, "require"),
    ("fail", "property-test dependency through a variable",
     {"services/tadoku-api/features/authz/BUILD.bazel": 'RAPID = ["@net_pgregory_rapid//:rapid"]\n\n'
      'go_test(\n    name = "authz_test",\n    deps = [":base"] + RAPID,\n)\n'}, "no-cache"),
    ("pass", "go_test with variable-backed attributes", {"services/tadoku-api/features/logs/BUILD.bazel":
     'LABEL = ":extra"\nTAGS = ["race"]\n\ngo_test(\n    name = "logs_test",\n    tags = TAGS,\n    deps = [":base", LABEL],\n)\n'}, ""),
    ("fail", "clock variable on a one-line declaration",
     {f"{TLA}/Jobs.tla": "---- MODULE Jobs ----\nVARIABLES state, clock\n\nInit == TRUE\n====\n"}, "clock"),
    ("fail", "pnpm version drift in a setup step with a name and id", {".github/workflows/x.yaml": WORKFLOW.replace(
        "# v4\n", "# v4\n        name: Install pnpm\n        id: pnpm\n").replace("10.10.0", "9.0.0")},
     "pnpm"),
    ("fail", "clock variable in a second declaration", {f"{TLA}/Jobs.tla": BASE[f"{TLA}/Jobs.tla"].replace(
        "\nInit == TRUE", "\nVARIABLE clock\n\nInit == TRUE")}, "clock"),
    ("fail", "credential value before its name", {".dev/tenant.yaml": "env:\n  - value: fixture-example\n    name: PGPASSWORD\n"},
     "secretKeyRef"),
    ("pass", "a token URL is not a credential", {".dev/tenant.yaml": "env:\n  - name: OAUTH_TOKEN_URL\n    value: http://x\n"}, ""),
    ("fail", "property-test dependency through a helper library",
     {"services/tadoku-api/features/logs/BUILD.bazel": 'go_library(\n    name = "prop",\n    deps = ["@net_pgregory_rapid//:rapid"],\n)\n\n'
      'go_test(\n    name = "logs_test",\n    deps = [":prop"],\n)\n'}, "no-cache"),
    ("pass", "go_test with platform-specific deps",
     {"services/tadoku-api/features/logs/BUILD.bazel": 'go_test(\n    name = "logs_test",\n'
      '    deps = select({"//conditions:default": []}),\n)\n'}, ""),
    ("fail", "Renovate without its pnpm constraint", {"renovate.json": '{"constraints": {}}\n'}, "pnpm"),
    ("fail", "dev image pnpm pin drift", {"MODULE.bazel": 'http_archive(\n    urls = ["https://registry.npmjs.org/pnpm/-/pnpm-10.11.0.tgz"],\n)\n'},
     "pnpm"),
    ("fail", "bootstrap writes a key with -out", {"scripts/dev/bootstrap-gitops-secrets.sh": "openssl genrsa -out key.pem 2048\n"},
     "bootstrap"),
    ("fail", "bootstrap writes a key with ssh-keygen -f",
     {"scripts/dev/bootstrap-gitops-secrets.sh": "ssh-keygen -t ed25519 -N '' -f key\n"}, "bootstrap"),
    ("pass", "bootstrap arithmetic and arrows", {"scripts/dev/bootstrap-gitops-secrets.sh":
     'if (( count > max )); then echo "a -> b"; fi\n'}, ""),
    ("fail", "patch whose package is only a lookalike in the lockfile", {"frontend/pnpm-lock.yaml":
     "packages:\n\n  preact-dom@18.2.0:\n    resolution: {}\n"}, "patch"),
    ("fail", "quoted schema name from another source", {f"{SPEC}/schemas/authz-proxy.yaml":
     "components:\n  schemas:\n    'ImmersionLog':\n      type: object\n"}, "x-tadoku-source"),
    ("fail", "clock variable after a blank line in the declaration",
     {f"{TLA}/Jobs.tla": "---- MODULE Jobs ----\nVARIABLES state,\n\n    clock\n\nInit == TRUE\n====\n"}, "clock"),
    ("pass", "a comment naming time inside the declaration",
     {f"{TLA}/Jobs.tla": "---- MODULE Jobs ----\nVARIABLES state, (* time is not modelled *) leaseAt\n\nInit == TRUE\n====\n"}, ""),
    ("fail", "bootstrap writes a key through an explicit descriptor",
     {"scripts/dev/bootstrap-gitops-secrets.sh": 'openssl genrsa 2048 1> "$dir/key.pem"\n'}, "bootstrap"),
    ("fail", "property-test dependency through a same-package label without a colon",
     {"services/tadoku-api/features/logs/BUILD.bazel": 'go_library(\n    name = "support",\n    deps = ["@net_pgregory_rapid//:rapid"],\n)\n\n'
      'go_test(\n    name = "logs_test",\n    deps = ["support"],\n)\n'}, "no-cache"),
    ("fail", "operation from a shorter source prefix in a longer source's fragment", {
        f"{SPEC}/root.yaml": BASE[f"{SPEC}/root.yaml"] + "  Authz:\n    domain: authz\n",
        f"{SPEC}/paths/authz-proxy.yaml": "paths:\n  /check:\n    get:\n      x-tadoku-source: Authz\n"}, "x-tadoku-source"),
    ("pass", "a comment in the indirect require block", {"go.mod": BASE["go.mod"].replace(
        "\tgithub.com/b/x v1.0.0 // indirect", "\t// Required by the transport.\n\tgithub.com/b/x v1.0.0 // indirect")}, ""),
    ("pass", "bootstrap message naming a placeholder", {"scripts/dev/bootstrap-gitops-secrets.sh":
     'echo "Refusing bootstrap: it needs --approved-by <name> of whoever approved it" >&2\n'}, ""),
    ("fail", "bootstrap redirect into a quoted path", {"scripts/dev/bootstrap-gitops-secrets.sh":
     'openssl genrsa 2048 > "key.pem"\n'}, "bootstrap"),
    ("pass", "a shell test in the TLA package that does not run TLC",
     {f"{TLA}/BUILD.bazel": BASE[f"{TLA}/BUILD.bazel"] + 'sh_test(\n    name = "lint",\n    srcs = ["lint.sh"],\n)\n'}, ""),
    ("fail", "flow-style literal password in a .dev task",
     {".dev/tenant.yaml": "env:\n  - {name: PGPASSWORD, value: example}\n"}, "secretKeyRef"),
    ("fail", ".dev credential from a ConfigMap", {".dev/tenant.yaml": "env:\n  - name: PGPASSWORD\n    valueFrom:\n"
                                                  "      configMapKeyRef:\n        name: x\n"}, "secretKeyRef"),
    ("fail", "literal password in a .dev task",
     {".dev/tenant.yaml": "env:\n  - name: FIXTURE_PASSWORD\n    value: hunter2\n"}, "secretKeyRef"),
    ("fail", "unpinned pnpm install in a Dockerfile",
     {"frontend/apps/webv3/Dockerfile": "RUN npm install -g pnpm && pnpm config set store-dir .pnpm-store\n"}, "pnpm"),
    ("pass", "pinned pnpm install followed by pnpm commands",
     {"frontend/apps/webv3/Dockerfile": "RUN npm install -g pnpm@10.10.0 && pnpm install --frozen-lockfile\n"}, ""),
    ("fail", "-rapid.nofailfile only in one select() branch",
     {"services/tadoku-api/features/authz/BUILD.bazel": RAPID_TEST.replace('["-rapid.nofailfile"]',
      '[] + select({"@platforms//os:windows": ["-rapid.nofailfile"], "//conditions:default": []})')}, "nofailfile"),
    ("pass", "-rapid.nofailfile in every select() branch",
     {"services/tadoku-api/features/authz/BUILD.bazel": RAPID_TEST.replace('["-rapid.nofailfile"]',
      'select({"@platforms//os:windows": ["-rapid.nofailfile"], "//conditions:default": ["-rapid.nofailfile"]})')}, ""),
    ("fail", "indented clock declaration",
     {f"{TLA}/Jobs.tla": "---- MODULE Jobs ----\n  VARIABLE clock\nVARIABLES state\n\nInit == TRUE\n====\n"}, "clock"),
    ("fail", "bootstrap write after a quoted hash",
     {"scripts/dev/bootstrap-gitops-secrets.sh": 'printf "# %s" "$value" > "$path"\n'}, "bootstrap"),
    ("pass", "bootstrap comment and quoted hash without a write",
     {"scripts/dev/bootstrap-gitops-secrets.sh": 'echo "# not a comment" >&2 # a comment > file\n'}, ""),
    ("fail", "bootstrap -out inside a quoted command substitution",
     {"scripts/dev/bootstrap-gitops-secrets.sh": 'key="$(openssl genpkey -algorithm ed25519 -out /tmp/k.pem && cat /tmp/k.pem)"\n'}, "bootstrap"),
    ("fail", "bootstrap tee inside a quoted command substitution",
     {"scripts/dev/bootstrap-gitops-secrets.sh": 'kube create secret generic x --from-literal=k="$(openssl rand -hex 32 | tee /tmp/k)"\n'}, "bootstrap"),
    ("fail", "bootstrap redirect inside a quoted command substitution",
     {"scripts/dev/bootstrap-gitops-secrets.sh": 'jwks="$(node gen.js 2>/tmp/err)"\n'}, "bootstrap"),
    ("fail", "bootstrap &> redirect", {"scripts/dev/bootstrap-gitops-secrets.sh": "openssl genrsa 2048 &>key.pem\n"}, "bootstrap"),
    ("fail", "bootstrap >| redirect", {"scripts/dev/bootstrap-gitops-secrets.sh": "openssl genrsa 2048 >| key.pem\n"}, "bootstrap"),
    ("pass", "bootstrap arrow function and quoted command output",
     {"scripts/dev/bootstrap-gitops-secrets.sh": 'kids="$(node -e "keys.map(k => k.kid)" 2>&1)"\n'}, ""),
]


def run(tree):
    return subprocess.run([sys.executable, str(SCRIPT), tree], capture_output=True, text=True)


def main():
    failures = 0
    for want, name, changes, fragment in CASES:
        with tempfile.TemporaryDirectory() as tree:
            for path, content in {**BASE, **changes}.items():
                target = Path(tree, path)
                if content is None:
                    target.unlink(missing_ok=True)
                    continue
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(content)
            subprocess.run(["git", "init", "-q", tree], check=True)
            result = run(tree)
            got = "pass" if result.returncode == 0 else "fail"
            output = result.stdout + result.stderr
            if got != want or (want == "fail" and fragment not in output):
                print(f"FAIL: {name}: got {got}, want {want} mentioning {fragment!r}\n{output}")
                failures += 1
    print("check_repo_rules: all cases pass" if not failures else f"check_repo_rules: {failures} failing cases")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
