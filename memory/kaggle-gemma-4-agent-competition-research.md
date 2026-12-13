---
name: kaggle-gemma-4-agent-competition-research
description: Key facts on the Kaggle "Google - The Gemma 4 Developer Agent Competition" (Sep-Dec 2026) - dates, prizes, locked model, external-model/distillation answer
metadata:
  type: reference
---

Research findings for `https://www.kaggle.com/competitions/gemma-4-developer-agent` (gathered 2026-09-30).

- Host: Google DeepMind. `$100,000` total; main leaderboard `$65,000` (1st `$37,000`, 2nd `$18,000`, 3rd `$10,000`); optional paper track `$35,000`.
- Dates: Start 2026-09-23; Paper deadline 2026-11-12; Entry + Team Merger deadline 2026-11-25; Final Submission 2026-12-02. All 11:59 PM UTC.
- Locked base model: `gemma-4-31b-it-qat-w4a16-ct` only, for every agent AND subagent. Confirmed by Kaggle staff (Ryan Holbrook) in discussion 743056 despite a contradictory list in HARNESS_README.md.
- Agent budget: 12 hours total wall clock for all tasks (sandbox setup included, patch validation excluded), sequential scoring, `eval_config.yaml` supports exactly `timeout_seconds`, `max_tool_calls`, `max_time_minutes`, `max_turns`; default is no limit.
- Submission limits: max 1 submission/day, up to 2 Final Submissions for judging, max team size 5.
- External data IS allowed (rules "6. EXTERNAL DATA AND TOOLS").
- Distillation from external/proprietary LLMs IS allowed for building training data - Kaggle staff (Ashley Oldacre) in discussion 742807: use must comply with that model's license terms and not conflict with the competition's license rules. Calling an external LLM API *inside* the agent at inference time is not supported by the harness (offline sandbox, harness/tools allowlist).

How to read the pages: [[render-js-sites-with-r-jina]].