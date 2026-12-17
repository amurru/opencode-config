#!/usr/bin/env bash
# Report OpenCode Go shared-pool usage through the local OpenCode service.
# Uses the signed-in OpenCode Console workspace; no external API key is needed.
# Always exits 0 on a handled result; output starts with STATUS: OK, WARN, DEGRADE, or UNKNOWN.

set -u

USAGE_PATH="/api/experimental/usage/limits"

unknown() {
	echo "STATUS: UNKNOWN"
	echo "REASON: $1"
	echo "ACTION: $2"
	exit 0
}

if ! command -v opencode >/dev/null 2>&1; then
	unknown "opencode CLI is not available in PATH" "Ensure opencode is installed and on PATH, then retry."
fi

if ! command -v jq >/dev/null 2>&1; then
	unknown "jq is required to parse usage limits" "Install jq and retry."
fi

body=""
if ! body=$(opencode api get "$USAGE_PATH" 2>/dev/null); then
	unknown "failed to query local OpenCode service for usage limits" "Check the OpenCode service (opencode service status) and retry."
fi

if ! jq -e '.data | type == "object"' >/dev/null 2>&1 <<<"$body"; then
	unknown "this location is not signed in to an OpenCode Console workspace" "Sign in with /connect and retry."
fi

if ! jq -e '.data.go | type == "object"' >/dev/null 2>&1 <<<"$body"; then
	unknown "usage limits response has no OpenCode Go allowance" "Confirm the workspace has an active OpenCode Go subscription."
fi

status=$(jq -r '
  def limited($w): (.data.go[$w].limited // false);
  def pct($w): (.data.go[$w].percent // 0);
  if (limited("rolling") or limited("weekly") or limited("monthly")) then "DEGRADE"
  elif (pct("rolling") >= 90 or pct("weekly") >= 90 or pct("monthly") >= 100) then "DEGRADE"
  elif (pct("rolling") >= 80 or pct("weekly") >= 80 or pct("monthly") >= 80) then "WARN"
  else "OK" end
' <<<"$body")

workspace=$(jq -r '.data.workspace.name // "unknown"' <<<"$body")
rolling_pct=$(jq -r '.data.go.rolling.percent // "unknown"' <<<"$body")
rolling_limited=$(jq -r '.data.go.rolling.limited | if . == null then "unknown" else . end' <<<"$body")
rolling_reset=$(jq -r '(.data.go.rolling.resetsAt // "unknown") | if type == "number" then ((./1000 | floor) | gmtime | strftime("%Y-%m-%dT%H:%M:%SZ")) else "unknown" end' <<<"$body")
weekly_pct=$(jq -r '.data.go.weekly.percent // "unknown"' <<<"$body")
weekly_limited=$(jq -r '.data.go.weekly.limited | if . == null then "unknown" else . end' <<<"$body")
weekly_reset=$(jq -r '(.data.go.weekly.resetsAt // "unknown") | if type == "number" then ((./1000 | floor) | gmtime | strftime("%Y-%m-%dT%H:%M:%SZ")) else "unknown" end' <<<"$body")
monthly_pct=$(jq -r '.data.go.monthly.percent // "unknown"' <<<"$body")
monthly_limited=$(jq -r '.data.go.monthly.limited | if . == null then "unknown" else . end' <<<"$body")
monthly_reset=$(jq -r '(.data.go.monthly.resetsAt // "unknown") | if type == "number" then ((./1000 | floor) | gmtime | strftime("%Y-%m-%dT%H:%M:%SZ")) else "unknown" end' <<<"$body")

echo "STATUS: ${status}"
echo "WORKSPACE: ${workspace}"
echo "ROLLING: ${rolling_pct}% (limited=${rolling_limited}; resets ${rolling_reset})"
echo "WEEKLY: ${weekly_pct}% (limited=${weekly_limited}; resets ${weekly_reset})"
echo "MONTHLY: ${monthly_pct}% (limited=${monthly_limited}; resets ${monthly_reset})"

case "$status" in
WARN)
	echo "ACTION: Prefer cheaper workers and avoid unnecessary Full-lane runs; monitor before fan-out."
	;;
DEGRADE)
	echo "ACTION: Near or at cap. Pause paid Go work or wait for reset. Do not skip independent review or security on Full; reduce scope instead."
	;;
OK)
	echo "ACTION: Pool headroom looks sufficient."
	;;
esac
