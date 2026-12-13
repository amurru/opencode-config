# Permission-hardening verification report (final pass)

Date: 2026-10-20 (UTC). Verifier: Quality & Testing (QA subagent).
Scope: acceptance validation of the completed hardening change against
AC-1..AC-10 as defined for the final gate. Config files, agent files and the
test file WERE modified in the Addendum 2 pass; the Addendum 3 pass modified
ONLY `test/permissions.test.ts` and this report - `opencode.jsonc` and all
agent files are FROZEN and verified byte-identical against the baseline
(`cmp`, see V5). This report is updated in place to the FINAL state,
extending - not deleting - the earlier findings.

## Addendum 2026-10-20 - C1 flag-bypass fix, deliberate broadening, pipe decision

This addendum records the earlier final-pass fixes. Counts marked "C1-era"
describe the tree BEFORE the post-allow fix in Addendum 2 and are superseded
where Addendum 2 notes.

- C1 flag-bypass fix (CRITICAL): the `id_rsa` / `id_ed25519` /
  `.aws/credentials` / `.git-credentials` denies were PREFIX-anchored
  (`cat id_rsa*`) or SLASH-anchored (`cat **/id_rsa*`), so a leading flag
  (`cat -n id_rsa`, `cat -- id_rsa`, `cat -n id_ed25519`,
  `cat -n .aws/credentials`, `cat -n .git-credentials`) bypassed them to
  ALLOW. Fixed by adding FOUR flag-tolerant denies to ALL FIVE shell layers
  (global `permissions`, `policies`, and the cat deny runs of
  code-reviewer.md, implementation-agent.md, infra-data-agent.md):
  `cat *id_rsa*`, `cat *id_ed25519*`, `cat *.aws/credentials*`,
  `cat *.git-credentials*`. The canonical 30-entry shell deny run (in exact
  order: `cat .env*`, `cat *.env`, `cat *.env *`, `cat **/.env*`,
  `cat **/*.env`, `cat **/*.env *`, `cat *.pem`, `cat *.pem *`,
  `cat **/*.pem`, `cat **/*.pem *`, `cat *.key`, `cat *.key *`,
  `cat **/*.key`, `cat **/*.key *`, `cat id_rsa*`, `cat **/id_rsa*`,
  `cat *id_rsa*`, `cat id_ed25519*`, `cat **/id_ed25519*`,
  `cat *id_ed25519*`, `cat .aws/credentials`, `cat .aws/credentials *`,
  `cat **/.aws/credentials`, `cat **/.aws/credentials *`,
  `cat *.aws/credentials*`, `cat .git-credentials`,
  `cat .git-credentials *`, `cat **/.git-credentials`,
  `cat **/.git-credentials *`, `cat *.git-credentials*`) is pinned in all
  five layers, followed by exactly ONE `cat *.env.example` allow (C1-era
  shape; Addendum 2 appends the post-allow block after that allow).
- Deliberate broadening (accepted, NOT neutral): the appended
  `edit "*.env.example"` allow is LAST in each scoped-edit agent's edit list,
  so it re-allows `.env.example` editing OUTSIDE that agent's scoped
  directories (previously blocked by the agent's own catch-all deny). This
  broadening is DELIBERATE and CONSISTENT with the global config, which
  already has `edit "*.env.example"` allow (opencode.jsonc): `.env.example`
  is a non-secret template, intentionally editable per-agent beyond the
  scoped directory.
- Pipe-form decision: `cat .env.example | head` was deliberately REMOVED
  from the example-allow probes (replaced by deterministic
  `cat -n .env.example`). Under a whole-string command model it resolves to
  DENY, but under a pipe-splitting model the scanner may emit SEVERAL
  resources for a compound command, in which case the `cat .env.example`
  part matches the bare allow and resolves to ALLOW. The outcome is
  scanner-dependent and not statically decidable, so no assertion is made
  for the pipe form.
- Agent inventory (corrected, confirmed, still correct): `security-audit-deep.md`
  DOES have a permissions block (scope denies only: `edit "*"` deny, `shell "*"`
  deny). The agents with NO permissions block are exactly: codebase-doctor,
  security-audit-engine, atomic-spec-blueprint, ui-ux-designer, senior-mentor.

## Addendum 2 2026-10-20 - reverse-order `.env.example` bypass (HIGH), over-deny pins, hygiene

- FIX 1 (HIGH, pre-existing unprobed secret-read path): the allow
  `cat *.env.example` is a SUFFIX match on the whole command string and `*`
  spans spaces, so ANY command whose last argument ends in `.env.example`
  matched it - and as the last matching rule it OVERRRODE the earlier secret
  denies. All of these resolved to ALLOW in all five shell layers before the
  fix: `cat .env .env.example`, `cat config/.env .env.example`,
  `cat prod.env .env.example`, `cat id_rsa .env.example`,
  `cat /home/user/.aws/credentials .env.example`, `cat server.pem .env.example`,
  `cat private.key .env.example`, `cat .git-credentials .env.example`.
  Fixed by appending a 7-entry post-allow deny block IMMEDIATELY AFTER the
  `cat "*.env.example"` allow in ALL FIVE shell layers:
  `cat *.env *`, `cat *.pem *`, `cat *.key *`, `cat *id_rsa*`,
  `cat *id_ed25519*`, `cat *.aws/credentials*`, `cat *.git-credentials*`
  (all 7 duplicate main-run resources by design; POSITION after the allow is
  what gives them effect). Safety was verified by simulation before applying:
  none of the 7 matches benign `cat .env.example` or `cat -n .env.example`.
  Final shape per shell layer: 30 main denies + 1 `cat "*.env.example"` allow
  + 7 post-allow denies, in that order. Global `permissions` is now 85
  entries (78 + 7); `policies` is now 75 statements: 17 read denies, 17 edit
  denies, 30 `shell:cat` denies, 1 `shell:rm -rf *` deny, then 3 allows
  (`read:*.env.example`, `edit:*.env.example`, `shell:cat *.env.example`),
  then the 7 post-allow `shell:cat` denies. No " *"-suffixed ALLOW was added
  anywhere (the twin `cat *.env.example *` remains absent); the pre-existing
  broad allows (`cat *`, `git *`, `pwd *`, tool allows, etc.) are untouched.
- FIX 2 (MEDIUM, accepted over-deny tradeoff, now pinned): the 4 infix
  resources `cat *id_rsa*`, `cat *id_ed25519*`, `cat *.aws/credentials*`,
  `cat *.git-credentials*` match the token ANYWHERE in any argument, so
  previously-allowed commands now DENY (e.g. `cat docs/rotate-id_rsa.md`,
  `cat docs/.git-credentials-guide.md`). Deny-only broadening, no security
  hole. Documented here and next to the run definition in the test file, and
  pinned by `OVERDENY_PIN_PROBES` asserting
  `cat docs/rotate-id_rsa.md` and `cat docs/.git-credentials-guide.md` DENY
  on chain and via policies in both trailing modes for all three shell agents.
- FIX 4 (LOW, test hygiene): the allow/deny safety-contract comment now says
  30 (not 26) and the duplicated "safe DENY" sentence is removed; the
  `subagent` floor is pinned at exactly `toBe(70)`; the `.env.example` edit
  comment now says "the agent's own catch-all deny"; the rm-rf log label is
  `[rm-rf <mode>]` (was `[negctrl <mode>]`).
- FIX 5 (tests): 8 reverse-order evil probes added (`SHELL_REVERSE_EVIL_PROBES`,
  test:417) asserted DENY on chain AND via policies in BOTH modes for all three
  shell agents (test:482); layer expectations assert the post-allow block is
  present, contiguous and AFTER the allow in every layer (test:653) and the
  policies tail is 3 ordered allows + 7 ordered post-allow denies (test:793-805);
  negative control gains Experiment D removing the 7 post-allow denies
  in-memory and asserting the reverse probes flip to allow (test:1107+).
  Matcher-semantics `toBe(7)` floor, 16-agent coverage, unconditional
  `.env.example` read block, `fileURLToPath` ROOT, JSONC stripper limitation
  comment, V2 resolution model and every existing assertion are unchanged.

## Addendum 3 2026-10-20 - Remediations D1-D6, corrected cat design, suite rewrite

This pass rewrote `test/permissions.test.ts` (1181 -> 1656 lines, 10 -> 17
tests) to match the completed remediation. `opencode.jsonc` and all agent
files were already remediated and are FROZEN (verified unchanged by `cmp`
against the step-0 baseline). Final live state, all verified by
FILE-INSPECTION:

- `permissions`: 102 entries (`opencode.jsonc:29-139`): `[0]` subagent `*`
  deny (MUST stay first - agent rules append after global rules); `[1]`
  `external_directory *` ask; `[2-4]` webfetch / markitdown_* / lightpanda_*
  asks; `[5]` shell `*` ask; `[6-11]` 6 safe allows (`git status/diff/log/
  show/branch *`, `ls *`); `[12]` `cat *` deny; `[13-44]` the 32 extension
  allows; `[45-51]` the 7 infix secret denies; `[52]` the EXACT literal
  `cat .env.example` allow; `[53]` `rm -rf *` deny; `[54]` `git push *` ask;
  `[55-71]` the 17-entry read deny run; `[72]` `read *.env.example` allow;
  `[73-89]` the 17-entry edit deny run; `[90-100]` the 11 config-dir edit
  denies; `[101]` `edit *.env.example` allow. 10 `//` line comments mark the
  order-sensitive regions (spec draft said 9; 10 observed:
  `opencode.jsonc:30,32,44,78,86,107,126,138,176,184`).
- `policies`: 45 statements (`opencode.jsonc:141-189`), all
  `{action:"tool.use"}`: 17 `read:` denies (`:142-158`), 17 `edit:` denies
  (`:159-175`), 7 `shell:cat ` infix denies (`:177-183`), the single
  `shell:cat .env.example` exact allow (`:185`), `shell:rm -rf *` deny
  (`:186`), `read:*.env.example` allow (`:187`), `edit:*.env.example` allow
  (`:188`). The policy resource is matched against the bare command string
  with the action prefix STRIPPED (`shell:cat *.env*` matches `cat ...`).
- Shell-cat agents (3): code-reviewer (`:22-140`: no `cat *` rule; 32 allows
  `:22-116`, 7 infix denies `:117-137`, exact allow `:138-140`),
  implementation-agent (32 allows `:108-203`, 7 infix `:204-224`, exact
  `:225-227`), infra-data-agent (same shape `:108-227`). `grep '"cat \*"'`
  over `agents/` returns no agent-level `cat *` rule.
- implementation-agent additionally mirrors the 11 config-dir `edit` denies
  (`:60-92`) between its 17-entry edit deny run and its `edit
  "*.env.example"` allow, and 10 shell entries are now `effect: ask`
  (`:238-266`: `go test/build/vet *`, `gofmt *`, `npm test/run/install *`,
  `pytest *`, `cargo test/build *`). code-reviewer: `gh api *` allow deleted,
  `gh api repos/*` ask inserted (`:157-161`). quality-test-agent: 4 shell
  entries now `effect: ask` (`:75-86`: `npm test*`, `pytest*`, `cargo test*`,
  `go test*`, resource strings unchanged).
- atomic-spec-blueprint: NEW permissions block (`:5-77`) - `edit "*"` deny,
  `edit "docs/**"` + `edit "*.md"` allows, the 17-entry edit deny run
  (`:15-65`), `edit "*.env.example"` allow, `shell "*"` deny, `shell "pwd *"/
  "ls *"` allows. NO cat rules at all.
- security-audit-engine (`:5-11`) and senior-mentor (`:5-11`): NEW permissions
  blocks with exactly `edit "*" deny` + `shell "*" deny`.
- delivery-management (`webfetch *` allow `:66-68`) and financial-analyst
  (`webfetch *` allow `:66-68`, `websearch *` allow `:69-71`): unchanged.
- Agents with NO permissions block are now exactly codebase-doctor and
  ui-ux-designer (verified: `grep -L 'permissions:' agents/` returns exactly
  those two files). The Addendum-3 draft's "one more" does not exist: the 5
  previously rule-less agents minus the 3 that gained blocks
  (atomic-spec-blueprint, security-audit-engine, senior-mentor) leaves 2.
- No `cat *.env.example` wildcard allow exists anywhere in `opencode.jsonc`
  or `agents/` (verified by grep; only the test file references the pattern).

### D1 - `external_directory` ask (CHECKPOINT-NOT-CONTAINMENT)

Global `external_directory *` ask (`opencode.jsonc:33`) fires on every read/
edit/write/patch path outside the active Location and its non-root worktree.
Prompt surface (day-one, no carve-outs): shared-library reads, monorepo
sibling packages, `/tmp` scratch files, cross-project config reads. An `ask`
guarantees a human checkpoint, NOT a barrier: a prompt-fatigued approver
re-opens the route, and "Allow always" persists a project-scoped rule, so
saved approvals must be audited. Separable read-vs-edit is impossible by
design: `external_directory` is ONE action covering read/edit/write/patch.
Suite: `external-directory assertions=128` - ask on chain AND via policies in
both modes for the 14 agents without a `* *` catch-all; the 2 catch-all
agents (delivery-management, financial-analyst) resolve to deny via their own
`* *` deny, pinned explicitly. Negative control Experiment E deletes the ask
in-memory and asserts ask->allow flips for the 14 (catch-alls stay deny).

### D2 - 11 config-dir edit denies + implementation-agent mirror

Global (`:127-137`) and implementation-agent (`agents/implementation-agent.md
:60-92`): `$HOME/.config/opencode/*`, `$HOME/.zshrc`, `$HOME/.zshenv`,
`$HOME/.zprofile`, `$HOME/.bashrc`, `opencode.jsonc`, `agents/*`, `.zshrc`,
`.zshenv`, `.zprofile`, `.bashrc` (all deny). The mirror is load-bearing:
implementation-agent's own `edit "*" allow` sits AFTER the global rules, so
last-match-wins would otherwise shadow the global denies. Two accepted
over-denies: any project's `opencode.jsonc` and any project's `agents/`.
Suite: `config-dir assertions=256` - all 4 probes (`opencode.jsonc`,
`agents/director.md`, `$HOME/.config/opencode/opencode.jsonc`,
`$HOME/.zshrc`) deny on chain AND via policies, both modes, for every agent -
WITH ONE DOCUMENTED EXCEPTION (new finding of this pass, see below):
`agents/director.md` resolves to ALLOW for atomic-spec-blueprint,
delivery-management and financial-analyst, whose own `edit "*.md"` allow sits
after the global `agents/*` deny and re-opens `*.md` paths. Pinned explicitly
as allow (a fix OR a spread of the shadowing fails the suite). Negative
control Experiment D deletes the 11 from implementation-agent in-memory and
asserts all 4 probes flip deny->allow (chain and policies), plus structural
detection via the layer pin, plus the global-mirror backstop for rule-less /
scope-deny agents.
- `edit` denies do not constrain shell redirection, and `echo *` allow
  (code-reviewer `:18-20`, implementation-agent `:105-107`, infra-data-agent
  `:105-107`) remains a KNOWN residual exfiltration-adjacent route.

### D3 - the 5 rule-less agents: what each now has

3 gained blocks: atomic-spec-blueprint (scoped-edit + pwd/ls shell, above),
security-audit-engine and senior-mentor (pure scope denies `edit "*"`/
`shell "*"`, above). 2 remain rule-less: codebase-doctor, ui-ux-designer -
they inherit the global denies and nothing else (suite matrix covers both on
every probe family). security-audit-deep already had a scope-deny block and
was never rule-less (Addendum 2 corrected that inventory error).

### D4 - webfetch / MCP `ask` posture (CHECKPOINT-NOT-CONTAINMENT)

Global `webfetch *` ask (`:34`), `markitdown_*` ask (`:35`),
`lightpanda_*` ask (`:36`). MCP tool actions are `<server>_<tool>` with
resource `*`; action wildcards make `markitdown_*` / `lightpanda_*` cover every
tool on those servers. Only delivery-management and financial-analyst carry an
explicit `webfetch *` allow. Standing is identical to D1: an `ask` is a human
checkpoint, not a barrier; MCP tools are additionally NOT governed by the
`policies` layer at all. Suite: `webfetch assertions=64` (ask x14, allow
x2), `mcp assertions=256` (ask x14 across 4 probe actions, deny x2 for the
catch-all agents) - all on chain AND via policies, both modes. Residual
(confirmed): `websearch` is ungated globally - no `websearch` permission rule
exists in `opencode.jsonc` (only the provider block `:202-204`); only
financial-analyst carries an explicit `websearch *` allow, so websearch is
allowed for every other agent via the base default.

### D5 - CORRECTED cat design (why the wildcard allow was wrong)

BEFORE (wrong): a wildcard allow `cat *.env.example` is anchored to the END
of the command string, so `cat .env .env.example` matched it and - as the
last matching rule - overrode the earlier secret denies: the command was
ALLOWED and the secret leaked. The old post-allow deny block papered over
this with position-dependent re-denies. AFTER (correct): 7 INFIX denies
(`cat *.env*`, `cat *.pem*`, `cat *.key*`, `cat *id_rsa*`, `cat
*id_ed25519*`, `cat *.aws/credentials*`, `cat *.git-credentials*` - none ends
in `" *"`, so they match identically in both trailing-rule worlds) sit after
the 32 extension allows, plus ONE EXACT-LITERAL allow `cat .env.example`
that cannot match any multi-argument command. Before/after probe table (all
asserted deny on chain AND via policies, both modes, global + 3 shell agents
- suite `mode=trailing-on/off assertions=1614`):

| probe | before (wildcard) | after (exact + infix) |
|---|---|---|
| `cat notes.md`, `cat -n src/index.ts`, `cat .env.example` | allow | allow (unchanged) |
| `cat .env`, `cat .env.local`, `cat .envrc`, `cat project/.env` | deny | deny (unchanged) |
| `cat server.pem`, `cat id_rsa`, `cat .aws/credentials`, `cat .git-credentials` | deny | deny (unchanged) |
| `cat .env notes.md`, `cat notes.md .env` | deny (post-allow block) | deny (infix) |
| `cat .env .env.example`, `cat id_rsa .env.example`, `cat .env.example notes.md` | deny (post-allow block) | deny (infix; exact literal cannot match) |
| `cat -n .env.example`, `cat project/.env.example` | allow (`cat -n`) / deny | DENY - accepted deliberate cost; templates are read with the `read` tool |
| `cat docs/rotate-id_rsa.md`, `cat docs/.git-credentials-guide.md` | deny | deny (infix over-deny, pinned) |

Accepted costs: (1) flag/path-qualified template forms now deny (above);
(2) the infix over-deny (any argument merely CONTAINING the token denies).
`grep` mitigation DEFERRED with the honest reason: the `grep` resource is
the regex, not the path, so a bypass is trivial (`grep -r secret .`) while
the false-positive cost is high - a `grep` deny run would break legitimate
searches without closing the exfiltration route.

### D6 - `subagent` deny stays in `permissions` only

The `subagent *` deny (`:31`, first entry) cannot be mirrored into `policies`:
a global `subagent:*` policy deny would also block the director (the sole
delegator alongside `agents.build`/`agents.plan`). Structural fact, unchanged.
Suite: `subagent assertions=70`, pinned exactly.

Method: FILE-INSPECTION of the live files (full read of `opencode.jsonc`,
all 16 agent frontmatters, full read of `test/permissions.test.ts` at 1656
lines) PLUS EXECUTED `bun test test/permissions.test.ts` (see "Real test
output"). Baseline diff against `/tmp/opencode-remed-test-20261020-092731/`
confirms only the two specified files changed; `opencode.jsonc` and the 7
remediated agent files are byte-identical to the baseline (`cmp`, see V5).

## Per-criterion verdicts

| AC | Verdict | Method | Deciding evidence |
|----|---------|--------|-------------------|
| AC-1 subagent deny-by-default | PASS | FILE-INSPECTION + EXECUTED | `opencode.jsonc:31` `{subagent,*,deny}` is the first `permissions` entry. Repo-wide grep `action: subagent` in `agents/` returns exactly one hit: `director.md:12-14` (allow). `agents.build`/`agents.plan` allows at `opencode.jsonc:193,198`. `senior-mentor.md:3` is `mode: all` WITH a new scope-deny permissions block (`:5-11`), so the global deny is its last subagent word: it resolves deny. Modes: 14 `subagent` + 1 `primary` (director) + 1 `all` (senior-mentor) = 16 agents. Suite: `subagent assertions=70`, pinned `toBe(70)` (test:1078). |
| AC-2 secrets denied read+edit, all 16, chain AND policies | PASS | FILE-INSPECTION + EXECUTED | Global 17-pattern read denies `opencode.jsonc:90-106` (9 `**/` + 8 root forms) and edit denies `:109-125`; policies mirror them `:142-158` / `:159-175`. Agent layers verified entry-by-entry: `delivery-management.md` read + edit, `financial-analyst.md` read + edit, `implementation-agent.md` edit (+ 11 config-dir denies `:60-92`), `infra-data-agent.md` edit, `quality-test-agent.md` edit, `documentation-support.md` edit, `architect-strategy.md` edit, `product-strategy.md` edit, `atomic-spec-blueprint.md` edit (`:15-65`). Scope-only agents (director, security-audit-deep, security-audit-engine, senior-mentor) and rule-less agents (codebase-doctor, ui-ux-designer) inherit the global denies. Root+nested pairing holds for every family. Suite matrix: `mode=trailing-on assertions=1614 failures=0`, `mode=trailing-off assertions=1614 failures=0`. |
| AC-3 `.env.example` usable, secrets stay denied | PASS | FILE-INSPECTION + EXECUTED | Read allow `opencode.jsonc:108`, edit allow `:139`, shell exact-literal allow `:87` (no longer a wildcard); policies allows `:187,188,184`; agent allows (delivery-management, financial-analyst, implementation-agent, code-reviewer `:138-140`, infra-data-agent `:225-227`, atomic-spec-blueprint `:66-68`). Allows sit AFTER all main denies in every layer; the infix denies do not match the benign bare form. Shell `cat .env.example` allows; flag/path-qualified template forms now deliberately deny (AC-5 table). Real secrets unaffected (AC-2). Qualifier "every agent that has the corresponding access" holds: scope-deny agents cannot cat/edit anything, which is their own scope rule, not a secret-rule failure. |
| AC-4 shell denies independent of trailing-" *" rule, no twin allow | PASS | FILE-INSPECTION + EXECUTED | Grep `cat *.env.example` (wildcard) over `opencode.jsonc`/`agents/` returns no allow (only test-file references to the forbidden pattern); `policies` likewise clean - the suite pins twin absence in all 4 shell layers + policies (`corrected-cat assertions=25`, test:1028). The 32 extension allows + 7 infix denies + 1 exact allow are pinned per-layer in exact order (global `:45, :46-77, :79-85, :87`; code-reviewer `:22-116, :117-137, :138-140`; implementation-agent `:108-203, :204-224, :225-227`; infra-data-agent `:108-227`; policies `shell:` view: 7 infix immediately before the exact allow). `cat *` is a prefix glob covering every `cat ...` command; the infix denies need no `" *"` suffix and match identically in both modes (proven by the dual-mode run). |
| AC-5 multi-argument shell probes denied | PASS | FILE-INSPECTION + EXECUTED | Multi-arg probes (`cat .env notes.md`, `cat notes.md .env`, `cat .env .env.example`, `cat id_rsa .env.example`, `cat .env.example notes.md`, test:423) deny via an infix deny as the last matching rule - asserted DENY on chain AND via policies, BOTH modes, global + all three shell agents (matrix). Without the infix denies they flip to allow (proved by negative-control Experiments A/B structural detection + Experiment C wildcard substitution, test:1394+). Benign `cat .env.example` / `cat notes.md` / `cat -n src/index.ts` still allow. |
| AC-6 policies backstop structure | PASS | FILE-INSPECTION + EXECUTED | `policies` is a top-level sibling of `permissions` (`opencode.jsonc:141`). Exactly 45 statements `:142-188` = 17 read denies (`:142-158`) + 17 edit denies (`:159-175`) + 7 `shell:cat` infix denies (`:177-183`) + 1 `shell:cat .env.example` exact allow (`:185`) + 1 `shell:rm -rf *` deny (`:186`) + 2 terminal allows (`read:*.env.example` `:187`, `edit:*.env.example` `:188`). Every `action` is `tool.use`; every resource carries a `read:` / `edit:` / `shell:` prefix. Pinned by the layer-structure test (`layer-structure assertions=834`). |
| AC-7 cross-layer set identity and order | PASS | FILE-INSPECTION + EXECUTED | 17-pattern PATH SET order byte-identical across global read (`:90-106`), global edit (`:109-125`), policies read (`:142-158`), policies edit (`:159-175`), `delivery-management.md` read+edit, `financial-analyst.md` read+edit, `implementation-agent.md` edit, and the edit tails of infra-data, quality-test, documentation-support, architect-strategy, product-strategy AND atomic-spec-blueprint (new scoped-edit agent this pass). 32-entry CAT allowlist + 7-entry infix run + exact allow order identical across global (`:45-87`), code-reviewer, implementation-agent, infra-data-agent, and the policies `shell:` view (pinned test:785, `CAT_ALLOWLIST` test:246, `CAT_INFIX_DENY_RUN` test:288). Global `permissions` count pinned at 102, `policies` at 45. Suite: `layer-structure assertions=834 failures=0`. |
| AC-8 suite exists, runs, passes, genuine guard | PASS (EXECUTED) | EXECUTED | Exists: YES, `test/permissions.test.ts` (1656 lines, read in full). Runs: YES - `bun test test/permissions.test.ts` from `/home/amurru/.config/opencode`, 17 pass / 0 fail (see "Real test output"). Passes: YES. Genuine-guard (static + dynamic): asserts `.env.example` allow on chain AND via policies, pins exact runs/order per layer including the infix block and the exact-literal shape, asserts twin absence live plus corrected-design probes in both modes, derives the shell-agent list from disk via the `cat *.md` anchor and pins it at exactly 3 (`toBe(3)`), asserts the 102/45 counts, and the negative-control test proves in-memory surgical removals flip results or trip the layer pins (Experiments A-F). |
| AC-9 scope containment | PASS | FILE-INSPECTION + EXECUTED (frozen-file `cmp`) | `director.md` carries no secret rules (only edit/shell deny + subagent allow, `:5-14`) and is untouched. The agents with NO permissions block are now exactly codebase-doctor and ui-ux-designer (verified: `grep -L 'permissions:' agents/` returns exactly those two; the "one more" of the draft does not exist). The three blocks gained this remediation (atomic-spec-blueprint scoped-edit, security-audit-engine + senior-mentor scope denies) contain no secret allows. Containment is now ALSO tested: the readonly/scoped test (test:1253) fails if the engine/mentor blocks are dropped (negctrl Experiment F), and the config-dir test fails if implementation-agent's mirror is removed (negctrl Experiment D). Frozen-file evidence is a step-0 baseline `cmp`, not mtime inspection (see V5). |
| AC-10 `shell:rm -rf *` policy deny | PASS | FILE-INSPECTION + EXECUTED | Exactly one `shell:rm -rf *` policy deny at `opencode.jsonc:186`, placed after the 7 infix cat denies and before the 2 terminal allows. Global permissions carries its own single `rm -rf *` deny at `:88`, after all cat rules. Suite: `rm-rf assertions=4 failures=0` (bare-`rm -rf` now expects `deny` in both modes: the audit engine's own `shell *` deny is the last word; an agent without its own shell deny would still observe `ask` in trailing-off mode via the global `shell *` ask - reported in the test comment). |

## Real test output

`bun test test/permissions.test.ts` from `/home/amurru/.config/opencode`
(EXECUTED 2026-10-20, bun 1.3.14):

```text
bun test v1.3.14-canary.1 (0d9b296a)

test/permissions.test.ts:
mode=trailing-on assertions=1614 failures=0
mode=trailing-off assertions=1614 failures=0
agents=16 [architect-strategy,atomic-spec-blueprint,code-reviewer,codebase-doctor,delivery-management,director,documentation-support,financial-analyst,implementation-agent,infra-data-agent,product-strategy,quality-test-agent,security-audit-deep,security-audit-engine,senior-mentor,ui-ux-designer]
layer-structure assertions=834 failures=0
matcher-semantics assertions=7 failures=0
corrected-cat assertions=25 failures=0
subagent assertions=70 failures=0
external-directory assertions=128 failures=0
config-dir assertions=256 failures=0
webfetch assertions=64 failures=0
mcp assertions=256 failures=0
readonly assertions=40 failures=0
runners assertions=16 failures=0
parseJsonc assertions=4 failures=0
rm-rf assertions=4 failures=0
negative-control assertions=418 failures=0

 17 pass
 0 fail
 35 expect() calls
Ran 17 tests across 1 file. [563.00ms]
```

Note: bare `bun test` (whole repo) also executes unrelated
`skills/turnstile-spin` template tests, which fail on missing
`wrangler.toml` / `public/post-deploy.html` fixtures. Those failures are
pre-existing, out of scope for this pass, and untouched by it; the permission
suite above is green in isolation. The corrected-design probes
(multi-argument denies, exact-literal allow, twin absence) and the six new
negative-control experiments (A-F) are present in the run and passing: any
regression of D1-D6 fails the suite.

## Coverage gaps (what no artifact verifies)

1. **Engine fidelity (the load-bearing assumption).** The suite's
   `resolveWithPolicies` (test:218+) implements last-match-wins for the
   `policies` layer ("an allow only lifts an earlier broader policy deny",
   test:211-217). That reading is asserted only by comments plus the
   self-consistency of the config's allow-last ordering. If the production
   engine were any-deny-wins, `read:*.env.*` (deny) would beat
   `read:*.env.example` (allow) in production and `.env.example` would be
   DENIED live while every test passes (false green). No test can settle
   engine semantics; only a run against a live OpenCode service can.
   (Same standing as the accepted "live enforcement unverified" residual, but
   it specifically threatens AC-3.)
2. **Agent `mode` values unasserted.** No test reads `mode:` from frontmatter.
   A regression flipping `senior-mentor` back to `primary`, or any leaf to a
   delegating mode, would not fail any test. AC-1's `mode: all` half rests on
   inspection only.
3. **`agents.build` / `agents.plan` delegation unresolved.** The suite checks
   the blocks carry exactly one `subagent * allow` (test:1102) but never
   resolves a `subagent` chain for `build`/`plan` (they are not files in
   `agents/`), so "the only delegators are director + build + plan" is
   half-tested.
4. **Scope containment partly tested (AC-9, AMENDED).** Dropping the
   security-audit-engine / senior-mentor blocks now fails the suite
   (negative-control Experiment F, test:1394+), and removing
   implementation-agent's 11 config-dir denies fails it too (Experiment D).
   What remains untested: edits to director.md and the two rule-less agents
   (codebase-doctor, ui-ux-designer). Containment for those rests on
   inspection + baseline `cmp`.
5. **BASE_DEFAULTS is assumed.** The built-in base rules (test:184-189) are
   modelled from documentation/comment, not measured from the engine. If the
   real base set differs (e.g. an extra base allow matching a secret path),
   chain resolution in production could differ from the suite while tests
   pass.
6. **Multi-arg coverage is `cat`-shaped (AMENDED - corrected design).**
   Secret-first, secret-last, and template-paired multi-arg forms ARE probed
   (`cat .env notes.md`, `cat notes.md .env`, `cat .env .env.example`,
   `cat id_rsa .env.example`, `cat .env.example notes.md` in
   `SHELL_SECRET_PROBES`, test:423+, asserted per chain AND via policies in
   both modes for the global chain and all three shell agents). Flag forms
   (`cat -n id_rsa`, `cat -- id_rsa`, `cat -n .env`, `cat -n server.pem`) are
   pinned on the global chain (`corrected-cat`, test:1028). What remains
   unprobed: quoted paths (`cat ".env"`), `./`-prefixed and absolute secret
   paths beyond the ones listed, and non-`cat` exfiltration (already accepted
   residuals: `head`, `less`, `< file`, `export $(cat ...)`, redirection,
   `echo *` allow, `grep`/`glob`, MCP tools). Same-class operator-joined and
   whitespace-obfuscated forms were confirmed to resolve to ALLOW under the
   suite's own matcher in both trailing modes and are deliberately unasserted
   (same standing as the pipe form): `cat .env$'\t'.env.example` (the literal
   `$'\t'` is not a space so no infix rule matches, while the shell expands
   it to a tab at execution, splitting the arguments), `cat .env;cat
   .env.example`, and `cat server.pem|cat .env.example` (the `;` and `|`
   forms without a space are scanner-dependent). No new rule is added for
   these - out of scope; this report describes the current posture accurately
   instead.

Gaps explicitly CLOSED relative to the earlier static report (no longer gaps):
matrix agents are derived from disk (all 16, including security-audit-deep);
subagent action IS tested and pinned at exactly 70; layer/order/policies
structure IS tested (102 permissions, 45 statements, allowlist + infix block
+ exact allow in exact order per layer); wildcard-for-exact substitution IS
tested live via the chain, not just in-memory; edit chain IS tested for all
16 agents; JSONC comment-adjacent trailing commas ARE executed (4 assertions);
trailing-rule independence holds in both modes (1614 assertions per mode);
config-dir, external_directory, webfetch, MCP, read-only, scoped-edit and
runner gates ARE tested with their own floors; the `*.md`-allow shadowing of
`agents/*.md` in 3 agents is pinned, not silent.

## Residual risks (accepted - confirmed present, not failures)

- Shell layer is a BACKSTOP, not a boundary: `grep`/`glob` over secret paths,
  non-`cat` readers (`head`, `less`, `< file`, `export $(cat ...)`), and MCP
  tools are uncovered. Confirmed: no such rules in `opencode.jsonc` or any
  agent file. Note `grep`'s resource is the regex, not the path, so it can
  recover secret CONTENT on any agent inheriting the base allow.
- Shell variants beyond `cat` (`head`, `less`, `cp`, `< .env`,
  `export $(cat .env)`, redirection) are not covered.
- MCP tools are not governed by the policies layer.
- `external_directory` IS now configured (global `*` ask, `opencode.jsonc:33`;
  see D1). Remaining nuance: it is a checkpoint, not a barrier, and the two
  `* *` catch-all agents resolve it to deny rather than ask (pinned).
- The `subagent` deny lives in `permissions` only and cannot be mirrored into
  `policies` (a global `subagent:*` policy deny would also block the
  director); a project-level opencode.jsonc could override it. Structural
  fact, confirmed.
- Ungoverned routes to the same content exist: `test-runner` /
  `git diff --no-index` / `gh api repos/*` (now `ask` in code-reviewer
  `:160` - the old `gh api *` allow was deleted this remediation) /
  `webfetch` (globally ask-gated this remediation; explicit `webfetch *`
  allow remains in delivery-management/financial-analyst). `websearch` is
  UNGATED globally (no permission rule; only the provider block
  `opencode.jsonc:202-204`): only financial-analyst carries an explicit
  `websearch *` allow, so it is allowed everywhere else via the base
  default. Confirmed.
- NEW finding this pass (pinned, not silent): the global `agents/*` edit deny
  is shadowed for `*.md` paths in exactly 3 agents whose own `edit "*.md"`
  allow sits after it (atomic-spec-blueprint, delivery-management,
  financial-analyst): `agents/director.md` resolves to ALLOW for those three
  (suite `config-dir` test pins allow for exactly those agent/probe pairs,
  deny everywhere else). A fix (or a spread of the shadowing) fails the
  suite loudly.
- `.env.example` is intentionally editable beyond each scoped agent's directory
  (the agent's own catch-all deny would otherwise block it); accepted and
  consistent with the global `edit "*.env.example"` allow.
- The 4 infix shell patterns intentionally over-deny paths that merely CONTAIN
  the token (e.g. `cat docs/rotate-id_rsa.md`,
  `cat docs/.git-credentials-guide.md` now DENY); accepted tradeoff, pinned by
  `OVERDENY_PIN_PROBES` so a narrowing "fix" fails loudly.
- Narrowing the 32-entry `cat` allowlists further is a deferred follow-up;
  JSONC ordering comments now exist (10 `//` markers) but carry no
  machine-checked force - the suite pins are the enforcement.
- The pipe-form command outcome (`cat .env.example | head`) is
  scanner-dependent (whole-string DENY vs pipe-splitting ALLOW) and
  deliberately unasserted.
- Same-class evasions outside the deny patterns (confirmed ALLOW under the
  suite's own matcher in both trailing modes, same standing as the pipe
  form): `cat .env$'\t'.env.example` (and the server.pem / private.key /
  prod.env variants), `cat .env;cat .env.example`, and
  `cat server.pem|cat .env.example`. The shell layer is a BACKSTOP, NOT A
  BOUNDARY: obfuscated or operator-joined command forms remain outside the
  deny patterns. No rule is added for these - out of scope.
- Readability risk: the exact literal `cat .env.example` sits one line below
  7 infix denies that each contain `.env`-shaped tokens, so a future
  maintainer may "generalise" it back to the wildcard `cat *.env.example`
  (re-opening the D5 leak) or "de-duplicate" the infix denies against the
  `cat *` anchor (removing the any-position cover). The layer-structure pin
  (exact literal expected at its index, twin forbidden) plus
  negative-control Experiments A-C catch either edit - but the live config
  relies on those pins plus the 10 `//` comments, not on engine-side force.
- Live enforcement against a running service is unverified (see gap 1).

## Final verdict

- **G1 (nested-subagent deny-by-default, delegators = director/build/plan): MET**
  on file-inspection + EXECUTED suite grounds (AC-1 PASS, 70/70).
- **G2 (secret files protected read+edit, all families, root+nested, all 16
  agents): MET** on file-inspection + EXECUTED suite grounds (AC-2/AC-4/AC-5/AC-6/AC-7 PASS,
  on the rule chain alone and via the policies layer, independent of the
  trailing-" *" rule; 1614 assertions per mode, 0 failures).
- AC-3, AC-9, AC-10 PASS. AC-8 PASS (exists + runs + passes + genuine guard;
  `bun test test/permissions.test.ts` EXECUTED in-session: 17 pass / 0 fail,
  35 expect() calls).
- D1-D6 closed and guarded by matrix probes + layer pins +
  negative-control Experiments A-F - qualified: `ask` is a checkpoint, not a
  barrier (external_directory, webfetch, MCP, test runners); `websearch`
  stays ungated; `agents/*.md` shadowing in 3 agents is pinned, not fixed;
  obfuscated or operator-joined command forms remain outside the deny
  patterns (see residual risks). The shell layer is a BACKSTOP, NOT A
  BOUNDARY. Infix over-deny tradeoff documented and pinned. The exact-literal
  correction (D5) is proved by the chain-level wildcard-substitution
  experiment.

## Addendum 4 2026-10-20 - remediation finale: agent `cat *` denies, egress `ask` gates, suite repair + hardening

This pass completes the remediation interrupted by the earlier server
restart (which had landed only 3 of 6 sections and left the suite RED at
15 pass / 2 fail). Step-0 baseline copies with `cp -p` + `cmp` verification
live at `/tmp/opencode-remed3-20261020-181238/`
(`opencode.jsonc`, all 16 `agents/*.md`, `test/permissions.test.ts`,
`docs/qa/permission-hardening-verification.md` - all cmp OK; the tree is
NOT a git repository, so the baseline directory is the frozen evidence).
No restrictions beyond this specification were added: the user's stated
priority is that agents must not be handicapped.

### Fix 1 - `cat *` deny restored inside the 3 shell agent layers (TASK 1)

`implementation-agent.md` starts its shell block with `shell "*" ask`,
which is appended AFTER the global `cat *` deny, so an unlisted `cat`
resolved to `ask` - and an `ask` can be turned into a durable "Allow
always" project approval that survives as `allow`. `code-reviewer.md` and
`infra-data-agent.md` use `shell "*" deny` so they were already deny, but
the rule is now explicit and uniform. One entry was inserted IMMEDIATELY
BEFORE the first `cat` extension allow (`cat "*.md"`) in each of the 3
files - nothing else in those files changed:

```yaml
  - action: shell
    resource: "cat *"
    effect: deny
```

Live positions (FILE-INSPECTION): `code-reviewer.md:22`,
`implementation-agent.md:136`, `infra-data-agent.md:109` - each exactly
one `cat *` deny, each immediately before its 32-entry allowlist, then the
7 infix denies, then the exact `cat .env.example` allow. No agent is
handicapped by this: the 32-entry extension allowlist (md, markdown, txt,
json, jsonc, yaml, yml, toml, ts, tsx, js, jsx, mjs, cjs, py, go, rs, java,
rb, css, scss, html, xml, svg, graphql, proto, sql, Dockerfile*,
Makefile*, README*, CHANGELOG*, LICENSE*) still allows everything it did,
and the `read` tool is unrestricted except for the 7 secret families - only
the SHELL `cat` path is extension-limited.

### Fix 2 - the three ungated research/egress channels (TASK 2)

`websearch`, `deepwiki_*` and `context7_*` were at the base default
(`allow`) and reachable with no prompt. Three entries were inserted into
global `permissions` immediately after the existing `lightpanda_* * ask`
entry (`opencode.jsonc:37-39`) - nothing else in the config changed:

```json
{ "action": "websearch", "resource": "*", "effect": "ask" },
{ "action": "deepwiki_*", "resource": "*", "effect": "ask" },
{ "action": "context7_*", "resource": "*", "effect": "ask" }
```

`agents/financial-analyst.md` already carries `websearch "*" allow`, so it
keeps websearch; the other 15 agents resolve it to `ask` (delivery-
management resolves to `deny` via its own `* *` catch-all deny - pinned
explicitly, see below). No `websearch` allow was added anywhere else,
`agents/delivery-management.md` is unchanged, and `webfetch`,
`markitdown_*`, `lightpanda_*` are untouched. No `execute` rule was added:
Code Mode must keep working without prompting, so `execute` stays `allow`
for the 14 non-catch-all agents (the 2 catch-alls deny it via their own
`* *` deny - pinned explicitly, not silently).

### Fix 3 - the `*.md` shadowing was a confirmed privilege-escalation path (TASK 3c)

The old suite pinned a carve-out: `agents/director.md` resolving to ALLOW
for agents carrying an `edit "*.md"` allow. That shadowing is a CONFIRMED
privilege-escalation path - a scoped doc-edit allow re-opening the agents
directory past the global `agents/*` deny (last match wins). The carve-out
is REMOVED: the `config-dir` test now expects `deny` for EVERY
agent/probe combination (832 assertions: 16 agents x 13 probes x 2 modes x
chain+policies). Any future `*.md`-shaped allow that re-opens `agents/`
fails the suite instead of being silently accepted. On current disk no
agent carries a bare `edit "*.md"` allow (atomic-spec-blueprint kept only
`docs/**`; delivery-management has `edit "projects/*.md"` allow;
financial-analyst has `edit "finance/*.md"` + `edit "finance/*.csv"`
allows - none of which match `agents/` paths), so the flip is guard-only
today and load-bearing tomorrow.

### Config-dir set: 11 -> 20, mirrored, plus the policies backstop (TASK 3d)

The config-dir edit-deny set is now 20 entries in exact order
(`$HOME/.config/opencode/*`, `$HOME/.zshrc`, `$HOME/.zshenv`,
`$HOME/.zprofile`, `$HOME/.bashrc`, `opencode.jsonc`, `agents/*`,
`.zshrc`, `.zshenv`, `.zprofile`, `.bashrc`, `plugins/*`,
`commands/*`, `skills/*`, `AGENTS.md`, `test/*`, `package.json`,
`*/agents/*`, `*/plugins/*`, `*/AGENTS.md`), pinned identically in the
global `permissions` layer AND in `agents/implementation-agent.md` (which
mirrors them because its own `edit "*" allow` would otherwise shadow the
global denies). NOTE - count discrepancy recorded honestly: the task brief
labels this set "19" but lists 20 patterns, and the live disk carries 20
(37 global edit denies = 17 PATH + 20); the suite pins the 20 actually
present. The `edit:**/.config/opencode/*` policies backstop is present
EXACTLY ONCE and denies the absolute config-dir path even when an
agent-level `edit "*" allow` is present in-memory (negative-control
Experiment G proves both directions). NOTE - position discrepancy recorded
honestly: the brief describes the backstop LAST in `policies`, but the live
file carries it at index 34 (after the 17 edit denies, before the 7 infix
denies); reordering live lines is out of scope, so it is pinned AS-IS -
behaviorally identical, since no other policy matches that resource.

### Corrected counts

- Global `permissions`: 111 -> **114** (3 egress asks added).
  Skeleton: `[0]` subagent `*` deny (still first); `[1]`
  external_directory `*` ask; `[2-4]` webfetch / markitdown_* /
  lightpanda_* asks; `[5-7]` websearch / deepwiki_* / context7_* asks;
  `[8]` shell `*` ask; `[9-14]` safe allows; `[15]` `cat *` deny;
  `[16-47]` 32 extension allows; `[48-54]` 7 infix denies; `[55]` exact
  `cat .env.example` allow; `[56]` `rm -rf *` deny; `[57]` `git push *`
  ask; `[58-74]` 17 read denies; `[75]` read example allow; `[76-92]` 17
  edit denies; `[93-112]` 20 config-dir denies; `[113]` edit example
  allow. 10 `//` comments.
- `policies`: **46** statements, pinned in exact order: 17 read denies
  (0-16), 17 edit denies (17-33), backstop (34), 7 `shell:cat` infix
  denies (35-41), `shell:cat .env.example` allow (42), `shell:rm -rf *`
  deny (43), `read:*.env.example` (44), `edit:*.env.example` (45).
- Agent cat blocks: `cat *` deny + 32 allows + 7 infix denies + 1 exact
  allow in the global layer AND each of the 3 shell agent files, with the
  deny required immediately before the first allow (suite
  `checkAgentCatBlock` now FAILS a layer missing it, instead of forbidding
  it). `checkGlobalShellBlock` unchanged.
- Suite-only `$HOME` note: the suite does NOT model engine-side `$HOME`
  expansion (documented next to the `parseJsonc` limitation note). The
  literal `$HOME/...` probe and the expanded absolute form (built from
  `process.env.HOME`) are probed side by side; if the engine ever expands
  `$HOME`, the literal probes fail loudly.

### Executed test output (TASK 3i)

`bun test test/permissions.test.ts` from `/home/amurru/.config/opencode`
(EXECUTED 2026-10-20, bun 1.3.14) - all 17 pre-existing tests pass plus 2
new tests (19 total):

```text
bun test v1.3.14-canary.1 (0d9b296a)

test/permissions.test.ts:
mode=trailing-on assertions=1614 failures=0
mode=trailing-off assertions=1614 failures=0
agents=16 [architect-strategy,atomic-spec-blueprint,code-reviewer,codebase-doctor,delivery-management,director,documentation-support,financial-analyst,implementation-agent,infra-data-agent,product-strategy,quality-test-agent,security-audit-deep,security-audit-engine,senior-mentor,ui-ux-designer]
layer-structure assertions=925 failures=0
matcher-semantics assertions=7 failures=0
corrected-cat assertions=25 failures=0
unlisted-cat assertions=16 failures=0
subagent assertions=70 failures=0
external-directory assertions=128 failures=0
config-dir assertions=832 failures=0
webfetch assertions=64 failures=0
mcp assertions=256 failures=0
egress assertions=256 failures=0
readonly assertions=40 failures=0
runners assertions=16 failures=0
parseJsonc assertions=4 failures=0
rm-rf assertions=4 failures=0
negative-control assertions=642 failures=0

 19 pass
 0 fail
 39 expect() calls
Ran 19 tests across 1 file. [1012.00ms]
```

New/changed suite coverage: `config-dir` probes expanded 4 -> 13 per
agent (8 paths + 3 `./` traversals + literal and expanded absolute
forms), all deny on chain AND via policies in both trailing modes;
`egress` (new, 256 assertions) pins websearch/deepwiki_ask/context7_query
to ask (financial-analyst websearch allow; catch-all denies) and
`execute` to allow (catch-all denies); `unlisted-cat` (new, 16
assertions) pins `cat notes` deny in the global chain and all 3 shell
agents; negative control gains Experiments G (backstop removal +
shadowing `edit *` allow), H (agent `cat *` removal - flips deny->ask
for implementation-agent, the only agent whose `shell *` is `ask`) and I
(websearch ask removal - flips ask->allow for director); Experiment D now
removes 20 denies and asserts the RIGHT split (non-absolute probes flip
with-policies, absolute probes still deny via the backstop). V2 resolution
model, dual trailing-rule modes, disk-derived 16-agent coverage, all
floors and every prior assertion are unchanged (the two stale comment
lines - "11 config-dir" and the `*.md` readonly note - were corrected;
no assertion was weakened). `CONFIG_DIR` negative-control live-file pins
updated to 37 edit denies / 46 policies - the previous 28/45 pins are why
the suite was RED.

### Agent inventory (unchanged, re-verified)

14 agents carry permissions blocks (architect-strategy,
atomic-spec-blueprint, code-reviewer, delivery-management, director,
documentation-support, financial-analyst, implementation-agent,
infra-data-agent, product-strategy, quality-test-agent,
security-audit-deep, security-audit-engine, senior-mentor); exactly 2 are
rule-less and inherit `edit * allow` as a deliberate full-write grant
(codebase-doctor, ui-ux-designer - verified `grep -L 'permissions:'`).
Shell-cat layers: exactly 3 (code-reviewer, implementation-agent,
infra-data-agent - disk-derived via the `cat *.md` anchor, pinned
`toBe(3)`). `subagent *` deny stays first in global `permissions`;
`agents.build`/`agents.plan` blocks untouched; no agent `mode` changed;
no `" *"`-suffixed ALLOW added anywhere; no `execute`, `subagent:*`,
`integration.use`, `grep` or relative-form config-dir policy added.

### What remains OPEN (the report must not overstate the posture)

- Shell command CHAINING (`ls -la; cat .env`) is scanner-dependent - the V2
  docs say the shell resource is the "scanner-produced command string;
  compound commands may produce several", so whether a chained command is
  split into per-segment resources (and thus caught by the infix denies) or
  matched as one whole string is NOT statically decidable.
- Quote or glob metacharacters inside a `cat` argument can split a secret
  token so the infix denies do not match (the shell layer remains a
  backstop, not a boundary).
- `..` path traversal inside a Location-relative path is not caught by
  prefix patterns and needs engine-side canonicalization.
- `grep` and `glob` remain ungoverned because the `grep` resource is the
  regex, not the path.
- `websearch`/`deepwiki`/`context7` are now checkpoints rather than
  barriers, and an "Allow always" persists a project-scoped allow.
- The `subagent` deny lives in `permissions` only and cannot be mirrored
  into `policies` because a global `subagent:*` policy deny would also block
  the director.
- The 2 remaining rule-less agents (codebase-doctor, ui-ux-designer)
  inherit `edit * allow` and are a deliberate full-write grant.
- The `cat` allowlist is extension-based, so a research agent that needs to
  `cat` a file type outside the 32 listed extensions must have that
  extension added (one line per layer) - the `read` tool covers every
  extension regardless.
- Floor-note correction: the `egress` floor is `toBe(256)`
  (16 agents x 4 actions x 2 modes x chain+policies), not 512 - the draft
  floor double-counted; the implementation was correct.

## Addendum 5 2026-10-20 - stack runners for code-reviewer, `bun test` for the two runner agents, reviewer reporting convention

Step-0 baseline copies with `cp -p` + `cmp` verification live at
`/tmp/opencode-runners-20261020-184825/` (`opencode.jsonc`, all 16
`agents/*.md`, `test/permissions.test.ts`,
`docs/qa/permission-hardening-verification.md` - all cmp OK; the tree is
NOT a git repository, so the baseline directory is the frozen evidence).

### Grant 1 - code-reviewer gains 16 execution-only runner asks (TASK 1)

`agents/code-reviewer.md` reviews code across many stacks (Go, TypeScript,
Python, Rust, Java, .NET, Ruby, PHP) but could not run a single test or
linter for the stack under review. 16 shell entries were inserted
immediately AFTER the existing `gh api repos/*` ask entry and BEFORE the
end of the permissions list (`code-reviewer.md:165-213`), each `effect:
ask`, in the file's existing YAML style - nothing else in the file's
permissions changed:

`go test *`, `go vet *`, `bun test *`, `npm test *`, `tsc --noEmit *`,
`npx tsc --noEmit *`, `bunx tsc --noEmit *`, `pytest *`, `cargo test *`,
`cargo clippy *`, `mvn test *`, `gradle test *`, `dotnet test *`,
`rspec *`, `phpunit *`, `bun install *`.

Reasoning (recorded because the grantee is a read-only reviewer): running
a project's test suite executes that project's code, which for a role that
reads third-party pull requests is the one thing that should pass a human
checkpoint - hence `ask`, not `allow`. The V2 approval mechanism makes the
steady-state cost ONE decision per project per command family, because
"Allow always" saves a durable project-scoped approval; it is not a prompt
per run. The read-only guarantee is unaffected: `edit "*" deny` stays
(the reviewer's first permissions entry), so the reviewer still cannot
change what it reviews - confirmed by resolution (`edit src/index.ts`
resolves `deny`, see V4 below) and pinned by the suite's read-only test.

Why `tsc --noEmit *` and NOT `tsc *`: bare `tsc` EMITS `.js` files next
to the sources, which would be a write from a read-only reviewer.
`--noEmit` is type-check only.

Why `go build` is ABSENT: `go build` writes a binary into the working
tree. `go test` and `go vet` already compile and analyse the package, so
the compile check is covered without a write.

Why the space-before-asterisk form: consistent with the rest of the
roster - per the V2 matching rules a pattern ending in `" *"` matches the
command with trailing arguments AND without them, so `go test *` matches
both `go test ./...` and `go test` (trailing-on mode). Honestly recorded:
in trailing-OFF mode the bare no-argument forms (`bun test`, `tsc
--noEmit`, `npm test`, `bun install`) resolve to `deny` via the
reviewer's own `shell *` deny, while forms with trailing arguments
resolve to `ask` (V4 output below). Deny-by-default for a read-only role
is the safe direction for that divergence.

### Grant 2 - the two runner agents gain this project's runner (TASK 2)

- `agents/quality-test-agent.md:87-89`: one `bun test *` ask appended to
  its shell block after the 4 existing runner entries. Those 4
  (`npm test*`, `pytest*`, `cargo test*`, `go test*`) are byte-identical
  to the baseline - the no-space forms are deliberate, because the
  no-space form matches the bare invocation in both trailing-rule worlds.
- `agents/implementation-agent.md:297-299`: one `bun test *` ask appended
  after `cargo build *` (end of its runner group, before `git diff *`).
  Its 10 pre-existing spaced runner resources are byte-identical to the
  baseline (verified line-by-line, see V3).

No other shell rule in either file changed. `opencode.jsonc` is
byte-identical to the baseline (`cmp`): the global `permissions` (114)
and `policies` (46) arrays were not touched.

### Convention - verification reporting (TASK 3)

A `## Verification reporting` section was appended to the END of the
`code-reviewer.md` body (`:245-247`); no existing body text was modified.
It requires separating execution-verified from reading-verified findings
with an explicit basis label, naming any command that could not be run,
never presenting an unrun suite result as one's own, and treating a green
suite that asserts the wrong expectation as a finding, not a pass.

Reason: a green suite once pinned a live privilege-escalation path as
`expected: "allow"`, so "the suite is green" is not by itself evidence
that the configuration is correct.

### Suite changes (TASK 4)

- The `runners` test (`test/permissions.test.ts:1531+`) now asserts all 16
  reviewer runners resolve to `ask` on the rule chain AND with-policies in
  both trailing modes, plus `bun test *` ask for implementation-agent and
  quality-test-agent on chain AND with-policies in both modes; the 4
  original probes (including the `go version *` / `git diff *` allows)
  are unchanged. Structural pins added: exactly 16 reviewer runner asks
  and zero runner allows; exactly one `bun test *` ask in each runner
  agent; the 4 no-space quality-test-agent runners and the 10 spaced
  implementation-agent runners each still exactly one ask. Floor:
  `toBe(106)` = 22 probes x 2 modes x chain+policies (88) + 18
  structural checks.
- Negative control gains Experiment J (`test:2050+`, in-memory copies
  only): deleting the `bun test *` ask from quality-test-agent flips
  `bun test *` ask->deny on the mutated chain AND with-policies in both
  modes (the agent's own `shell *` deny is the last word once the runner
  ask is gone). implementation-agent is deliberately NOT covered by this
  experiment: its own `shell *` is `ask`, so removing the rule there
  would resolve to `ask` either way.
- No assertion weakened; V2 resolution model, dual trailing-rule modes,
  disk-derived 16-agent coverage, and all floors otherwise unchanged.

### Corrected counts

- `code-reviewer.md`: 53 -> **69** permissions entries (16 runner asks).
- `quality-test-agent.md`: 27 -> **28** (1 `bun test *` ask).
- `implementation-agent.md`: 103 -> **104** (1 `bun test *` ask).
- `opencode.jsonc`: unchanged - **114** permissions, **46** policies.
- Suite: **19 tests / 0 fail / 39 expect() calls**; `runners
  assertions=106` (was 16); `negative-control assertions=649` (was 642,
  +7 from Experiment J); `mode=trailing-on/off assertions=1614` each and
  `layer-structure assertions=925` unchanged.

### Executed test output

`bun test test/permissions.test.ts` from `/home/amurru/.config/opencode`
(EXECUTED 2026-10-20, bun 1.3.14):

```text
bun test v1.3.14-canary.1 (0d9b296a)

test/permissions.test.ts:
mode=trailing-on assertions=1614 failures=0
mode=trailing-off assertions=1614 failures=0
agents=16 [architect-strategy,atomic-spec-blueprint,code-reviewer,codebase-doctor,delivery-management,director,documentation-support,financial-analyst,implementation-agent,infra-data-agent,product-strategy,quality-test-agent,security-audit-deep,security-audit-engine,senior-mentor,ui-ux-designer]
layer-structure assertions=925 failures=0
matcher-semantics assertions=7 failures=0
corrected-cat assertions=25 failures=0
unlisted-cat assertions=16 failures=0
subagent assertions=70 failures=0
external-directory assertions=128 failures=0
config-dir assertions=832 failures=0
webfetch assertions=64 failures=0
mcp assertions=256 failures=0
egress assertions=256 failures=0
readonly assertions=40 failures=0
runners assertions=106 failures=0
parseJsonc assertions=4 failures=0
rm-rf assertions=4 failures=0
negative-control assertions=649 failures=0

  19 pass
  0 fail
  39 expect() calls
Ran 19 tests across 1 file. [1.83s]
```

### V4/V6 effective-resolution spot checks (EXECUTED, same V2 model as the suite)

code-reviewer, trailing-on (documented behavior): `go test ./...` ask,
`bun test` ask, `pytest -q tests/` ask, `tsc --noEmit` ask, `npm test`
ask, `bun install` ask; `edit src/index.ts` deny (reviewer still cannot
edit). Trailing-off divergence (reported, not bent): the four bare
no-argument forms (`bun test`, `tsc --noEmit`, `npm test`, `bun install`)
resolve to deny via the reviewer's own `shell *` deny, while forms with
trailing arguments resolve to ask. quality-test-agent and
implementation-agent: `bun test *` resolves to ask in BOTH trailing modes.

### Residuals this change does NOT close

- `grep` and `glob` remain ungoverned (the `grep` resource is the regex,
  not the path).
- The shell layer remains a backstop rather than a boundary (command
  chaining is scanner-dependent, and quote or glob metacharacters inside
  an argument can split a secret token past the infix denies).
- `..` traversal inside a Location-relative path still needs engine-side
  canonicalization.
- Code Mode's `execute` and its raw JavaScript `fetch()` are deliberately
  left ungated so Code Mode stays usable.
- The `cat` allowlist is extension-based, so a reviewer needing to `cat`
  a file type outside the 32 listed extensions must have that extension
  added.

## Addendum 6 2026-10-21 - the config-dir edit-deny set was HANDICAPPING agents (over-deny), narrowed 20 -> 15

### The reported failure

`Write internal/agents/identity.go` was denied for EVERY agent (the report
came from the implementation agent, which then fell back to shell
workarounds: the session log shows `rm internal/agents/t1.go && printf ...`
and a `python3` heredoc rewriting `internal/agents/identity.go`).

### Root cause (engine-verified, not inferred)

Two engine facts, both read out of the running `opencode` binary
(`packages/opencode` bundle: `FileAccess.resolve`, `FileAccess.authorizeRead`
and the `write`/`edit`/`patch` tool bodies) and confirmed against the V2
docs:

1. The `edit` resource for a path INSIDE the active Location is the
   **Location-relative** path (`path.resolve` against the Location, then
   `path.relative`); only an external path is reported as a canonical
   absolute path (and then `external_directory` fires first).
2. The resource matcher is a whole-value glob in which `*` spans `/`
   (V2 docs, "Matching": "`*` - Zero or more characters, including `/`").

Consequence: the config-dir deny set's `*/agents/*` compiled to
`^.*/agents/.*$`, which matches `internal/agents/identity.go` - a PROJECT
path, not a config-dir path. The same held for `*/plugins/*`,
`*/AGENTS.md`, `agents/*`, `plugins/*`, `commands/*`, `skills/*`, `test/*`
and `package.json`. The rules were written to protect the OpenCode config
dir, but as Location-relative patterns they protected PROJECT
DIRECTORIES INSTEAD, while doing nothing for the config dir itself beyond
the two `$HOME/...` entries.

### The change

`opencode.jsonc` (global `permissions`) and `agents/implementation-agent.md`
(the mirror - load-bearing, because the agent's own `edit "*" allow` is
appended AFTER the global layer and would otherwise shadow the global
denies) both now carry the same 15-entry config-dir deny set:

- absolute boundary (unchanged intent): `$HOME/.config/opencode/*` plus the
  NEW `**/.config/opencode/*` (the `$HOME` form depends on engine-side
  expansion, the `**` form does not, and it is the pattern that keeps the
  expanded absolute path denied on the rule chain alone);
  `$HOME/.zshrc`, `$HOME/.zshenv`, `$HOME/.zprofile`, `$HOME/.bashrc`;
- Location-relative config levers (narrowed): `opencode.jsonc`, `AGENTS.md`,
  `agents/*.md` (was `agents/*`), `plugins/*.ts` + `plugins/*.js` (was
  `plugins/*`), `.zshrc`, `.zshenv`, `.zprofile`, `.bashrc`.

DROPPED (they matched project paths, not config-dir paths): `agents/*`,
`plugins/*`, `commands/*`, `skills/*`, `test/*`, `package.json`,
`*/agents/*`, `*/plugins/*`, `*/AGENTS.md`.

The `policies` layer gains 5 Location-relative backstops - `edit:opencode.jsonc`,
`edit:AGENTS.md`, `edit:agents/*.md`, `edit:plugins/*.ts`, `edit:plugins/*.js` -
so the config levers cannot be re-opened by an agent-level allow (a policy
runs after the rule chain and after saved approvals). Counts: global
`permissions` 114 -> 109, `policies` 46 -> 51.

### Live verification (EXECUTED against the running engine, not the model)

The engine exposes `POST /api/session/{id}/permission`, which evaluates a
permission without an LLM round trip. Two sessions in the same location
(`/tmp/opencode/live-test`) were compared: one carrying the OLD
implementation-agent rule set (reconstructed from the pre-change backup),
one the live configuration. Same engine, same session location, same agent:

| resource | OLD engine | NEW engine |
|---|---|---|
| `internal/agents/identity.go` | deny | **allow** |
| `internal/plugins/foo.ts` | deny | **allow** |
| `test/identity_test.go` | deny | **allow** |
| `package.json` | deny | **allow** |
| `skills/custom/SKILL.md` | deny | **allow** |
| `commands/quick.md` | deny | **allow** |
| `docs/AGENTS.md` | deny | **allow** |
| `agents/director.md` | deny | deny |
| `opencode.jsonc` | deny | deny |
| `src/main.go` | allow | allow |

End-to-end tool check (`opencode run --agent implementation-agent --auto`):
the `write` tool now creates `internal/agents/identity.go` and
`internal/agents/identity2.go` in a project location, while `agents/evil.md`
still returns `Permission denied: edit` - the config lever stays closed and
the agent did NOT fall back to a shell workaround.

### Suite changes

- `CONFIG_DIR_DENY_SET` 20 -> 15 entries; the config-dir probe list is now
  11 (9 relative levers + 2 absolute forms). The 3 `./...` traversal probes
  are REMOVED: they denied only via the `*/...` patterns, and the engine
  canonicalises a path before computing the resource, so a resource never
  carries a `./` prefix (those probes modelled a string the engine cannot
  produce).
- NEW test `project paths stay writable` (297 assertions): STRUCTURAL - no
  pattern of the config-dir deny set may match a project path (11 paths,
  including the reported `internal/agents/identity.go`); BEHAVIOURAL - the
  write-grant agents (implementation-agent, codebase-doctor, ui-ux-designer)
  resolve every project path to `allow`, on the chain and with policies.
- The negative control now distinguishes the two kinds of config-dir probe
  by asking whether a deny POLICY covers it: the policy-covered levers stay
  denied (the backstop holds), the shell-startup files flip to allow (the
  mirror is load-bearing for them).

### Executed test output (EXECUTED 2026-10-21, bun 1.3.14)

```text
bun test v1.3.14-canary.1 (0d9b296a)

test/permissions.test.ts:
mode=trailing-on assertions=1614 failures=0
mode=trailing-off assertions=1614 failures=0
agents=16 [architect-strategy,atomic-spec-blueprint,code-reviewer,codebase-doctor,delivery-management,director,documentation-support,financial-analyst,implementation-agent,infra-data-agent,product-strategy,quality-test-agent,security-audit-deep,security-audit-engine,senior-mentor,ui-ux-designer]
layer-structure assertions=930 failures=0
matcher-semantics assertions=7 failures=0
corrected-cat assertions=25 failures=0
unlisted-cat assertions=16 failures=0
subagent assertions=70 failures=0
external-directory assertions=128 failures=0
config-dir assertions=704 failures=0
project-paths assertions=297 failures=0
webfetch assertions=64 failures=0
mcp assertions=256 failures=0
egress assertions=256 failures=0
readonly assertions=40 failures=0
parseJsonc assertions=4 failures=0
rm-rf assertions=4 failures=0
negative-control assertions=624 failures=0

 19 pass
 1 fail
 40 expect() calls
Ran 20 tests across 1 file. [704.00ms]
```

### PRE-EXISTING FAILURE (not caused by this change, NOT fixed here)

`test runners ask; safe commands stay allow` fails: the suite expects the 16
runner entries of `agents/code-reviewer.md` to be `effect: ask`, but 14 of
them are `effect: allow` on disk (`rspec *` and `phpunit *` are `ask`).
The same test fails on the pre-change baseline (`/tmp/opencode/permfix-20261021/`
copy: 18 pass / 1 fail, identical messages), so this is a stale test or a
stale agent file - NOT a regression from this change. It is outside the
scope of this remediation (the config-dir deny set); it belongs to
Codebase Doctor: decide whether the runner entries or the test is the
intended state.

### Residuals this change does NOT close

- A project whose ROOT directory contains `agents/*.md`, `plugins/*.ts` or
  `plugins/*.js` is still denied for the write-grant agents (the config
  levers are narrowed by file type, not by directory). Those three patterns
  are the residual price of closing the self-modification vector when the
  config dir IS the active Location.
- With the config dir as the active Location, the config dir's
  `commands/`, `skills/`, `test/` and `package.json` are editable again
  (they are covered by the ABSOLUTE rule whenever the config dir is
  reached from another Location). They are content, not permission levers.
- The `$HOME` expansion is still not modelled by the suite; the
  `**/.config/opencode/*` entry is what makes the expanded absolute form
  deny on the rule chain alone.
- `grep`/`glob`, shell chaining and quote metacharacters remain outside the
  deny patterns (unchanged from the earlier addenda).

## Addendum 7 2026-10-21 - the agents were BLINDED: blanket `shell "*" deny` removed, role toolchains enabled

### The reported failure

The Quality Assurance agent ("quality-test-agent") kept failing with
permission errors. The cause was not the QA agent's own rules: it carried a
blanket `shell "*" deny`, which - because an agent's own rules are appended
AFTER the global rules and the LAST match wins - shadowed the global layer's
vetted observation set. The QA agent could not run `ls`, `find`, `grep`,
`cat` or `git` at all; it could only run 5 test runners, and it could only
write inside `tests/`, `test-plans/` and `docs/qa/`.

The same blanket deny was present in 12 of the 16 agents, so the class of
failure was systemic, not local.

### The change

**Global layer (`opencode.jsonc`)** - 109 -> 118 permissions, 51 policies
UNCHANGED. The safe-observation set grew by 9 entries (each command in the
bare AND the `" *"` form, so it works whether or not the engine applies the
documented trailing-" *" rule): `ls`, `pwd`, `find`, `grep`, `wc`. The
`cat *` deny, the 32-entry cat allowlist, the 7 infix denies, the secret
read/edit runs, the config-dir denies and the `rm -rf *` deny are all
UNCHANGED.

**Every agent** - the blanket `shell "*" deny` is GONE. The global layer
now owns the shell posture for all of them: vetted safe set ALLOW, anything
else ASK, secrets and `rm -rf` DENY. The per-agent `edit` scoping, the
17-entry secret deny runs and the trailing `edit "*.env.example"` allow are
UNCHANGED.

**Role toolchains enabled** (all `allow` unless noted):

| agent | gained |
|---|---|
| quality-test-agent | the test toolchain (npm/bun/pytest/go/cargo/vitest/jest/mvn/gradle/dotnet/rspec/phpunit/deno/flutter/dart/tox/rake + `npm run test\|coverage\|lint\|typecheck`, coverage report/html); edit scope widened to the conventional test locations (`test/`, `spec/`, `__tests__/`, `e2e/`, `features/`, `**/*.test.*`, `**/*.spec.*`, `**/test_*.py`, `**/*_test.go`, `**/*_test.rs`, `**/conftest.py`, `**/*Test.java`, `**/*Tests.cs`, `**/*_spec.rb`); `npm run *` / installs stay ASK |
| codebase-doctor | the build+test toolchain (build/vet/clippy/compile/tsc --noEmit + the test runners); `npm run *`, `make*` and installs stay ASK |
| code-reviewer | `find`/`grep`/`wc`; the 16 runner entries stay ALLOW, `bun install *` stays ASK; `rspec *` moved from ASK to ALLOW for consistency with the other runners |
| implementation-agent | `find`/`grep`/`wc` (+ the bare forms of ls/pwd/find/grep/wc); runners stay ASK |
| architect-strategy, product-strategy, documentation-support, atomic-spec-blueprint, director, senior-mentor | observation commands (they were blind); `edit` scopes unchanged |
| security-audit-engine, security-audit-deep | the scanner toolchain (semgrep, gitleaks, trivy, osv-scanner, govulncheck, npm/pnpm/yarn audit, pip-audit, safety, cargo audit, bundle audit, dependency:tree, ls) |
| infra-data-agent | `find`/`grep`/`wc` + `helm template\|lint\|list` |
| ui-ux-designer | the front-end toolchain (build/lint/typecheck/test, `vite*`, `python3 -m http.server*`); dev/preview servers and installs stay ASK |
| delivery-management, financial-analyst | the `* *` catch-all is KEPT, but `grep`/`glob`/`list` and the read-only observation commands are re-opened explicitly; both now carry the canonical cat block and a `websearch *` allow; financial-analyst additionally gets `python *` (ASK) and `cat` for csv/json/md/txt |

### Effective posture (EXECUTED, suite model, both trailing modes)

- `ls`/`find`/`grep`/`cat <code>`/`git status|diff|log|show|branch` -> ALLOW
  for all 16 agents (the 2 catch-all agents allow the observation commands
  and the `read` tool; their shell `cat` is limited to the extensions they
  re-opened).
- `cat .env` / `cat id_rsa` / `cat server.pem` -> DENY for all 16.
- `rm -rf ...` -> DENY for all 16.
- `edit agents/director.md`, `edit opencode.jsonc`, `edit AGENTS.md` ->
  DENY for all 16 (the policies backstop holds).
- `edit src/index.ts` -> DENY for the scoped-edit agents, ALLOW for the
  three write-grant agents (implementation-agent, codebase-doctor,
  ui-ux-designer).
- `npm test` -> ALLOW for quality-test-agent / codebase-doctor /
  code-reviewer / ui-ux-designer, ASK elsewhere.
- `npm run deploy` -> ASK everywhere (the broad `npm run *` ask is placed
  BEFORE the specific `npm run test*` allows, so the specific allow wins).

### Executed test output (EXECUTED 2026-10-21, bun 1.3.14)

```text
bun test v1.3.14-canary.1 (0d9b296a)

test/permissions.test.ts:
mode=trailing-on assertions=2054 failures=0
mode=trailing-off assertions=2054 failures=0
agents=16 [architect-strategy,atomic-spec-blueprint,code-reviewer,codebase-doctor,delivery-management,director,documentation-support,financial-analyst,implementation-agent,infra-data-agent,product-strategy,quality-test-agent,security-audit-deep,security-audit-engine,senior-mentor,ui-ux-designer]
layer-structure assertions=1111 failures=0
matcher-semantics assertions=7 failures=0
corrected-cat assertions=29 failures=0
unlisted-cat assertions=68 failures=0
subagent assertions=70 failures=0
external-directory assertions=128 failures=0
config-dir assertions=704 failures=0
project-paths assertions=297 failures=0
webfetch assertions=64 failures=0
mcp assertions=256 failures=0
egress assertions=256 failures=0
readonly assertions=100 failures=0
observation assertions=768 failures=0
runners assertions=463 failures=0
parseJsonc assertions=4 failures=0
rm-rf assertions=6 failures=0
negative-control assertions=653 failures=0

 21 pass
 0 fail
 43 expect() calls
Ran 21 tests across 1 file. [1277.00ms]
```

The suite was RED before this pass (19 pass / 1 fail: the `runners` test
expected the code-reviewer runner entries to be `ask` while 14 of them were
`allow` on disk - the stale-test/stale-file divergence Addendum 6 handed to
Codebase Doctor). That divergence is now resolved in the intended
direction: the FILE wins (the runners are ALLOW) and the TEST was updated
to pin it, plus the `rspec *` entry was normalised to ALLOW.

### Suite changes

- NEW test `every agent can OBSERVE the repo (no agent is blind)` (768
  assertions): 16 agents x 12 observation probes x 2 modes x
  chain+policies. This is the regression guard for this pass - a future
  blanket `shell "*" deny` fails here.
- `read-only agents stay read-only on FILES; observation is allowed` (100):
  the read-only guarantee is now asserted where it actually lives (the
  `edit` deny), and the shell observation is asserted as ALLOW.
- `runners: the toolchain each role needs is enabled` (463): per-agent
  probe tables for the three ALLOW-runner agents, the ASK checkpoints, and
  the structural pins (exactly one allow per runner resource; the broad
  `npm run *` ask must come BEFORE the specific allows).
- `unlisted cat denies in every agent layer` (68): extended from the 3
  cat-block agents to ALL 16 - the global `cat *` deny now covers every
  agent that does not carry its own block.
- The matrix shell layer now runs for EVERY non-catch-all agent (not just
  the 3 cat-block agents): 2054 assertions per mode, 0 failures.
- Layer pins updated: global permissions 109 -> 118 (the safe-allow list is
  15 entries at indices 9-23, the `cat *` deny at 24, the exact-literal
  allow at 64); the shell-cat agent list is now 5 (delivery-management and
  financial-analyst carry the canonical cat block explicitly).
- Negative control: Experiment F now asserts that dropping the
  security-audit-engine / senior-mentor blocks flips the EDIT probe
  (the read-only guarantee is load-bearing) while the SHELL probe no longer
  flips (observation comes from the global layer); Experiment J follows
  quality-test-agent's runner allow (allow -> ask when removed); NEW
  Experiment K removes the 9 observation allows in memory and asserts the
  observation probes flip allow -> ask; Experiment I now expects
  delivery-management's explicit `websearch *` allow.
- The `rm -rf` test documents the new bare-`rm -rf` behaviour: DENY in
  trailing-on mode (the global `rm -rf *` deny), `ask` in trailing-off mode
  (nothing matches the bare form, so the global `shell *` ask is the last
  word) - and DENY in both modes for a catch-all agent.

### Engine verification (EXECUTED against the running engine, not the model)

- `opencode debug config` loads the new config; `opencode debug agents`
  loads all 16 custom agents plus the 7 built-ins with no error.
- The loaded agent list shows NO agent with a `shell "*" deny` anymore, and
  every agent carrying the global cat block - the change is in the LIVE
  engine's rule chain, not only in the model.
- `opencode --auto` documents its semantics as "auto-approve permissions
  that are not explicitly denied": an `ask` is auto-approved in an
  automated run, so the hard failures the user saw were DENY rules - the
  `cat *` deny (see below), not the asks.

### Side finding: why `cat $GOMOD/go.mod` and `cat > main.go <<EOF` fail

Reported against the build agent. The cause is the global `cat *` deny plus
the 32-entry EXTENSION allowlist:

- `cat $GOMOD/go.mod` - `go.mod` ends in `.mod`, which is NOT in the
  allowlist (`.md` is, `.mod` is not), so the `cat *` deny is the last
  matching rule -> DENY.
- `cat > main.go <<'EOF' ... EOF` - a `cat` invocation with a redirect:
  `cat *` matches and no extension allow matches a heredoc write -> DENY ->
  "Permission denied: shell".

The engine splits a compound command into per-invocation resources (that is
why the `cat` in the middle of a long `GOMOD=...; echo; cat ...; ls ...`
line is matched at all). The `read` tool is not extension-limited and reads
`go.mod`/`go.sum` fine; the `write`/`edit` tool replaces the heredoc. Adding
`cat *.mod` / `cat *.sum` to the global allowlist is a one-line change per
extension, but it also means `cat` can read those files anywhere - left to
the user's decision, NOT done in this pass.

### Residuals this change does NOT close

- The shell layer is a BACKSTOP, not a boundary: an `edit` deny does not
  constrain shell redirection (`echo x > file` is an ASK, not a DENY), and
  the `grep` tool / `grep *` command can still recover secret CONTENT
  (`grep` resources are the REGEX, not the path). This was already an
  accepted residual; making `grep` a global allow makes it explicit rather
  than hidden behind a blanket deny.
- `ask` is a checkpoint, not a barrier: an `ask` prompts the human, and
  "Allow always" persists a project-scoped approval.
- The `cat` allowlist is still extension-based: a file type outside the 32
  listed extensions (`.mod`, `.sum`, `.lock`, ...) must be read with the
  `read` tool or added to the allowlist.
- The shell layer still cannot see inside a `cat` argument split by quote or
  glob metacharacters; unchanged from the earlier addenda.

## Addendum 8 2026-10-21 - cat allowlist widened (mod/sum/lock) + the "prefer the built-in tools" directive

### Decision

`cat` on the three file families that are not source code and were rejected
by the extension allowlist is now allowed: `cat *.mod` (go.mod),
`cat *.sum` (go.sum), `cat *.lock` (Cargo.lock and friends). The 32-entry
allowlist is now 35 entries, in the same order in EVERY layer (the global
layer and the 5 agent cat blocks): the 3 new entries sit directly after
`cat *.toml`.

The `cat *` deny, the 7 infix secret denies, the exact-literal
`cat .env.example` allow and the policies backstop are UNCHANGED, so
`cat .env`, `cat id_rsa`, `cat server.pem`, `cat *.key` still DENY.

Counts: global permissions 118 -> 121; policies still 51; the cat
allowlist is 35 entries per layer.

### The directive (the real fix for the heredoc case)

`~/.config/opencode/AGENTS.md` (the GLOBAL instructions file, loaded for
every project) now carries a "Prefer the built-in tools over the shell"
section:

- read a file with `read`, not `cat`/`head`/`tail` - `read` is not
  extension-limited;
- find and search with `glob` and `grep`, not with `find`/`rg`/`grep`;
- create or change a file with `write`/`edit`/`patch`, NEVER through the
  shell (`cat > file <<EOF`, `echo x > file`, `sed -i`);
- use the shell only for what the built-in tools cannot do: test suites,
  builds, linters, formatters, package managers.

Why this matters more than the allowlist: the `cat` allowlist is
EXTENSION-based, so a file type nobody listed is still rejected, and the
rejection is a hard DENY. The `read`/`write`/`edit` tools have no such
list. The directive removes the failure mode instead of enumerating it.

### Verified behaviour (EXECUTED, suite model, both trailing modes)

| command | before | after |
|---|---|---|
| `cat $GOMOD/go.mod` | deny (`.mod` not in the allowlist) | **allow** |
| `cat go.sum` | deny | **allow** |
| `cat Cargo.lock` | deny | **allow** |
| `cat main.go` | allow | allow |
| `cat .env` / `cat id_rsa` | deny | deny |
| `cat > main.go` (redirect, no heredoc) | allow (matches `cat *.go`) | allow |
| `cat > main.go <<'EOF' ... EOF` (heredoc) | deny (`cat *` deny; the resource ends with the heredoc body, so no extension allow matches) | deny - the directive routes the model to the `write` tool instead |

### Suite

`bun test test/permissions.test.ts` - 21 pass / 0 fail. The layer pins
(the 35-entry allowlist in every layer, the global count 121, the
exact-literal allow at index 67) catch a layer that drifts out of sync.

The first attempt at this change FAILED the suite and the guard did its job:
the patch script dropped the repeated `- action: shell` key, so YAML merged
the three new entries into the previous mapping (duplicate keys) and
`cat *.toml`, `cat *.mod` and `cat *.sum` silently disappeared from the
parsed rules. The layer pin reported the mismatch immediately.
