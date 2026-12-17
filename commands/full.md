---
description: Full lane - architecture-sensitive, security-relevant, or cross-module change.
agent: director
---

LANE: full
TASK: $ARGUMENTS

Execute the Full lane exactly as defined in director.md. Planner (`planner`) must produce a blueprint, Architect (`architect`) reviews it, and the lane pauses at the human gate before Implementer (`implementer`) proceeds. Security Auditor (`security-auditor`) runs the staged scanner and exploit-path review after Reviewer (`reviewer`) validates the result.
