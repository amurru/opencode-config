---
description: Run the staged security scanners on this project and triage their findings.
agent: security-audit-engine
subagent: true
---

Run a security scan and report only verified findings.

Arguments (all optional): a target path, a lane (`quick`, `medium`, `full`), or a container image. Defaults: current directory, `medium`.

1. Run the staged scanner from the project root:
   `/home/amurru/.config/opencode/scripts/security-scan.sh --target . --lane medium`
   Adjust `--lane`, `--out` or `--image` to match $ARGUMENTS.
2. Read `.security-reports/SUMMARY.md` first, then only the SARIF artifacts it lists.
3. Deduplicate before judging: dependency findings by package + version + advisory ID, code findings by `file:line + CWE`. Severity is the maximum across tools, never an average.
4. Verify every High or Critical candidate against the actual code or lockfile before reporting it. Scanners produce candidates, not verdicts; do not report an unverified hit as a finding.
5. Report in severity order with `file:line` (or package + version), evidence, and a concrete remediation. Do not modify code.
6. If the user asks to keep the report, write it to `docs/security/<YYYY-MM-DD>-scan.md` and say where it went.
