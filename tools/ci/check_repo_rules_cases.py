"""More check_repo_rules.py cases (check_repo_rules_test.py is at the file size limit), as (want, name, changes, fragment)."""


def more_cases(TLA, RAPID_TEST, BASE):
    return [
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
    ]
