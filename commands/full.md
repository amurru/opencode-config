---
description: Full lane — architecture-sensitive, security-relevant, or cross-module change.
agent: director
---

LANE: full
TASK: $ARGUMENTS

Execute the Full lane exactly as defined in director.md. Planning (`engineering-planning`) must produce a blueprint and pause at the human gate before Implementation Agent (`implementation-agent`) proceeds. Security audit (`security-audit-engine` Tier 1, `security-audit-deep` Tier 2) runs only if the task touches auth, secrets, input parsing, or crypto.
