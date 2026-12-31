#!/usr/bin/env bash

# Prints docs_only=true when a pull request changes nothing but docs, docs_only=false otherwise.
# Any doubt (another event, no merge commit, an empty diff) answers false, so the e2e suite runs.
# HEAD is the merge commit GitHub makes for a pull request: against its first parent, the base,
# the diff is the whole pull request. --no-renames lists a moved file under its old path too.

set -uo pipefail

docs='^([^/]+\.md|LICENSE|adr/.*|\.github/readme/.*)$'

answer=false
if [[ "${GITHUB_EVENT_NAME:-}" == pull_request ]] && git rev-parse --verify --quiet 'HEAD^2' >/dev/null; then
  if files=$(git diff --name-only --no-renames 'HEAD^1' HEAD) && [[ -n "$files" ]]; then
    grep -qvE "$docs" <<< "$files" || answer=true
  fi
fi

echo "docs_only=$answer"
