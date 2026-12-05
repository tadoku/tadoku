#!/usr/bin/env bash
# Handlers return errors; transport/http/errors.go alone maps them to 5xx statuses.
set -euo pipefail

if grep -rnE '5[0-9]{2}[A-Za-z]*Response\{' services/tadoku-api/transport/http --include='*.go'; then
  echo "::error::Return the error from the handler and let transport/http/errors.go choose the status."
  exit 1
fi
