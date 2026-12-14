#!/usr/bin/env bash
# Staged security scan. Runs the available scanners for a lane and writes
# SARIF artifacts plus a summary. Scanners report CANDIDATES; the security
# agents verify them.
#
# Usage: security-scan.sh [--target DIR] [--out DIR] [--lane quick|medium|full] [--image IMAGE]
set -uo pipefail

target="."
out=""
lane="medium"
image=""

usage() {
	cat <<'EOF'
Usage: security-scan.sh [options]

  --target DIR   Project to scan (default: .)
  --out DIR      Artifact directory (default: <target>/.security-reports)
  --lane LANE    quick  - secrets + dependencies
                 medium - adds SAST (default)
                 full   - adds IaC, filesystem and optional image scan
  --image IMAGE  Container image to scan in the full lane (optional)
  -h, --help     Show this help

Lanes map to the security layer:
  secrets            gitleaks
  dependencies       osv-scanner
  SAST               semgrep
  IaC + filesystem   trivy
EOF
}

while [ $# -gt 0 ]; do
	case "$1" in
	--target)
		target="${2:?--target needs a value}"
		shift 2
		;;
	--out)
		out="${2:?--out needs a value}"
		shift 2
		;;
	--lane)
		lane="${2:?--lane needs a value}"
		shift 2
		;;
	--image)
		image="${2:?--image needs a value}"
		shift 2
		;;
	-h | --help)
		usage
		exit 0
		;;
	*)
		echo "unknown argument: $1" >&2
		usage >&2
		exit 2
		;;
	esac
done

case "$lane" in
quick | medium | full) ;;
*)
	echo "invalid lane: $lane (expected quick, medium or full)" >&2
	exit 2
	;;
esac
target=$(cd "$target" 2>/dev/null && pwd) || {
	echo "target directory not found" >&2
	exit 2
}
out="${out:-$target/.security-reports}"
mkdir -p "$out"

have() { command -v "$1" >/dev/null 2>&1; }

ran=()
skipped=()
failed=()
status=0

# Scanners conventionally exit 1 when they found something; that is still a
# completed run. Exit 1 without a report, or any other code, is a failure of
# the scanner itself rather than a finding.
run() {
	local name="$1"
	local artifact="$2"
	shift 2
	if ! have "$1"; then
		skipped+=("$name (missing $1)")
		return
	fi
	echo "== $name"
	if [ "$artifact" != "-" ]; then rm -f "$artifact"; fi
	"$@"
	local code=$?
	local ok=0
	if [ "$code" -eq 0 ]; then
		ok=1
	elif [ "$code" -eq 1 ] && [ "$artifact" != "-" ] && [ -s "$artifact" ]; then
		ok=1
	fi
	if [ "$ok" -eq 1 ]; then
		ran+=("$name")
	else
		failed+=("$name (exit $code)")
		status=1
	fi
}

echo "target: $target"
echo "lane:   $lane"
echo "out:    $out"

# Secrets: git history for repositories, plain files otherwise.
if git -C "$target" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
	run gitleaks "$out/gitleaks.sarif" gitleaks git "$target" --redact --no-banner -f sarif -r "$out/gitleaks.sarif"
else
	run gitleaks "$out/gitleaks.sarif" gitleaks dir "$target" --redact --no-banner -f sarif -r "$out/gitleaks.sarif"
fi

# Dependencies from manifests and lockfiles.
run osv-scanner "$out/osv.sarif" osv-scanner scan source -r --format sarif --output-file "$out/osv.sarif" "$target"

# SAST.
if [ "$lane" != "quick" ]; then
	run semgrep "$out/semgrep.sarif" semgrep --config p/security-audit --config p/secrets --metrics=off \
		--sarif --output "$out/semgrep.sarif" "$target"
fi

# IaC, filesystem vulnerabilities and a container image.
if [ "$lane" = "full" ]; then
	run trivy-fs "$out/trivy-fs.sarif" trivy fs --scanners vuln,misconfig,secret --format sarif \
		--output "$out/trivy-fs.sarif" --no-progress \
		--skip-dirs node_modules --skip-dirs .git --skip-dirs "$out" "$target"
	run trivy-config "$out/trivy-config.sarif" trivy config --format sarif \
		--output "$out/trivy-config.sarif" \
		--skip-dirs node_modules --skip-dirs .git --skip-dirs "$out" "$target"
	if [ -n "$image" ]; then
		run trivy-image "$out/trivy-image.sarif" trivy image --scanners vuln,secret --format sarif \
			--output "$out/trivy-image.sarif" --no-progress "$image"
	fi
fi

# Summary the agent reads first.
{
	echo "# Security scan"
	echo
	echo "- Target: \`$target\`"
	echo "- Lane: $lane"
	echo "- Date: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
	echo
	echo "## Scanners"
	for item in "${ran[@]}"; do echo "- ran: $item"; done
	for item in "${skipped[@]}"; do echo "- skipped: $item"; done
	for item in "${failed[@]}"; do echo "- FAILED: $item"; done
	echo
	echo "## Findings"
	if have jq; then
		found=0
		for file in "$out"/*.sarif; do
			[ -e "$file" ] || continue
			found=1
			count=$(jq '[.runs[].results | length] | add // 0' "$file" 2>/dev/null || echo "?")
			echo "- $(basename "$file"): $count"
		done
		[ "$found" -eq 1 ] || echo "- no artifacts"
	else
		echo "- jq not installed; read the SARIF files directly"
	fi
	echo
	echo "Candidates only: verify before reporting. Severity is the maximum across tools."
} >"$out/SUMMARY.md"

cat "$out/SUMMARY.md"
echo
echo "artifacts: $out"
exit "$status"
