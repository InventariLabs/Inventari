#!/usr/bin/env bash
# Runs one file check of the pre-commit hook, except while a merge is being committed.
#
# The checks run in the development stack, and a merge is often committed where no stack
# runs: a checkout detached for a merge, or a colleague's tree before `make dev-up`. Git
# falls back to the pre-commit hook for a merge commit, so without this guard every
# container check refuses the commit with `service "…" is not running`, and a real merged
# -tree failure cannot be told apart from the environment. The merged tree is still judged
# by the pre-push gate, and the commit-msg hook still checks the message.
set -euo pipefail

if [ -e "$(git rev-parse --git-path MERGE_HEAD)" ]; then
    exit 0
fi

exec "$@"
