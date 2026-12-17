---
description: Check OpenCode Go shared-pool usage via the local OpenCode service (no external API key) and report OK, WARN, DEGRADE, or UNKNOWN.
agent: general
model: opencode-go/hy4-flash#none
subagent: true
---

The Go usage check output is above:

!`/home/amurru/.config/opencode/scripts/check-go-usage.sh`

Report its STATUS and ACTION concisely, and include the workspace, rolling, weekly, and monthly percentages with reset times. Do not call tools or modify anything. If STATUS is UNKNOWN, state what is missing without exposing any credentials.
