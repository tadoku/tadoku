#!/usr/bin/env bash
# Runs tools/ci/check_pr_diff.sh against throwaway repositories for the rules that judge an edit to existing files
# (labels, fixtures, dev configuration, go.mod, Kustomization, e2e cleanup, migration log, ADRs).
set -euo pipefail

script="$(cd "$(dirname "$0")" && pwd)/check_pr_diff.sh"
# CI exports the pull request's labels; each case sets the overrides it tests.
unset REFORMAT AUTH_BUNDLED TLA_UNAFFECTED
failures=0

# edit <want> <name> <env> <path=base-content>... -- <path=new-content | path=>...: commits the base files,
# then writes the new contents (an empty value deletes the file) and runs the check with env (VAR=value or -).
edit() {
  local want=$1 name=$2 env=$3 repo spec
  shift 3
  repo=$(mktemp -d)
  git -C "$repo" init -q
  while [[ $1 != -- ]]; do
    mkdir -p "$(dirname "$repo/${1%%=*}")"
    printf '%b' "${1#*=}" >"$repo/${1%%=*}"
    shift
  done
  shift
  git -C "$repo" add -A
  git -C "$repo" -c user.name=t -c user.email=t@example.invalid commit -qm base --allow-empty
  for spec; do
    mkdir -p "$(dirname "$repo/${spec%%=*}")"
    if [[ -z ${spec#*=} ]]; then rm "$repo/${spec%%=*}"; else printf '%b' "${spec#*=}" >"$repo/${spec%%=*}"; fi
  done
  local got=pass
  [[ $env == - ]] && env=IGNORED=1
  (cd "$repo" && env "$env" "$script" HEAD >/dev/null 2>&1) || got=fail
  if [[ $got != "$want" ]]; then
    echo "FAIL: $name: got $got, want $want"
    failures=$((failures + 1))
  fi
  rm -rf "$repo"
}

jwks=services/tadoku-api/e2e/testdata/authentication.jwks.json
edit fail "fixture JWKS key removed" - "$jwks="'{"keys":[{"kid":"a"},{"kid":"b"}]}\n' -- \
  "$jwks="'{"keys":[{"kid":"a"}]}\n'
edit pass "fixture JWKS key added" - "$jwks="'{"keys":[{"kid":"a"}]}\n' -- \
  "$jwks="'{"keys":[{"kid":"a"},\n{"kid":"b"}]}\n'
edit fail "Kratos endpoint added to runtime code" - services/x/a.go='package x\n' -- \
  services/x/a.go='package x\n\nconst u = "http://kratos-admin/admin/identities"\n'
edit fail "Kratos reference added to a manifest" - k8s/dev/a.yaml='a: 1\n' -- k8s/dev/a.yaml='a: http://kratos:4434\n'
edit pass "Kratos named in a test or page" - services/x/a_test.go='package x\n' -- \
  services/x/a_test.go='package x\n\n// Kratos is offline.\n' services/x/README.md='Kratos is offline.\n'
edit fail "fixture password literal" - scripts/dev/x.sh='true\n' -- \
  scripts/dev/x.sh='true\nexport TADOKU_DEV_ADMIN_''PASSWORD=hunter2\n'
edit fail "fixture email literal in YAML" - .dev/x.yaml='a: 1\n' -- .dev/x.yaml='a: 1\nTADOKU_DEV_READER_''EMAIL: me@x.test\n'
edit pass "fixture credential from a variable" - scripts/dev/x.sh='true\n' -- \
  scripts/dev/x.sh='true\nTADOKU_DEV_ADMIN_EMAIL="$ADMIN_EMAIL" run\nTADOKU_DEV_ADMIN_PASSWORD=${P:-x}\nP="${TADOKU_DEV_ADMIN_''PASSWORD:-x}"\n'
edit pass "fake fixture credential in a test" - tools/a.test.mjs='export {}\n' -- \
  tools/a.test.mjs='const env = { TADOKU_DEV_ADMIN_''EMAIL: "a@example.test" }\n'
edit fail "local override under .dev" - .dev/config.yaml='a: 1\n' -- .dev/config.local.yaml='a: 2\n'
edit fail "override in a .dev subdirectory" - .dev/config.yaml='a: 1\n' -- .dev/local/config.yaml='a: 2\n'
edit fail "JSON config under .dev" - .dev/config.yaml='a: 1\n' -- .dev/config.json='{}\n'
edit pass "new workload under .dev" - .dev/config.yaml='a: 1\n' -- .dev/tadoku-cron.yaml='a: 2\n' .dev/x.bzl='x = 1\n' \
  .dev/BUILD.bazel='exports_files(["tadoku-cron.yaml"])\n'
edit pass "new task under .dev" - .dev/config.yaml='a: 1\n' -- .dev/cron.yaml='a: 2\n' \
  .dev/config.yaml='a: 1\ntasks:\n  cron:\n    manifest: .dev/cron.yaml\n'
edit fail "private override YAML under .dev" - .dev/config.yaml='a: 1\n' -- .dev/alice-local.yaml='a: 2\n'
edit fail "secret value in bazelrc" - .bazelrc='build --jobs=4\n' -- \
  .bazelrc='build --jobs=4\nbuild --action_env=NPM_''TOKEN=abc123\n'
edit fail "secret value in a nested bazelrc" - x/.bazelrc='build --jobs=4\n' -- \
  x/.bazelrc='build --jobs=4\ntest --test_env=DB_''PASSWORD=pw\n'
edit pass "secret passed through by name" - .bazelrc='build --jobs=4\n' -- \
  .bazelrc='build --jobs=4\nbuild --action_env=NPM_TOKEN\nbuild --action_env=TOKEN_FILE=$HOME/x\n'
gomod='module x\n\nrequire (\n\tgithub.com/a/direct v1.0.0\n)\n\nrequire (\n\tgithub.com/b/promoted v1.2.0 // indirect\n)\n'
edit fail "promoted dependency changes version" - go.mod="$gomod" -- \
  go.mod='module x\n\nrequire (\n\tgithub.com/a/direct v1.0.0\n\tgithub.com/b/promoted v1.3.0\n)\n'
edit pass "promoted dependency keeps its version" - go.mod="$gomod" -- \
  go.mod='module x\n\nrequire (\n\tgithub.com/a/direct v1.0.0\n\tgithub.com/b/promoted v1.2.0\n)\n'
edit pass "direct dependency upgraded" - go.mod="$gomod" -- \
  go.mod='module x\n\nrequire (\n\tgithub.com/a/direct v1.1.0\n)\n\nrequire (\n\tgithub.com/b/promoted v1.2.0 // indirect\n)\n'
kust=k8s/dev/base/kustomization.yaml
images='images:\n  - name: api\n    newName: ghcr.io/tadoku/api\n    newTag: latest\n    digest: sha256:aa\n'
edit fail "Image Updater tag selection edited in the Kustomization" - "$kust=$images" -- \
  "$kust=${images/newTag: latest/newTag: v2}"
edit fail "Image Updater image name edited in the Kustomization" - "$kust=$images" -- \
  "$kust=${images/ghcr.io\/tadoku\/api/ghcr.io\/tadoku\/api2}"
edit pass "image added to the Kustomization" - "$kust=$images" -- \
  "$kust=$images"'  - name: email\n    newName: ghcr.io/tadoku/email\n    newTag: latest\n'
edit pass "image removed from the Kustomization" - "$kust=$images"'  - name: email\n    newName: ghcr.io/tadoku/email\n    newTag: latest\n' -- \
  "$kust=$images"
edit fail "tag selection removed from an image in the Kustomization" - "$kust=$images" -- "$kust=${images/    newTag: latest\\n/}"
edit pass "one image swapped for another in the Kustomization" - "$kust=$images" -- \
  "$kust=images:\n  - name: email\n    newName: ghcr.io/tadoku/email\n    newTag: latest\n"
edit fail "tag selection edited with newTag before name" - "$kust=images:\n  - newTag: latest\n    name: api\n" -- \
  "$kust=images:\n  - newTag: candidate\n    name: api\n"
edit pass "digest written back in the Kustomization" - "$kust=$images" -- "$kust=${images/sha256:aa/sha256:bb}"
edit fail "shared SQL fixture deleted" - scripts/dev/seed/users.sql='select 1;\n' -- scripts/dev/seed/users.sql=
edit fail "shared SQL fixture renamed" - scripts/dev/seed/users.sql='select 1;\n' -- \
  scripts/dev/seed/users.sql= scripts/dev/seed/people.sql='select 1;\n'
edit pass "shared SQL fixture edited" - scripts/dev/seed/users.sql='select 1;\n' -- scripts/dev/seed/users.sql='select 2;\n'
cleanup=services/tadoku-api/internal/testpostgres/cleanup.sql
edit fail "cascade in the test cleanup" - "$cleanup=truncate a;\n" -- "$cleanup=truncate a;\ntruncate b cascade;\n"
edit pass "cascade in a cleanup comment" - "$cleanup=truncate a;\n" -- "$cleanup=truncate a;\n-- never cascade\n"
edit fail "table discovery in testpostgres" - services/tadoku-api/internal/testpostgres/db.go='package testpostgres\n' -- \
  services/tadoku-api/internal/testpostgres/db.go='package testpostgres\n\nconst q = "select from information_schema.tables"\n'
edit fail "uppercase table discovery in the test cleanup" - "$cleanup=truncate a;\n" -- "$cleanup=truncate a;\nSELECT tablename FROM PG_TABLES;\n"
edit pass "table discovery in a testpostgres test" - services/tadoku-api/internal/testpostgres/db.go='package testpostgres\n' -- \
  services/tadoku-api/internal/testpostgres/db_test.go='package testpostgres\n\nconst q = "select from pg_tables"\n'
log=services/tadoku-api/MIGRATION_LOG.md
edit fail "migration log note without a checkbox" - "$log=# Log\n\n- [ ] a\n" -- "$log=# Log\n\n- [ ] a\n- b\n"
edit pass "migration log checkboxes" - "$log=# Log\n\n- [ ] a\n" -- "$log=# Log\n\n- [x] a\n- [ ] b\n\n## Later\n"
edit fail "whitespace-only change" - pkg/a.go='package pkg\n\nvar a = 1\n' -- pkg/a.go='package pkg\n\nvar  a = 1\n\n'
edit pass "whitespace-only change under the reformat label" REFORMAT=true pkg/a.go='package pkg\n\nvar a = 1\n' -- \
  pkg/a.go='package pkg\n\nvar  a = 1\n'
edit pass "dedent in Python changes behaviour" - tools/a.py='if x:\n    a()\n    b()\n' -- tools/a.py='if x:\n    a()\nb()\n'
edit pass "re-nesting a YAML key changes behaviour" - k8s/a.yaml='a: 1\nspec:\n  c: 3\nb: 2\n' -- \
  k8s/a.yaml='a: 1\nspec:\n  c: 3\n  b: 2\n'
edit pass "re-indenting Starlark changes behaviour" - tools/a.bzl='def f(x):\n    if x:\n        a()\n    return 1\n' -- \
  tools/a.bzl='def f(x):\n    if x:\n        a()\n        return 1\n'
edit pass "re-nesting a TLA+ conjunct changes behaviour" - spec/A.tla='Next == \\/ /\\ a\n        /\\ b\n' -- \
  spec/A.tla='Next == \\/ /\\ a\n     /\\ b\n'
edit pass "whitespace change with an edit" - pkg/a.go='package pkg\n\nvar a = 1\n' -- pkg/a.go='package pkg\n\nvar  a = 2\n'
edit pass "whitespace-only change to a generated file" - pkg/a.go='// Code generated by x. DO NOT EDIT.\nvar a = 1\n' -- \
  pkg/a.go='// Code generated by x. DO NOT EDIT.\nvar  a = 1\n'
http=services/tadoku-api/transport/http
edit fail "authentication change bundled with a feature" - "$http/authentication.go=package http\n" \
  services/tadoku-api/features/logs/a.go='package logs\n' -- \
  "$http/authentication.go=package http\n\nvar a = 1\n" services/tadoku-api/features/logs/a.go='package logs\n\nvar a = 1\n'
edit fail "ban enforcement change bundled with a feature" - "$http/banned_users.go=package http\n" -- \
  "$http/banned_users.go=package http\n\nvar a = 1\n" frontend/x.ts='export {}\n'
edit fail "shared ban policy change bundled with a feature" - services/tadoku-api/internal/permissions/checker.go='package permissions\n' \
  -- services/tadoku-api/internal/permissions/checker.go='package permissions\n\nvar a = 1\n' \
  services/tadoku-api/features/logs/a.go='package logs\n'
edit pass "authentication change with its tests and docs" - "$http/authentication.go=package http\n" -- \
  "$http/authentication.go=package http\n\nvar a = 1\n" "$http/authentication_test.go=package http\n" \
  services/tadoku-api/internal/callbackauth/a.go='package callbackauth\n' docs/docs/auth.md='# Auth\n' \
  services/tadoku-api/e2e/testdata/Auth/golden.http='HTTP/1.1 200\n'
edit pass "authentication change under the auth-bundled label" AUTH_BUNDLED=true "$http/authentication.go=package http\n" -- \
  "$http/authentication.go=package http\n\nvar a = 1\n" services/tadoku-api/features/logs/a.go='package logs\n'
adr=docs/docs/adr
adr_ok='# [003] Title\n\n- Status: proposed\n- Author: @a\n- Date: 2026-01-01\n\n## Context\n\n## Considered options\n\n'
adr_ok+='## Decision\n\n## Outcome\n'
edit fail "ADR without a number" - "$adr/001-a.md=# a\n" -- "$adr/new-design.md=# New design\n"
edit pass "ADR from the template with the next number" - "$adr/001-a.md=# a\n" "$adr/002-b.md=# b\n" -- "$adr/003-c.md=$adr_ok"
edit fail "ADR skips a number" - "$adr/001-a.md=# a\n" "$adr/002-b.md=# b\n" -- "$adr/004-c.md=${adr_ok/003/004}"
edit fail "ADR reuses a number" - "$adr/001-a.md=# a\n" "$adr/002-b.md=# b\n" -- "$adr/002-c.md=${adr_ok/003/002}"
edit fail "ADR without its Date" - "$adr/001-a.md=# a\n" "$adr/002-b.md=# b\n" -- "$adr/003-c.md=${adr_ok/- Date/- When}"
edit fail "ADR without an Outcome" - "$adr/001-a.md=# a\n" "$adr/002-b.md=# b\n" -- \
  "$adr/003-c.md=${adr_ok/Outcome/Consequences}"
edit pass "existing ADR edited" - "$adr/001-a.md=# a\n" -- "$adr/001-a.md=# a\n\nMore.\n"

layout=tools/ci/gopolicy/test-layout-allowlist.txt
edit fail "test-layout allowlist entry added" - "$layout=# Files.\na_test.go\n" -- "$layout=# Files.\na_test.go\nb_test.go\n"
edit fail "test-layout allowlist entry renamed" - "$layout=a_test.go\n" -- "$layout=c_test.go\n"
edit pass "test-layout allowlist entry removed" - "$layout=a_test.go\nb_test.go\n" -- "$layout=b_test.go\n"
edit pass "test-layout allowlist sorted and commented" - "$layout=b_test.go\na_test.go\n" -- "$layout=# Sorted.\na_test.go\nb_test.go\n"
edit pass "test-layout allowlist created" - README.md='x\n' -- "$layout=a_test.go\n"
escapes=frontend/packages/lint/type-escapes.txt
edit fail "frontend assertion allowlisted twice" - "$escapes=a.ts cast x\n" -- "$escapes=a.ts cast x\na.ts cast x\n"
edit fail "frontend assertion replaced" - "$escapes=a.ts cast x\n" -- "$escapes=b.ts cast y\n"
edit pass "frontend assertion removed" - "$escapes=a.ts cast x\n" -- "$escapes="
switches=frontend/packages/lint/incomplete-switches.txt
edit fail "missing case moved to another switch" - "$switches=a.ts first code b\n" -- "$switches=a.ts second code b\n"
edit pass "one missing case fixed" - "$switches=a.ts first code b\na.ts first code c\n" -- "$switches=a.ts first code c\n"
sizes=services/tadoku-api/spec/unbounded-request-fields.txt
edit fail "unbounded request field allowlisted" - "$sizes=# Fields.\nA.b\n" -- "$sizes=# Fields.\nA.b\nX body.c\n"
edit pass "unbounded request field bounded" - "$sizes=A.b\nX body.c\n" -- "$sizes=A.b\n"
edit pass "authentication test converted and its allowlist line deleted" - "$layout=$http/authentication_test.go\n" \
  "$http/authentication_test.go=package http\n" -- "$layout=\n" "$http/authentication_test.go=package http_test\n"

[[ $failures -eq 0 ]] && echo "check_pr_diff edits: all cases pass"
exit "$failures"
