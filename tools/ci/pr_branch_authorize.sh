#!/usr/bin/env bash
# Decides whether a pull_request_target event deploys, tears down or refuses a production branch, updates the
# deploy label and the sticky comment, and writes action, sha, pr and reason to GITHUB_OUTPUT. The authorize job
# stays checkout-free, so .github/workflows/pr-branch.yaml inlines this file as its run: script;
# tools/ci/pr_branch_authorize_test.sh fails unless both are byte-identical. Edit both together. It changes the
# label and comment only with EXECUTE=true, which the workflow sets; otherwise it prints those writes.
marker='<!-- tadoku-pr-branch -->'
write() {
  if [[ ${EXECUTE:-} == true ]]; then gh "$@"; else echo "dry run, would run: gh ${*:1:4}" >&2; fi
}
migrations=services/tadoku-api/migrations/
sha_shown=none
if [[ $HEAD_SHA =~ ^[0-9a-f]{40}$ ]]; then
  sha_shown=$HEAD_SHA
fi

# Writes the outputs and, unless STATE is empty, the sticky comment, then exits.
finish() {
  local action=$1 state=$2 reason=$3 sha=""
  if [[ $action == deploy ]]; then
    sha=$HEAD_SHA
  fi
  printf 'action=%s\nsha=%s\npr=%s\nreason=%s\n' "$action" "$sha" "$PR" "${reason//$'\n'/ }" \
    >>"$GITHUB_OUTPUT"
  echo "Decision: $action. $reason"

  if [[ $state == "tearing down" ]] && reports_teardown; then
    echo "::notice::The comment on #$PR already reports a teardown; it was kept."
  elif [[ -n $state ]]; then
    sticky "$marker
**Production branch: $state**

Commit: \`$sha_shown\`

$reason

[Workflow run]($GITHUB_SERVER_URL/$REPO/actions/runs/$GITHUB_RUN_ID)" ||
      echo "::warning::Could not post or update the pull request comment."
  fi
  exit 0
}

# Edits the bot's comment that starts with the marker, or posts it.
sticky() {
  local ids
  ids="$(gh api --paginate "repos/$REPO/issues/$PR/comments?per_page=100" \
    --jq ".[] | select(.user.login == \"github-actions[bot]\" and (.body | startswith(\"$marker\"))) | .id")" ||
    return 1
  if [[ -n $ids ]]; then
    write api -X PATCH "repos/$REPO/issues/comments/${ids%%$'\n'*}" -f body="$1" >/dev/null
  else
    write api -X POST "repos/$REPO/issues/$PR/comments" -f body="$1" >/dev/null
  fi
}

# Any deploy since a teardown replaced its report, and the teardown
# job still reports a branch it finds, so a plain teardown keeps the
# report. A refusal still writes its reason.
reports_teardown() {
  local reported
  reported="$(gh api --paginate "repos/$REPO/issues/$PR/comments?per_page=100" \
    --jq ".[] | select(.user.login == \"github-actions[bot]\" and (.body | startswith(\"$marker\")))
      | .body | split(\"\n\")[1]" | sed -n 1p)" || return 1
  [[ $reported == '**Production branch: torn down**' ||
    $reported == '**Production branch: torn down by containment**' ]]
}

# A refusal removes the label. A same-repository push or reopen also
# tears down, because the pull request may have a live deployment.
refuse() {
  local action=none state=refused
  if [[ $HEAD_REPO == "$REPO" && ($ACTION == synchronize || $ACTION == reopened) ]]; then
    action=teardown
    state="refused, tearing down"
  fi
  write api -X DELETE "repos/$REPO/issues/$PR/labels/deploy" >/dev/null ||
    echo "::warning::Could not remove the deploy label."
  finish "$action" "$state" "$1 The \`deploy\` label was removed."
}

# Only the admin and maintain roles are eligible. Any API error,
# including 404 for bots and unknown users, is ineligible.
eligible() {
  local role
  [[ -n $1 ]] || return 1
  role="$(gh api "repos/$REPO/collaborators/$1/permission" --jq .role_name)" || return 1
  [[ $role == admin || $role == maintain ]]
}

labelled() {
  jq -e 'any(.[]; . == "deploy")' <<<"$LABELS" >/dev/null
}

# Events that do not concern the deploy label exit before any check.
# Teardown is always allowed: it runs only main's code.
case $ACTION in
  labeled)
    [[ $LABEL == deploy ]] || finish none "" "The event does not concern the deploy label."
    ;;
  unlabeled)
    [[ $LABEL == deploy ]] || finish none "" "The event does not concern the deploy label."
    finish teardown "tearing down" "The \`deploy\` label was removed."
    ;;
  closed)
    labelled || finish none "" "The pull request has no deploy label."
    finish teardown "tearing down" "The pull request was closed."
    ;;
  synchronize | reopened)
    labelled || finish none "" "The pull request has no deploy label."
    ;;
  *)
    finish none "" "The event does not concern the deploy label."
    ;;
esac

[[ $HEAD_REPO == "$REPO" ]] || refuse "Pull requests from forks are never deployed."
[[ $PR_STATE == open ]] || refuse "The pull request is closed."
[[ $sha_shown != none ]] || refuse "The head commit is not a 40-character lowercase hexadecimal SHA."
eligible "$PR_AUTHOR" || refuse "The author \`$PR_AUTHOR\` is not an admin or maintainer."
eligible "$SENDER" || refuse "The sender \`$SENDER\` is not an admin or maintainer."
eligible "$TRIGGERING_ACTOR" ||
  refuse "The triggering actor \`$TRIGGERING_ACTOR\` is not an admin or maintainer."

# The files API lists the current head's files, so a head that moved
# since this event leaves the decision to the newer push's run.
touched="$(gh api --paginate "repos/$REPO/pulls/$PR/files?per_page=100" \
  --jq ".[] | [.filename, .previous_filename // empty] | any(startswith(\"$migrations\"))")" ||
  refuse "The changed files could not be listed."
current="$(gh api "repos/$REPO/pulls/$PR" \
  --jq '"\(.state) \(.head.sha) \(any(.labels[]; .name == "deploy")) \(.changed_files)"')" ||
  refuse "The pull request could not be read."
read -r state head_now labelled_now changed <<<"$current"
[[ $state == open ]] || finish none "" "Superseded: the pull request is $state."
[[ $labelled_now == true ]] || finish none "" "Superseded: the deploy label was removed."
[[ $head_now == "$HEAD_SHA" ]] || finish none "" "Superseded: the head moved to $head_now."

[[ $changed =~ ^[0-9]+$ ]] || refuse "The changed files could not be verified: no file count."
((changed <= 3000)) ||
  refuse "It changes $changed files, more than the 3000 the API lists, so migrations could not be checked."
listed="$(grep -c . <<<"$touched" || true)"
[[ $listed == "$changed" ]] ||
  refuse "The changed files could not be verified: the API listed $listed of $changed."
if grep -qx true <<<"$touched"; then
  refuse "It changes \`$migrations\`; migrations ship through the normal release first."
fi

finish deploy deploying "Every actor is an admin or maintainer and no migration changed."
