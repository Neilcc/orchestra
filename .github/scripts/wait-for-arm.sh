#!/usr/bin/env bash
# Only retry an explicitly selected, single-job Mac check if GitHub never
# allocated the machine. A failed build or smoke test must fail this job.
set -euo pipefail
[[ $ARM_RUN =~ ^[0-9]+$ ]]
api() { gh api "repos/$GH_REPO/$1"; }
retries=0
while :; do
  info=$(api "actions/runs/$ARM_RUN")
  jq -e --arg repo "$GH_REPO" '
    .event=="workflow_dispatch" and .head_branch=="main" and
    .head_repository.full_name==$repo and .path==".github/workflows/macos.yml"
  ' <<<"$info" >/dev/null
  status=$(jq -r .status <<<"$info")
  echo "ARM run $ARM_RUN: $status, capacity retries: $retries"
  if [[ $status != completed ]]; then sleep 45; continue; fi
  if jq -e '.conclusion=="success"' <<<"$info" >/dev/null; then break; fi
  jobs=$(api "actions/runs/$ARM_RUN/jobs")
  if jq -e 'any(.jobs[]; (.name | endswith("arm64)")) and .conclusion=="success")' <<<"$jobs" >/dev/null; then break; fi
  id=$(jq -er '
    select(.total_count==1) | .jobs[0] |
    select(.name=="app (arm64)" and .conclusion=="cancelled" and (.steps|length)==0) | .id
  ' <<<"$jobs")
  api "check-runs/$id/annotations" | jq -e 'any(.[]; .message | contains("The job was not acquired by Runner"))' >/dev/null
  if (( retries >= 4 )); then echo "No hosted Mac acquired after four retries"; exit 1; fi
  gh api -X POST "repos/$GH_REPO/actions/runs/$ARM_RUN/rerun-failed-jobs"
  retries=$((retries+1))
  sleep 45
done
