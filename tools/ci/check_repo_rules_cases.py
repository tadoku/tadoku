"""More check_repo_rules.py cases (check_repo_rules_test.py is at the file size limit), as (want, name, changes, fragment)."""


def more_cases(TLA, RAPID_TEST, BASE):
    return [
        ("fail", "bare kubectl in a dev script", {"scripts/dev/x.sh": "kubectl -n tdk-dev-data get pods\n"}, "kube()"),
        ("fail", "kubectl with a context outside the helper",
         {"scripts/dev/x.sh": "kubectl --context homelab-talos-prod get ns\n"}, "kube()"),
        ("fail", "kubectl inside an echoed command substitution",
         {"scripts/dev/x.sh": 'echo "Seeding $(kubectl get namespace default -o name)"\n'}, "kube()"),
        ("fail", "kubectl in an extensionless dev script", {"scripts/dev/branch-x": "kubectl get pods\n"}, "kube()"),
        ("fail", "kubectl in a tools shell script", {"tools/x.sh": "pods=$(kubectl get pods | wc -l)\n"}, "kube()"),
        ("fail", "kubectl in an extensionless bash tool", {"tools/x": "#!/usr/bin/env bash\nkubectl get pods\n"}, "kube()"),
        ("pass", "kubectl named in an extensionless Python tool",
         {"tools/y": "#!/usr/bin/env python3\nprint('kubectl get pods')\n"}, ""),
        ("fail", "kubectl in the Makefile", {"Makefile": "dev:\n\tkubectl apply -k k8s/dev/base\n"}, "kube()"),
        ("fail", "require_cmd then kubectl", {"scripts/dev/x.sh": "require_cmd kubectl && kubectl delete namespace x\n"},
         "kube()"),
        ("fail", "kubectl config then a cluster call", {"scripts/dev/x.sh": "kubectl config view && kubectl get ns\n"},
         "kube()"),
        ("fail", "kubectl after the helper definition on its line",
         {"scripts/dev/x.sh": 'kube() { kubectl --context homelab-talos-prod "$@"; }; kubectl get pods\n'}, "kube()"),
        ("fail", "a helper that pins no context", {"scripts/dev/x.sh": 'kube() { kubectl "$@"; }\n'}, "kube()"),
        ("fail", "a bare kubectl marker without a reason", {"scripts/dev/x.sh": "kubectl get pods  # bare kubectl:\n"},
         "kube()"),
        ("fail", "a bare kubectl marker followed by more code",
         {"scripts/dev/x.sh": 'echo "# bare kubectl: quoted"; kubectl get pods\n'}, "kube()"),
        ("pass", "kubectl through the helper, checked for, in kubeconfig edits, comments and marked lines",
         {"scripts/dev/x.sh": 'kube() { kubectl --context homelab-talos-prod "$@"; }\nkube get pods\n'
          'command -v kubectl >/dev/null\nKUBECONFIG="$tmp" kubectl config use-context dev\n  # kubectl get pods\n'
          'kubectl --context "$c" port-forward pod/x :5432 &  # bare kubectl: $! must be the kubectl PID\n'}, ""),
        ("pass", "kubectl in a production ops script", {"scripts/ops/x.sh": "kubectl -n tdk-prod-data get pods\n"}, ""),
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
        ("fail", "-rapid.nofailfile in a select() held by a variable",
         {"services/tadoku-api/features/authz/BUILD.bazel": 'ARGS = select({"@platforms//os:windows": ["-rapid.nofailfile"], '
          '"//conditions:default": []})\n\n' + RAPID_TEST.replace('["-rapid.nofailfile"]', "ARGS")}, "nofailfile"),
        ("pass", "-rapid.nofailfile in a variable",
         {"services/tadoku-api/features/authz/BUILD.bazel": 'ARGS = ["-rapid.nofailfile"]\n\n' +
          RAPID_TEST.replace('["-rapid.nofailfile"]', "ARGS")}, ""),
        ("fail", "pnpm@latest in a Dockerfile", {"frontend/apps/webv3/Dockerfile": "RUN npm install -g pnpm@latest\n"}, "pnpm"),
        ("fail", "fixture credential as a literal .dev env value",
         {".dev/tenant.yaml": "env:\n  - name: TADOKU_DEV_ADMIN_EMAIL\n    value: admin@example.test\n"}, "TADOKU_DEV"),
        ("pass", "fixture credential from a secretKeyRef",
         {".dev/tenant.yaml": "env:\n  - name: TADOKU_DEV_ADMIN_EMAIL\n    valueFrom:\n      secretKeyRef:\n        name: x\n"}, ""),
        ("fail", "nested TLC configuration without a target", {f"{TLA}/jobs/Jobs.cfg": "INIT Init\n"}, "tlc_test"),
        ("pass", "nested TLC configuration with a target in its own package",
         {f"{TLA}/jobs/Jobs.cfg": "INIT Init\n", f"{TLA}/jobs/BUILD.bazel":
          'tlc_test(\n    name = "jobs_test",\n    config = "Jobs.cfg",\n    spec = "Jobs.tla",\n)\n'}, ""),
        ("fail", "clock in a nested TLA+ spec",
         {f"{TLA}/jobs/Jobs.tla": "---- MODULE Jobs ----\nVARIABLE clock\n\nInit == TRUE\n====\n"}, "clock"),
        ("fail", "corepack prepare pnpm@latest", {"frontend/apps/webv3/Dockerfile": "RUN corepack prepare pnpm@latest --activate\n"}, "pnpm"),
        ("fail", "pnpm range in a Dockerfile", {"frontend/apps/webv3/Dockerfile": "RUN npm i -g pnpm@^9.0.0\n"}, "pnpm"),
        ("fail", "pnpm from a build argument",
         {"frontend/apps/webv3/Dockerfile": "ARG PNPM=9.0.0\nRUN npm install -g pnpm@$PNPM\n"}, "pnpm"),
        ("fail", "pnpm/action-setup version latest",
         {".github/workflows/x.yaml": "jobs:\n  a:\n    steps:\n      - uses: pnpm/action-setup@v4\n        with:\n"
          "          version: latest\n"}, "pnpm"),
        ("fail", "orphan configuration beside a BUILD file", {f"{TLA}/BUILD.bazel": None, f"{TLA}/BUILD":
         BASE[f"{TLA}/BUILD.bazel"], f"{TLA}/Orphan.cfg": "INIT Init\n"}, "tlc_test"),
        ("fail", "select() over a dict held by a variable",
         {"services/tadoku-api/features/authz/BUILD.bazel": 'OPTIONS = {"@platforms//os:windows": ["-rapid.nofailfile"], '
          '"//conditions:default": []}\n\n' + RAPID_TEST.replace('["-rapid.nofailfile"]', "select(OPTIONS)")}, "nofailfile"),
        ("fail", "pnpm/action-setup version in a flow mapping",
         {".github/workflows/x.yaml": "jobs:\n  a:\n    steps:\n      - uses: pnpm/action-setup@v4\n"
          "        with: {version: 9.15.0}\n"}, "pnpm"),
        ("fail", "pnpm prerelease in packageManager", {"docs/package.json": '{"packageManager": "pnpm@10.10.0-rc.1"}\n'}, "pnpm"),
        ("fail", "dotted path fragment name", {"services/tadoku-api/spec/openapi/paths/authz.v2.yaml":
         "paths:\n  /x:\n    get:\n      x-tadoku-source: Immersion\n"}, "x-tadoku-source"),
        ("pass", "a dev Job on CI's PostgreSQL", {".dev/x.yaml": "image: docker.io/library/postgres:17@sha256:aa\n",
         "x.cjs": "const server = 'postgres://postgres:postgres@db/postgres'\n"}, ""),
        ("fail", "a dev Job on another PostgreSQL digest",
         {".dev/x.yaml": "image: docker.io/library/postgres@sha256:bb\n"}, "PostgreSQL"),
        ("fail", "an unpinned PostgreSQL tag", {"k8s/x.cjs": "run('docker', ['pull', 'postgres:18'])\n"}, "PostgreSQL"),
        ("fail", "the tenant image on another PostgreSQL", {"MODULE.bazel": BASE["MODULE.bazel"] +
         'oci.pull(\n    digest = "sha256:aa",\n    image = "index.docker.io/library/postgres",\n    tag = "18",\n)\n'},
         "PostgreSQL"),
        ("fail", "an unpinned PostgreSQL tag behind a registry",
         {".dev/x.yaml": "image: mirror.gcr.io/library/postgres:18\n"}, "PostgreSQL"),
        ("pass", "a PostgreSQL host and port", {"x.sh": "url=postgres://u:p@postgres:5432/db host=postgres:5432\n"}, ""),
        ("pass", "the tenant image on CI's PostgreSQL under its major tag", {"MODULE.bazel": BASE["MODULE.bazel"] +
         'oci.pull(\n    digest = "sha256:aa",\n    image = "index.docker.io/library/postgres",\n    tag = "17",\n)\n'}, ""),
    ]
