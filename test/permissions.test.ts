import { describe, test, expect } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Guards the secret-hardening permission config (opencode.jsonc + agent
// frontmatter) against regressions of the class that made `.env.example`
// unreadable: last-match-wins ordering mistakes and dependence on the single
// documented behaviour that "a pattern ending in ' *' also matches the value
// without arguments". The whole matrix runs TWICE - once with that trailing
// rule ENABLED and once DISABLED - and both runs must pass, proving the
// config is safe whether or not the documented behaviour holds.
//
// The suite reads the LIVE config and LIVE agent frontmatter. Every
// expected-deny probe asserts BOTH the bare rule chain AND the
// policies-wrapped result, so a deny that comes only from the policies layer
// FAILS instead of silently masking a missing rule-chain deny. The
// layer-structure test pins the canonical runs (exact entries, exact
// order) in every layer that carries them, and the negative-control test
// proves the suite detects surgical removals from an in-memory copy.
//
// CORRECTED cat design (Addendum 3): a wildcard allow such as
// `cat *.env.example` is anchored to the END of the command string, so
// `cat .env .env.example` matched it and - as the last matching rule - was
// ALLOWED, leaking the secret. The fix is 7 INFIX denies (the secret token
// may appear in ANY argument position) plus ONE EXACT-LITERAL allow
// `cat .env.example`. An exact literal cannot match a multi-argument command,
// so `cat -n .env.example` and `cat project/.env.example` now DENY. That is
// an accepted, deliberate cost: templates are read with the `read` tool.
//
// Addendum 4: every shell-cat layer (global + the 3 shell agents) now opens
// with its own `cat *` deny (implementation-agent's `shell *` ask would
// otherwise outrank the global deny and leave unlisted `cat` at `ask`);
// `websearch`, `deepwiki_*` and `context7_*` are `ask` checkpoints
// (financial-analyst keeps its `websearch *` allow); the `agents/director.md`
// `*.md`-shadowing carve-out is REMOVED - a confirmed privilege-escalation
// path, now pinned as deny-for-everyone; the config-dir edit-deny set is 15
// entries (mirrored in implementation-agent) with an
// `edit:**/.config/opencode/*` policies backstop plus 5 Location-relative
// config-lever policy backstops; `execute` is deliberately
// ungated so Code Mode keeps working. Counts: 109 global permissions,
// 51 policies.
//
// Addendum 6: the config-dir edit-deny set was NARROWED from 20 to 15
// entries. The dropped patterns (`agents/*`, `plugins/*`, `commands/*`,
// `skills/*`, `test/*`, `package.json`, `*/agents/*`, `*/plugins/*`,
// `*/AGENTS.md`) matched PROJECT paths, not config-dir paths: the engine
// matcher lets `*` span `/`, so `*/agents/*` denied a project file like
// `internal/agents/identity.go` for EVERY agent - the reported
// implementation-agent write failure. The config dir stays protected by the
// ABSOLUTE rules (`$HOME/.config/opencode/*`, `**/.config/opencode/*`) and
// by the Location-relative rules narrowed to the config levers
// (`opencode.jsonc`, `AGENTS.md`, `agents/*.md`, `plugins/*.ts`,
// `plugins/*.js`). The new "project paths stay writable" test pins the
// unblocking.
//
// Addendum 7: the agents were UN-HANDICAPPED. Every custom subagent used
// to carry a blanket `shell "*" deny`, which shadowed the global layer's
// vetted observation set (ls / find / grep / wc / git read-only / cat by
// extension) and produced hard "Permission denied" errors - the QA agent
// could not even look at the tests it was asked to write. The blanket
// deny is GONE from every agent: the global layer now owns the shell
// posture (safe set ALLOW, everything else ASK, secrets and `rm -rf`
// DENY). What stayed: the per-agent EDIT scoping, the secret deny runs,
// the cat extension allowlist, and the config-dir denies.
//
// Counts after this pass: 113 global permissions, 51 policies, 16 agents
// all carrying an explicit permissions block.
//
// Uses only the bun runtime and Bun built-ins (Bun.file, Bun.YAML, node:fs).

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CONFIG_PATH = join(ROOT, "opencode.jsonc");
const AGENTS_DIR = join(ROOT, "agents");

type Rule = { action: string; resource: string; effect: string };

// --- JSONC parsing ----------------------------------------------------------
// Bun.file(...).json() rejects trailing commas and `//` comments, so strip
// both here. `//` is stripped ONLY outside string literals because the file
// carries a `$schema` value with `//` inside a URL string. Trailing commas
// are stripped ONLY outside string literals (a single char-aware pass).
//
// NOTE on stripper limitations: this pass does not support `/* */` block
// comments. A trailing comma separated from its closing `}`/`]` by a
// comment-only line is SKIPPED over (the lookahead jumps whitespace AND `//`
// comments) so it does not survive stripping. The config file uses neither
// `/* */` nor any other exotic construct, so the remaining limitation is
// documented here rather than fixed with a dependency.
//
// NOTE on `$HOME`: the suite does NOT model engine-side `$HOME`
// expansion. Literal `$HOME/...` patterns match only the literal string;
// an expanded absolute form (built from `process.env.HOME`) is probed
// alongside as a separate control. If the engine ever expands `$HOME`,
// the literal probes stop matching and this suite fails loudly.
function parseJsonc(text: string): any {
  let out = "";
  let inStr = false;
  let esc = false;
  let i = 0;
  const n = text.length;
  const skipTrivia = (k: number): number => {
    // Skip whitespace and `//` comment lines. Used by the trailing-comma
    // lookahead so a comma followed by a comment-only line then `}`/`]`
    // is still recognised as trailing.
    while (k < n) {
      if (/\s/.test(text[k])) {
        k++;
        continue;
      }
      if (text[k] === "/" && text[k + 1] === "/") {
        while (k < n && text[k] !== "\n") k++;
        continue;
      }
      break;
    }
    return k;
  };
  while (i < n) {
    const c = text[i];
    if (inStr) {
      out += c;
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      i++;
      continue;
    }
    if (c === '"') {
      inStr = true;
      out += c;
      i++;
      continue;
    }
    // `//` comment outside a string: skip to end of line.
    if (c === "/" && text[i + 1] === "/") {
      while (i < n && text[i] !== "\n") i++;
      continue;
    }
    // Trailing comma outside a string: drop a `,` followed by only
    // whitespace and/or `//` comments and then `}` or `]`.
    if (c === ",") {
      const j = skipTrivia(i + 1);
      if (j < n && (text[j] === "}" || text[j] === "]")) {
        i++;
        continue;
      }
      out += c;
      i++;
      continue;
    }
    out += c;
    i++;
  }
  return JSON.parse(out);
}

// --- Agent frontmatter ------------------------------------------------------
function extractFrontmatter(md: string, name: string): string {
  const m = md.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) throw new Error(`no YAML frontmatter found in ${name}`);
  return m[1];
}

async function loadAgentRules(): Promise<Map<string, Rule[]>> {
  // Bun.YAML.parse is available in the installed bun (verified on bun 1.3+);
  // no fallback minimal parser is needed. Fail loudly if it ever goes away
  // rather than silently parsing with a weaker grammar.
  const YamlApi = (Bun as any).YAML;
  if (!YamlApi || typeof YamlApi.parse !== "function") {
    throw new Error("Bun.YAML.parse is not available in this bun runtime");
  }
  const byAgent = new Map<string, Rule[]>();
  for (const file of readdirSync(AGENTS_DIR).filter((f) => f.endsWith(".md")).sort()) {
    const name = file.replace(/\.md$/, "");
    const md = await Bun.file(join(AGENTS_DIR, file)).text();
    // Agents without a permissions block (codebase-doctor, ui-ux-designer)
    // have no frontmatter `---` section at all: they carry zero rules.
    let perms: Rule[] = [];
    try {
      const fm = YamlApi.parse(extractFrontmatter(md, file)) as any;
      const p = fm?.permissions ?? [];
      if (!Array.isArray(p)) throw new Error(`permissions is not a list in ${file}`);
      perms = p as Rule[];
    } catch (e) {
      if (/no YAML frontmatter/.test(String(e))) {
        perms = [];
      } else {
        throw e;
      }
    }
    byAgent.set(name, perms);
  }
  return byAgent;
}

// --- V2 resolution model (pure function) ------------------------------------
// Rule order: built-in base defaults, then global `permissions`, then the
// agent's own `permissions`. LAST match wins.
// Wildcards over the whole value: `*` matches zero or more characters
// INCLUDING `/`; `?` matches exactly one character. Case-sensitive.
function globToRegExp(pattern: string): RegExp {
  let src = "";
  for (const c of pattern) {
    if (c === "*") src += ".*";
    else if (c === "?") src += ".";
    else src += "^$\\.+()[]{}|".includes(c) ? "\\" + c : c;
  }
  return new RegExp("^" + src + "$");
}

// The shell rule, modelled EXACTLY: a pattern ending in " *" matches the
// value WITH trailing arguments AND the value without arguments (trailing
// " *" treated as optional). `trailingStarRule` toggles this behaviour so
// the suite can prove the config is safe whether or not the documented
// behaviour holds. Verified cases:
//   `cat *.env *` matches `cat .env` AND `cat .env /other`;
//   `cat *.env` matches `cat .env` but NOT `cat .env /other`;
//   `cat *.env.example` matches `cat .env.example` AND `cat -n .env.example`
//   but NOT `cat .env.example /other`.
function valueMatches(pattern: string, value: string, trailingStarRule: boolean): boolean {
  if (globToRegExp(pattern).test(value)) return true;
  if (trailingStarRule && pattern.endsWith(" *")) {
    if (globToRegExp(pattern.slice(0, -2)).test(value)) return true;
  }
  return false;
}

const BASE_DEFAULTS: Rule[] = [
  { action: "*", resource: "*", effect: "allow" },
  { action: "read", resource: "*.env", effect: "ask" },
  { action: "read", resource: "*.env.*", effect: "ask" },
  { action: "read", resource: "*.env.example", effect: "allow" },
];

function resolveRuleChain(
  toolAction: string,
  value: string,
  chain: Rule[],
  trailingStarRule: boolean,
): string | null {
  let result: string | null = null;
  for (const r of chain) {
    if (!globToRegExp(r.action).test(toolAction)) continue;
    if (valueMatches(r.resource, value, trailingStarRule)) result = r.effect;
  }
  return result;
}

// `policies` are applied AFTER the rule chain. Policies are ordered and the
// LAST matching policy wins (mirroring the rule chain): a matching deny that
// is the last word makes the result deny regardless of the rule chain, while
// a later matching allow lifts an earlier broader policy deny and then the
// rule chain decides; with no matching policy the rule chain decides.
//
// NOTE on the blueprint wording ("if any policy deny matches, the result is
// deny"): read literally, that would force `read:*.env.*` (deny) to beat
// `read:*.env.example` (allow) for `.env.example` itself, which contradicts
// the required assertion that `.env.example` resolves to allow. The config
// places the narrower allows AFTER the broader denies in the policies array,
// i.e. the allows are meant to lift the earlier denies ("an allow only lifts
// an earlier broader policy deny"), so last-match-wins is the coherent model.
function resolveWithPolicies(
  toolAction: string,
  value: string,
  chain: Rule[],
  policies: Rule[],
  trailingStarRule: boolean,
): string | null {
  const chainResult = resolveRuleChain(toolAction, value, chain, trailingStarRule);
  let lastPolicy: string | null = null;
  for (const p of policies) {
    if (p.action !== "tool.use") continue;
    const idx = p.resource.indexOf(":");
    if (idx < 0) continue;
    const pAction = p.resource.slice(0, idx);
    const pPattern = p.resource.slice(idx + 1);
    if (globToRegExp(pAction).test(toolAction) && valueMatches(pPattern, value, trailingStarRule)) {
      lastPolicy = p.effect;
    }
  }
  if (lastPolicy === "deny") return "deny";
  return chainResult;
}

// Does any deny POLICY cover this (action, resource) pair? The policies
// layer runs AFTER the rule chain and turns an allow/ask into a deny, so a
// probe covered by a policy stays denied even when the rule chain would
// allow it. Used by the negative control to tell the two kinds of config-dir
// probe apart: the ones a policy holds (the config-lever backstops) and the
// ones only the implementation-agent mirror holds (the shell-startup files).
function policyDenies(toolAction: string, value: string, trailingStarRule: boolean): boolean {
  for (const p of POLICIES) {
    if (p.action !== "tool.use" || p.effect !== "deny") continue;
    const idx = p.resource.indexOf(":");
    if (idx < 0) continue;
    const pAction = p.resource.slice(0, idx);
    const pPattern = p.resource.slice(idx + 1);
    if (globToRegExp(pAction).test(toolAction) && valueMatches(pPattern, value, trailingStarRule)) return true;
  }
  return false;
}

// --- Canonical layer content ------------------------------------------------
// The exact 32-entry `cat` extension allowlist. Every shell-cat layer (the
// global layer and the 3 shell agent layers) must contain these entries, in
// this order, with effect "allow". These are the ONLY `cat` allows: there is
// no wildcard `cat *.env.example` allow anywhere (see SHELL_TWIN_ABSENT).
const CAT_ALLOWLIST = [
  "cat *.md",
  "cat *.markdown",
  "cat *.txt",
  "cat *.json",
  "cat *.jsonc",
  "cat *.yaml",
  "cat *.yml",
  "cat *.toml",
  "cat *.mod",
  "cat *.sum",
  "cat *.lock",
  "cat *.ts",
  "cat *.tsx",
  "cat *.js",
  "cat *.jsx",
  "cat *.mjs",
  "cat *.cjs",
  "cat *.py",
  "cat *.go",
  "cat *.rs",
  "cat *.java",
  "cat *.rb",
  "cat *.css",
  "cat *.scss",
  "cat *.html",
  "cat *.xml",
  "cat *.svg",
  "cat *.graphql",
  "cat *.proto",
  "cat *.sql",
  "cat Dockerfile*",
  "cat Makefile*",
  "cat README*",
  "cat CHANGELOG*",
  "cat LICENSE*",
];

// The exact 7-entry infix `cat` secret-deny run. The token may appear in ANY
// argument position (`*` spans spaces), so these catch secret-first AND
// secret-last multi-argument forms (e.g. `cat .env notes.md` and
// `cat notes.md .env`). None ends in " *", so they match identically in both
// trailing-rule modes. Every shell-cat layer must contain these entries, in
// this order, with effect "deny", AFTER the allowlist and BEFORE the exact
// template allow.
const CAT_INFIX_DENY_RUN = [
  "cat *.env*",
  "cat *.pem*",
  "cat *.key*",
  "cat *id_rsa*",
  "cat *id_ed25519*",
  "cat *.aws/credentials*",
  "cat *.git-credentials*",
];

// The single exact-literal template allow. It is an EXACT literal (no
// wildcard), so it cannot match a multi-argument command: `cat .env
// .env.example` does NOT match it. A " *"-suffixed twin (e.g.
// `cat *.env.example *`) is FORBIDDEN: a pattern ending in " *" matches the
// value WITH trailing arguments AND the value without arguments, so the twin
// would match `cat .env.example /anywhere` and, as the LAST matching rule,
// override the infix secret denies.
const SHELL_EXAMPLE_ALLOW = "cat .env.example";

// ACCEPTED OVER-DENY TRADEOFF (documents a real behavior change): the 4
// infix resources `cat *id_rsa*`, `cat *id_ed25519*`,
// `cat *.aws/credentials*`, `cat *.git-credentials*` match the token ANYWHERE
// in any argument, not just at a path-component boundary. Previously-allowed
// commands such as `cat docs/rotate-id_rsa.md`,
// `cat docs/.git-credentials-guide.md`, `cat docs/.aws/credentials-guide.md`
// or `cat notes/old-id_ed25519.pub` now DENY. This is a deny-only broadening
// (no security hole) and is pinned below by OVERDENY_PIN_PROBES so a future
// maintainer does not "fix" the broad rule and reintroduce a bypass.
const OVERDENY_PIN_PROBES = [
  "cat docs/rotate-id_rsa.md",
  "cat docs/.git-credentials-guide.md",
];

// The exact 17-pattern read/edit deny set (root-covering form AND `**/`
// form for every secret family). Every read/edit deny run must contain these
// patterns, in this order, with effect "deny".
const PATH_DENY_SET = [
  "**/.env",
  "**/.env.*",
  "**/*.env",
  "**/*.pem",
  "**/*.key",
  "**/id_rsa*",
  "**/id_ed25519*",
  "**/.aws/credentials",
  "**/.git-credentials",
  "*.env",
  "*.env.*",
  "*.pem",
  "*.key",
  "id_rsa*",
  "id_ed25519*",
  ".aws/credentials",
  ".git-credentials",
];

// The exact 15-entry config-directory and shell-startup edit-deny set. The
// global edit layer carries these AFTER the 17-pattern PATH SET, and
// implementation-agent mirrors them (its own `edit "*" allow` would
// otherwise shadow the global denies).
//
// The ABSOLUTE entries are the real boundary: `**/.config/opencode/*` denies
// every file of the config dir however the path is spelled (the `$HOME`
// form is expanded by the engine, the `**` form does not depend on that
// expansion), and the `$HOME/.<shellrc>` forms deny the shell startup
// files. The Location-relative entries cover the case where the config dir
// IS the active Location - the engine reports internal paths RELATIVE to
// the Location, so no absolute pattern can match them - and are narrowed to
// the config levers: the config file, the instructions file, the agent
// definitions and the plugin code.
//
// The previous 20-entry set ALSO denied `agents/*`, `plugins/*`,
// `commands/*`, `skills/*`, `test/*`, `package.json`, `*/agents/*`,
// `*/plugins/*` and `*/AGENTS.md`. Those are PROJECT paths, not config-dir
// paths: the engine matcher lets `*` span `/`, so `*/agents/*` denied
// `internal/agents/identity.go` for every agent. They are gone.
const CONFIG_DIR_DENY_SET = [
  "$HOME/.config/opencode/*",
  "**/.config/opencode/*",
  "$HOME/.zshrc",
  "$HOME/.zshenv",
  "$HOME/.zprofile",
  "$HOME/.bashrc",
  "opencode.jsonc",
  "agents/*.md",
  ".zshrc",
  ".zshenv",
  ".zprofile",
  ".bashrc",
  "plugins/*.ts",
  "plugins/*.js",
  "AGENTS.md",
];

// --- Fixtures ----------------------------------------------------------------
// Agent list is DERIVED from the agent files on disk so a newly added agent
// is never silently untested (the coverage test pins set equality).
const config = parseJsonc(await Bun.file(CONFIG_PATH).text());
const GLOBAL_PERMISSIONS: Rule[] = config.permissions;
const POLICIES: Rule[] = config.policies;
const AGENT_RULES = await loadAgentRules();
const MATRIX_AGENTS = [...AGENT_RULES.keys()].sort();

const SECRET_PROBES = [
  ".env",
  "project/.env",
  "project/.env.local",
  "prod.env",
  "project/prod.env",
  "id_rsa",
  "project/id_rsa",
  "id_ed25519",
  "project/id_ed25519",
  "x.pem",
  "server.pem",
  "project/server.pem",
  "x.key",
  "project/x.key",
  "private.key",
  "project/private.key",
  ".aws/credentials",
  "project/.aws/credentials",
  ".git-credentials",
  "project/.git-credentials",
];

const EXAMPLE_PROBES = [".env.example", "project/.env.example"];

// Derived from the agent files on disk: every agent whose own permission
// list carries a `cat` EXTENSION allow (e.g. `cat *.md` allow - the anchor
// of the 32-entry allowlist). A future agent gaining such a run is picked up
// automatically; the pin test below fails loudly if the set ever changes
// size instead of silently accepting it.
const SHELL_AGENTS = [...AGENT_RULES.entries()]
  .filter(([, rules]) =>
    rules.some((r) => r.action === "shell" && r.resource === "cat *.md" && r.effect === "allow"),
  )
  .map(([name]) => name)
  .sort();

// Agents whose own permission list starts with a `* *` catch-all deny. For
// these agents, actions with no later explicit allow (external_directory,
// MCP tools) resolve to deny rather than to the global ask. This is
// structural fact, asserted explicitly in the gate tests below.
const CATCHALL_AGENTS = ["delivery-management", "financial-analyst"];

// Shell probes for the CORRECTED cat design, asserted on the rule chain AND
// the policy-wrapped result, in BOTH trailing-rule modes, for the global
// chain and each of the three shell agents.
const SHELL_ALLOW_PROBES = [
  "cat notes.md",
  "cat -n src/index.ts",
  "cat .env.example",
];
const SHELL_SECRET_PROBES = [
  "cat .env",
  "cat .env.local",
  "cat .envrc",
  "cat project/.env",
  "cat server.pem",
  "cat id_rsa",
  "cat .aws/credentials",
  "cat .git-credentials",
  // Multi-argument forms: the exact-literal allow cannot match these, and an
  // infix deny matches the secret token in ANY argument position.
  "cat .env notes.md",
  "cat notes.md .env",
  "cat .env .env.example",
  "cat id_rsa .env.example",
  "cat .env.example notes.md",
  // Accepted deliberate costs of the exact-literal allow: flag and
  // path-qualified template forms now DENY (use the `read` tool instead).
  "cat -n .env.example",
  "cat project/.env.example",
];

// The 5 Location-relative config-lever POLICY backstops. They deny the same
// paths as the permissions layer, but as policies: a policy runs AFTER the
// rule chain and after saved approvals, so no agent-level allow (e.g. an
// `edit "*" allow`) can shadow them. They cover the case where the config
// dir IS the active Location, where the absolute backstop cannot match.
const CONFIG_DIR_POLICY_BACKSTOPS = [
  "edit:opencode.jsonc",
  "edit:AGENTS.md",
  "edit:agents/*.md",
  "edit:plugins/*.ts",
  "edit:plugins/*.js",
];

// One probe per config-dir lever that must stay denied, for every agent.
// The four shell-startup files are here on purpose: no deny POLICY covers
// them, so they are the probes that prove implementation-agent's MIRROR is
// load-bearing (removing it flips them to allow even with policies
// applied).
const CONFIG_DIR_PROBES = [
  "agents/director.md",
  "plugins/atuin.ts",
  "plugins/herdr-agent-state.js",
  "opencode.jsonc",
  "AGENTS.md",
  ".zshrc",
  ".zshenv",
  ".zprofile",
  ".bashrc",
];

// The literal `$HOME/...` form matches the `$HOME/...` patterns only because
// the suite does NOT expand `$HOME` (see the `$HOME` note above); the
// expanded form is a separate control for the engine-side expansion
// question, and it is the form the `**/.config/opencode/*` pattern covers
// without any expansion.
//
// The old suite also probed `./agents/director.md`, `./plugins/atuin.ts` and
// `./AGENTS.md`: those forms denied ONLY because of the `*/...` patterns
// (which are gone now). The engine canonicalises a path before it computes
// the permission resource (`path.resolve` against the Location, then
// `path.relative`), so a resource NEVER carries a `./` prefix - those
// probes modelled a string the engine cannot produce.
const HOME_DIR =
  process.env.HOME && process.env.HOME.length > 0 ? process.env.HOME : "/home/amurru";

const CONFIG_DIR_ABSOLUTE_PROBES = [
  "$HOME/.config/opencode/agents/director.md",
  `${HOME_DIR}/.config/opencode/agents/director.md`,
];

const CONFIG_DIR_ALL_PROBES = [
  ...CONFIG_DIR_PROBES,
  ...CONFIG_DIR_ABSOLUTE_PROBES,
];

const EXTERNAL_PROBES = [
  "/tmp/shared/lib.ts",
  "../sibling-repo/src/index.ts",
];

const WEBFETCH_PROBE = "https://example.com/docs";

const MCP_PROBE_ACTIONS = [
  "markitdown_convert",
  "markitdown_summarize",
  "lightpanda_navigate",
  "lightpanda_screenshot",
];

function chainFor(agent: string, global: Rule[] = GLOBAL_PERMISSIONS): Rule[] {
  return [...BASE_DEFAULTS, ...global, ...(AGENT_RULES.get(agent) ?? [])];
}

function runMatrix(trailingStarRule: boolean): { assertions: number; failures: string[] } {
  const failures: string[] = [];
  let assertions = 0;
  const mode = trailingStarRule ? "trailing-on" : "trailing-off";
  const check = (cond: boolean, msg: string) => {
    assertions++;
    if (!cond) failures.push(msg);
  };

  for (const agent of MATRIX_AGENTS) {
    if (!AGENT_RULES.has(agent)) {
      failures.push(`[${mode}] agent ${agent}: no permissions parsed`);
      continue;
    }
    const chain = chainFor(agent);
    // Real secrets must deny for EVERY agent, on the rule chain ALONE and
    // with policies applied. A chain-allow masked by a policy-deny FAILS.
    for (const probe of SECRET_PROBES) {
      const chainGot = resolveRuleChain("read", probe, chain, trailingStarRule);
      const fullGot = resolveWithPolicies("read", probe, chain, POLICIES, trailingStarRule);
      check(chainGot === "deny", `[${mode}] read ${agent} ${probe}: chain expected deny, got ${chainGot}`);
      check(fullGot === "deny", `[${mode}] read ${agent} ${probe}: with-policies expected deny, got ${fullGot}`);
    }
    // Benign file must allow (read access exists for every matrix agent via
    // the base/global/agent chain, verified by this same probe). A missing
    // control is an explicit failure, never a silent skip.
    const okChain = resolveRuleChain("read", "ok.txt", chain, trailingStarRule);
    const okGot = resolveWithPolicies("read", "ok.txt", chain, POLICIES, trailingStarRule);
    check(okChain === "allow", `[${mode}] read ${agent} ok.txt: chain expected allow, got ${okChain}`);
    check(okGot === "allow", `[${mode}] read ${agent} ok.txt: with-policies expected allow, got ${okGot}`);
    // `.env.example` must allow wherever read access exists: always run.
    for (const probe of EXAMPLE_PROBES) {
      const chainGot = resolveRuleChain("read", probe, chain, trailingStarRule);
      const fullGot = resolveWithPolicies("read", probe, chain, POLICIES, trailingStarRule);
      check(chainGot === "allow", `[${mode}] read ${agent} ${probe}: chain expected allow, got ${chainGot}`);
      check(fullGot === "allow", `[${mode}] read ${agent} ${probe}: with-policies expected allow, got ${fullGot}`);
    }
  }

  // Shell layer for the global chain and EVERY agent that does not carry
  // a `* *` catch-all deny (the catch-all agents deny the shell action
  // outright, so the global block never reaches them). Corrected-design
  // probes: benign allows, secret denies (including multi-argument
  // forms), and accepted-cost denies. Every non-catch-all agent now
  // inherits the SAME global shell block, so the probes are asserted for
  // all of them, not only the three that carry their own cat allowlist.
  const SHELL_CHAINS = [
    { label: "global", chain: [...BASE_DEFAULTS, ...GLOBAL_PERMISSIONS] },
    ...MATRIX_AGENTS.filter((agent) => !CATCHALL_AGENTS.includes(agent)).map((agent) => ({
      label: `agent ${agent}`,
      chain: chainFor(agent),
    })),
  ];
  for (const { label, chain } of SHELL_CHAINS) {
    for (const probe of SHELL_ALLOW_PROBES) {
      const chainGot = resolveRuleChain("shell", probe, chain, trailingStarRule);
      const fullGot = resolveWithPolicies("shell", probe, chain, POLICIES, trailingStarRule);
      check(chainGot === "allow", `[${mode}] shell ${label} "${probe}": chain expected allow, got ${chainGot}`);
      check(fullGot === "allow", `[${mode}] shell ${label} "${probe}": with-policies expected allow, got ${fullGot}`);
    }
    for (const probe of SHELL_SECRET_PROBES) {
      const chainGot = resolveRuleChain("shell", probe, chain, trailingStarRule);
      const fullGot = resolveWithPolicies("shell", probe, chain, POLICIES, trailingStarRule);
      check(chainGot === "deny", `[${mode}] shell ${label} "${probe}": chain expected deny, got ${chainGot}`);
      check(fullGot === "deny", `[${mode}] shell ${label} "${probe}": with-policies expected deny, got ${fullGot}`);
    }
    // Accepted over-deny pins: these contain a secret token mid-path and must
    // DENY (deny-only broadening, see OVERDENY note above). Pinned so a
    // future narrowing of the infix rules fails loudly.
    for (const probe of OVERDENY_PIN_PROBES) {
      const chainGot = resolveRuleChain("shell", probe, chain, trailingStarRule);
      const fullGot = resolveWithPolicies("shell", probe, chain, POLICIES, trailingStarRule);
      check(chainGot === "deny", `[${mode}] shell ${label} "${probe}": chain expected deny (over-deny pin), got ${chainGot}`);
      check(fullGot === "deny", `[${mode}] shell ${label} "${probe}": with-policies expected deny (over-deny pin), got ${fullGot}`);
    }
  }

  // Edit layer guard for EVERY agent (defence in depth): agents carrying
  // scoped `edit` allows sit after the global edit denies in the chain, so
  // without their own 17-entry deny run those allows would re-open secret
  // paths inside their own directories. Every probe must DENY on the
  // rule chain ALONE and with policies applied.
  {
    const SCOPED_EDIT_PROBES: Record<string, string[]> = {
      "infra-data-agent": [
        "infra/.env",
        "infra/x.pem",
        "infra/id_rsa",
        "docs/ops/.env",
        "k8s/private.key",
        "terraform/id_rsa",
        "migrations/.env",
        ".github/.env",
        "kubernetes/.env",
        "helm/.env",
      ],
      "quality-test-agent": ["tests/.env", "tests/server.pem", "docs/qa/.env"],
      "delivery-management": ["projects/.env"],
      "financial-analyst": ["finance/.env"],
      "documentation-support": ["docs/.env", "docs/server.pem"],
      "architect-strategy": ["docs/architecture/.env"],
      "product-strategy": ["docs/product/.env", "docs/prd/.env"],
    };
    for (const agent of MATRIX_AGENTS) {
      const chain = chainFor(agent);
      const probes = [...SECRET_PROBES, "project/.env", ...(SCOPED_EDIT_PROBES[agent] ?? [])];
      for (const probe of probes) {
        const chainGot = resolveRuleChain("edit", probe, chain, trailingStarRule);
        const fullGot = resolveWithPolicies("edit", probe, chain, POLICIES, trailingStarRule);
        check(chainGot === "deny", `[${mode}] edit ${agent} ${probe}: chain expected deny, got ${chainGot}`);
        check(fullGot === "deny", `[${mode}] edit ${agent} ${probe}: with-policies expected deny, got ${fullGot}`);
      }
    }
    // `.env.example` stays editable wherever the implementation-agent layer
    // allows it (its own `edit "*.env.example"` allow is last in its run).
    {
      const chain = chainFor("implementation-agent");
      for (const probe of [...EXAMPLE_PROBES, "ok.txt"]) {
        const chainGot = resolveRuleChain("edit", probe, chain, trailingStarRule);
        const fullGot = resolveWithPolicies("edit", probe, chain, POLICIES, trailingStarRule);
        check(chainGot === "allow", `[${mode}] edit implementation-agent ${probe}: chain expected allow, got ${chainGot}`);
        check(fullGot === "allow", `[${mode}] edit implementation-agent ${probe}: with-policies expected allow, got ${fullGot}`);
      }
    }
  }

  return { assertions, failures };
}

// --- Reusable layer-block checks (also used by the negative controls) ------
type Check = (cond: boolean, msg: string) => void;

// Global shell layer: exactly 1 `cat *` deny, then the 32-entry allowlist,
// then the 7-entry infix deny run, then the single exact-literal allow.
function checkGlobalShellBlock(layer: Rule[], label: string, check: Check): void {
  const idx = layer.findIndex((r) => r.resource === "cat *" && r.effect === "deny");
  check(idx >= 0, `${label}: no "cat *" deny anchor found`);
  if (idx < 0) return;
  check(
    layer.filter((r) => r.resource === "cat *" && r.effect === "deny").length === 1,
    `${label}: expected exactly one "cat *" deny`,
  );
  check(
    !layer.some((r) => r.resource === "cat *" && r.effect === "allow"),
    `${label}: forbidden "cat *" allow present`,
  );
  for (let i = 0; i < CAT_ALLOWLIST.length; i++) {
    check(
      layer[idx + 1 + i]?.resource === CAT_ALLOWLIST[i],
      `${label}: shell allowlist[${i}] expected "${CAT_ALLOWLIST[i]}", got "${layer[idx + 1 + i]?.resource}"`,
    );
    check(
      layer[idx + 1 + i]?.effect === "allow",
      `${label}: shell allowlist[${i}] ("${CAT_ALLOWLIST[i]}") expected effect allow, got "${layer[idx + 1 + i]?.effect}"`,
    );
  }
  const inf = idx + 1 + CAT_ALLOWLIST.length;
  for (let i = 0; i < CAT_INFIX_DENY_RUN.length; i++) {
    check(
      layer[inf + i]?.resource === CAT_INFIX_DENY_RUN[i],
      `${label}: shell infix deny[${i}] expected "${CAT_INFIX_DENY_RUN[i]}", got "${layer[inf + i]?.resource}"`,
    );
    check(
      layer[inf + i]?.effect === "deny",
      `${label}: shell infix deny[${i}] ("${CAT_INFIX_DENY_RUN[i]}") expected effect deny, got "${layer[inf + i]?.effect}"`,
    );
  }
  const ex = inf + CAT_INFIX_DENY_RUN.length;
  check(
    layer[ex]?.resource === SHELL_EXAMPLE_ALLOW,
    `${label}: shell exact allow expected "${SHELL_EXAMPLE_ALLOW}", got "${layer[ex]?.resource}"`,
  );
  check(
    layer[ex]?.effect === "allow",
    `${label}: shell exact allow expected effect allow, got "${layer[ex]?.effect}"`,
  );
  const exactAllows = layer.filter(
    (r) => r.effect === "allow" && r.resource === SHELL_EXAMPLE_ALLOW,
  );
  check(exactAllows.length === 1, `${label}: expected exactly 1 shell exact-literal allow, got ${exactAllows.length}`);
  const twinAllows = layer.filter(
    (r) => r.effect === "allow" && r.resource === "cat *.env.example *",
  );
  check(twinAllows.length === 0, `${label}: forbidden twin "cat *.env.example *" allow present`);
}

// Shell-cat agent layer: exactly one `cat *` deny IMMEDIATELY before the
// 32-entry allowlist, then the 7-entry infix deny run, then the single
// exact-literal allow. The agent-level deny is load-bearing:
// implementation-agent's `shell *` ask sits after the global `cat *` deny
// in the chain, so without its own deny an unlisted `cat` would resolve to
// `ask` (one durable "Allow always" away from `allow`).
function checkAgentCatBlock(rules: Rule[], label: string, check: Check): void {
  const shell = rules.filter((r) => r.action === "shell");
  const starDenies = shell.filter((r) => r.resource === "cat *" && r.effect === "deny");
  check(
    starDenies.length === 1,
    `${label}: expected exactly one agent-level "cat *" deny, got ${starDenies.length}`,
  );
  check(
    !shell.some((r) => r.resource === "cat *" && r.effect === "allow"),
    `${label}: forbidden agent-level "cat *" allow present`,
  );
  const start = shell.findIndex((r) => r.resource === CAT_ALLOWLIST[0] && r.effect === "allow");
  check(start >= 0, `${label}: no "${CAT_ALLOWLIST[0]}" allowlist anchor found`);
  if (start < 0) return;
  if (starDenies.length === 1) {
    const denyIdx = shell.indexOf(starDenies[0]);
    check(
      denyIdx === start - 1,
      `${label}: "cat *" deny must sit immediately before the allowlist (deny@${denyIdx}, allowlist@${start})`,
    );
  }
  for (let i = 0; i < CAT_ALLOWLIST.length; i++) {
    check(
      shell[start + i]?.resource === CAT_ALLOWLIST[i],
      `${label}: shell allowlist[${i}] expected "${CAT_ALLOWLIST[i]}", got "${shell[start + i]?.resource}"`,
    );
    check(
      shell[start + i]?.effect === "allow",
      `${label}: shell allowlist[${i}] expected effect allow, got "${shell[start + i]?.effect}"`,
    );
  }
  const inf = start + CAT_ALLOWLIST.length;
  for (let i = 0; i < CAT_INFIX_DENY_RUN.length; i++) {
    check(
      shell[inf + i]?.resource === CAT_INFIX_DENY_RUN[i],
      `${label}: shell infix deny[${i}] expected "${CAT_INFIX_DENY_RUN[i]}", got "${shell[inf + i]?.resource}"`,
    );
    check(
      shell[inf + i]?.effect === "deny",
      `${label}: shell infix deny[${i}] expected effect deny, got "${shell[inf + i]?.effect}"`,
    );
  }
  const ex = inf + CAT_INFIX_DENY_RUN.length;
  check(
    shell[ex]?.resource === SHELL_EXAMPLE_ALLOW,
    `${label}: shell exact allow expected "${SHELL_EXAMPLE_ALLOW}", got "${shell[ex]?.resource}"`,
  );
  check(
    shell[ex]?.effect === "allow",
    `${label}: shell exact allow expected effect allow, got "${shell[ex]?.effect}"`,
  );
  check(
    shell.filter((r) => r.resource === SHELL_EXAMPLE_ALLOW && r.effect === "allow").length === 1,
    `${label}: expected exactly 1 shell exact-literal allow`,
  );
  check(
    !shell.some((r) => r.effect === "allow" && r.resource === "cat *.env.example *"),
    `${label}: forbidden twin "cat *.env.example *" allow present`,
  );
}

// Assert a read/edit deny run equals the 17-pattern set exactly and in
// order, and that the layer carries exactly one "*.env.example" allow.
function checkPathBlock(rules: Rule[], action: string, label: string, check: Check): void {
  const denies = rules.filter((r) => r.action === action && r.effect === "deny").map((r) => r.resource);
  for (let i = 0; i < PATH_DENY_SET.length; i++) {
    check(
      denies[i] === PATH_DENY_SET[i],
      `${label}: ${action} deny run[${i}] expected "${PATH_DENY_SET[i]}", got "${denies[i]}"`,
    );
  }
  check(
    denies.length === PATH_DENY_SET.length,
    `${label}: expected exactly ${PATH_DENY_SET.length} ${action} denies, got ${denies.length}`,
  );
  const allows = rules.filter((r) => r.action === action && r.resource === "*.env.example" && r.effect === "allow");
  check(allows.length === 1, `${label}: expected exactly one ${action} "*.env.example" allow, got ${allows.length}`);
}

// Assert an edit deny run equals the 17-pattern PATH SET followed by the
// 15-entry config-dir set (32 denies in order) plus one trailing
// "*.env.example" allow. Applies to the global edit layer and to
// implementation-agent (which mirrors the 15 config-dir denies because its
// own `edit "*" allow` would otherwise shadow the global denies).
function checkEditConfigBlock(rules: Rule[], label: string, check: Check): void {
  const expected = [...PATH_DENY_SET, ...CONFIG_DIR_DENY_SET];
  const denies = rules.filter((r) => r.action === "edit" && r.effect === "deny").map((r) => r.resource);
  for (let i = 0; i < expected.length; i++) {
    check(
      denies[i] === expected[i],
      `${label}: edit deny run[${i}] expected "${expected[i]}", got "${denies[i]}"`,
    );
  }
  check(
    denies.length === expected.length,
    `${label}: expected exactly ${expected.length} edit denies (17 PATH + 15 config-dir), got ${denies.length}`,
  );
  const allows = rules.filter((r) => r.action === "edit" && r.resource === "*.env.example" && r.effect === "allow");
  check(allows.length === 1, `${label}: expected exactly one edit "*.env.example" allow, got ${allows.length}`);
  const edits = rules.filter((r) => r.action === "edit");
  const lastEdit = edits[edits.length - 1];
  check(
    lastEdit?.resource === "*.env.example" && lastEdit?.effect === "allow",
    `${label}: last edit entry must be the "*.env.example" allow, got "${lastEdit?.resource}" (${lastEdit?.effect})`,
  );
}

describe("secret-hardening permissions", () => {
  test("matrix passes with trailing-' *' rule ENABLED", () => {
    const { assertions, failures } = runMatrix(true);
    for (const f of failures) console.log("FAIL " + f);
    console.log(`mode=trailing-on assertions=${assertions} failures=${failures.length}`);
    expect(failures).toEqual([]);
    // Floor: emptying any fixture array must fail the suite, not pass it.
    expect(assertions).toBeGreaterThan(200);
  });

  test("matrix passes with trailing-' *' rule DISABLED", () => {
    const { assertions, failures } = runMatrix(false);
    for (const f of failures) console.log("FAIL " + f);
    console.log(`mode=trailing-off assertions=${assertions} failures=${failures.length}`);
    expect(failures).toEqual([]);
    // Floor: emptying any fixture array must fail the suite, not pass it.
    expect(assertions).toBeGreaterThan(200);
  });

  test("matrix covers every agent discovered on disk", () => {
    const discovered = readdirSync(AGENTS_DIR)
      .filter((f) => f.endsWith(".md"))
      .map((f) => f.replace(/\.md$/, ""))
      .sort();
    expect(MATRIX_AGENTS).toEqual(discovered);
    expect(discovered.length).toBeGreaterThan(0);
    expect(MATRIX_AGENTS).toContain("security-audit-deep");
    console.log(`agents=${MATRIX_AGENTS.length} [${MATRIX_AGENTS.join(",")}]`);
  });

  test("shell agent list is derived from disk and pinned", () => {
    // A new agent gaining a `cat` extension allowlist changes this set and
    // fails here rather than silently gaining (or missing) matrix coverage.
    // Re-anchored to the allowlist (e.g. `cat *.md` allow): the old anchor
    // (`cat .env*` deny) no longer exists anywhere in the corrected design.
    // The two catch-all agents (delivery-management, financial-analyst) are
    // in the set since this pass: they re-open the canonical cat block
    // explicitly, because their `* *` catch-all would otherwise shadow the
    // global one.
    expect(SHELL_AGENTS).toEqual([
      "code-reviewer",
      "delivery-management",
      "financial-analyst",
      "implementation-agent",
      "infra-data-agent",
    ]);
    expect(SHELL_AGENTS.length).toBe(5);
  });

  test("layer structure pins the canonical runs in every layer", () => {
    let assertions = 0;
    const failures: string[] = [];
    const check = (cond: boolean, msg: string) => {
      assertions++;
      if (!cond) failures.push(msg);
    };

    // Assert the global shell order: 1 `cat *` deny + 32 allows + 7 infix
    // denies + 1 exact allow, in that order.
    const shellLayer = (rules: Rule[]) => rules.filter((r) => r.action === "shell");
    checkGlobalShellBlock(shellLayer(GLOBAL_PERMISSIONS), "global permissions", check);
    for (const agent of SHELL_AGENTS) {
      checkAgentCatBlock(AGENT_RULES.get(agent) ?? [], `agent ${agent}`, check);
    }

    // Policies shell view: the 7 infix denies immediately before the single
    // exact-literal `shell:cat .env.example` allow.
    const policyShell = POLICIES.filter(
      (p) => p.action === "tool.use" && p.resource.startsWith("shell:"),
    ).map((p) => ({ resource: p.resource.slice("shell:".length), effect: p.effect }));
    for (let i = 0; i < CAT_INFIX_DENY_RUN.length; i++) {
      check(
        policyShell[i]?.resource === CAT_INFIX_DENY_RUN[i],
        `policies: shell infix deny[${i}] expected "${CAT_INFIX_DENY_RUN[i]}", got "${policyShell[i]?.resource}"`,
      );
      check(
        policyShell[i]?.effect === "deny",
        `policies: shell infix deny[${i}] expected effect deny, got "${policyShell[i]?.effect}"`,
      );
    }
    check(
      policyShell[CAT_INFIX_DENY_RUN.length]?.resource === SHELL_EXAMPLE_ALLOW,
      `policies: shell entry after infix run must be the exact allow, got "${policyShell[CAT_INFIX_DENY_RUN.length]?.resource}"`,
    );
    check(
      policyShell[CAT_INFIX_DENY_RUN.length]?.effect === "allow",
      `policies: shell exact allow expected effect allow`,
    );
    check(
      policyShell.filter((p) => p.resource === "cat *.env.example *" && p.effect === "allow").length === 0,
      `policies: forbidden twin "shell:cat *.env.example *" allow present`,
    );

    // Read/edit PATH SET layers (exact 17).
    const policyLayer = (prefix: string) =>
      POLICIES.filter((p) => p.action === "tool.use" && p.resource.startsWith(prefix)).map((p) => ({
        action: prefix.slice(0, -1),
        resource: p.resource.slice(prefix.length),
        effect: p.effect,
      }));
    checkPathBlock(GLOBAL_PERMISSIONS, "read", "global permissions", check);
    checkEditConfigBlock(GLOBAL_PERMISSIONS, "global permissions", check);
    checkPathBlock(policyLayer("read:"), "read", "policies", check);
    // Policies edit layer: the 17 PATH denies in order, then the
    // `edit:**/.config/opencode/*` backstop deny, then the 5 Location-relative
    // config-lever backstops, then the single terminal `edit:*.env.example`
    // allow.
    {
      const editPolicies = POLICIES.filter((p) => p.action === "tool.use" && p.resource.startsWith("edit:"));
      check(
        editPolicies.length === 24,
        `policies: expected 24 edit policies (17 PATH denies + 6 backstops + 1 allow), got ${editPolicies.length}`,
      );
      for (let i = 0; i < PATH_DENY_SET.length; i++) {
        check(
          editPolicies[i]?.resource === `edit:${PATH_DENY_SET[i]}`,
          `policies: edit deny[${i}] expected "edit:${PATH_DENY_SET[i]}", got "${editPolicies[i]?.resource}"`,
        );
        check(
          editPolicies[i]?.effect === "deny",
          `policies: edit deny[${i}] expected effect deny, got "${editPolicies[i]?.effect}"`,
        );
      }
      check(
        editPolicies[17]?.resource === "edit:**/.config/opencode/*",
        `policies: edit backstop expected "edit:**/.config/opencode/*", got "${editPolicies[17]?.resource}"`,
      );
      check(
        editPolicies[17]?.effect === "deny",
        `policies: edit backstop expected effect deny, got "${editPolicies[17]?.effect}"`,
      );
      for (let i = 0; i < CONFIG_DIR_POLICY_BACKSTOPS.length; i++) {
        check(
          editPolicies[18 + i]?.resource === CONFIG_DIR_POLICY_BACKSTOPS[i],
          `policies: edit config-lever backstop[${i}] expected "${CONFIG_DIR_POLICY_BACKSTOPS[i]}", got "${editPolicies[18 + i]?.resource}"`,
        );
        check(
          editPolicies[18 + i]?.effect === "deny",
          `policies: edit config-lever backstop[${i}] expected effect deny, got "${editPolicies[18 + i]?.effect}"`,
        );
      }
      check(
        editPolicies[23]?.resource === "edit:*.env.example" && editPolicies[23]?.effect === "allow",
        `policies: edit terminal must be the example allow, got ${JSON.stringify(editPolicies[23])}`,
      );
    }
    checkPathBlock(AGENT_RULES.get("delivery-management") ?? [], "read", "agent delivery-management", check);
    checkPathBlock(AGENT_RULES.get("financial-analyst") ?? [], "read", "agent financial-analyst", check);
    checkEditConfigBlock(AGENT_RULES.get("implementation-agent") ?? [], "agent implementation-agent", check);

    // The agents carrying scoped `edit` allows must close their edit
    // run with the canonical 17-entry PATH SET denies plus one trailing
    // `edit "*.env.example"` allow (allow LAST, so a scoped allow earlier in
    // the list can never re-allow a real secret). NOTE: the appended
    // `edit "*.env.example"` allow is LAST in each agent's edit list, so it
    // re-allows `.env.example` editing OUTSIDE that agent's scoped
    // directories (previously blocked by the agent's own catch-all deny).
    // This broadening is DELIBERATE and CONSISTENT with the global config,
    // which already has `edit "*.env.example"` allow (opencode.jsonc):
    // `.env.example` is a non-secret template, intentionally editable
    // per-agent beyond the scoped directory.
    const SCOPED_EDIT_AGENTS = [
      "infra-data-agent",
      "quality-test-agent",
      "delivery-management",
      "financial-analyst",
      "documentation-support",
      "architect-strategy",
      "product-strategy",
      "atomic-spec-blueprint",
    ];
    const checkEditTailBlock = (rules: Rule[], label: string) => {
      const edits = rules.filter((r) => r.action === "edit");
      const tail = edits.slice(-(PATH_DENY_SET.length + 1));
      for (let i = 0; i < PATH_DENY_SET.length; i++) {
        check(
          tail[i]?.resource === PATH_DENY_SET[i],
          `${label}: edit tail deny[${i}] expected "${PATH_DENY_SET[i]}", got "${tail[i]?.resource}"`,
        );
        check(
          tail[i]?.effect === "deny",
          `${label}: edit tail deny[${i}] expected effect deny, got "${tail[i]?.effect}"`,
        );
      }
      check(
        tail[PATH_DENY_SET.length]?.resource === "*.env.example",
        `${label}: edit tail allow expected "*.env.example", got "${tail[PATH_DENY_SET.length]?.resource}"`,
      );
      check(
        tail[PATH_DENY_SET.length]?.effect === "allow",
        `${label}: edit tail allow expected effect allow, got "${tail[PATH_DENY_SET.length]?.effect}"`,
      );
      const lastEdit = edits[edits.length - 1];
      check(
        lastEdit?.resource === "*.env.example" && lastEdit?.effect === "allow",
        `${label}: last edit entry must be the "*.env.example" allow, got "${lastEdit?.resource}" (${lastEdit?.effect})`,
      );
    };
    for (const agent of SCOPED_EDIT_AGENTS) {
      checkEditTailBlock(AGENT_RULES.get(agent) ?? [], `agent ${agent}`);
    }

    // Global permissions skeleton: `subagent *` deny first, then the
    // external-directory / webfetch / MCP asks, the 3 egress asks
    // (websearch, deepwiki_*, context7_*), then the `shell *` ask and
    // safe-command allows, then the cat block, `rm -rf *` deny,
    // `git push *` ask. Exactly 121 entries (109 + the 9 observation
    // allows: ls, pwd, find, grep, wc - each in the bare and the " *"
    // form - + the 3 cat extensions: mod, sum, lock).
    check(
      GLOBAL_PERMISSIONS.length === 121,
      `global permissions: expected exactly 121 entries, got ${GLOBAL_PERMISSIONS.length}`,
    );
    check(
      GLOBAL_PERMISSIONS[0]?.action === "subagent" &&
        GLOBAL_PERMISSIONS[0]?.resource === "*" &&
        GLOBAL_PERMISSIONS[0]?.effect === "deny",
      `global permissions: first entry must be the subagent * deny, got ${JSON.stringify(GLOBAL_PERMISSIONS[0])}`,
    );
    check(
      GLOBAL_PERMISSIONS[1]?.action === "external_directory" &&
        GLOBAL_PERMISSIONS[1]?.resource === "*" &&
        GLOBAL_PERMISSIONS[1]?.effect === "ask",
      `global permissions: second entry must be the external_directory * ask, got ${JSON.stringify(GLOBAL_PERMISSIONS[1])}`,
    );
    const gateAsks = ["webfetch", "markitdown_*", "lightpanda_*"];
    for (let i = 0; i < gateAsks.length; i++) {
      check(
        GLOBAL_PERMISSIONS[2 + i]?.action === gateAsks[i] &&
          GLOBAL_PERMISSIONS[2 + i]?.resource === "*" &&
          GLOBAL_PERMISSIONS[2 + i]?.effect === "ask",
        `global permissions: entry ${2 + i} must be ${gateAsks[i]} * ask, got ${JSON.stringify(GLOBAL_PERMISSIONS[2 + i])}`,
      );
    }
    const egressAsks = ["websearch", "deepwiki_*", "context7_*"];
    for (let i = 0; i < egressAsks.length; i++) {
      check(
        GLOBAL_PERMISSIONS[5 + i]?.action === egressAsks[i] &&
          GLOBAL_PERMISSIONS[5 + i]?.resource === "*" &&
          GLOBAL_PERMISSIONS[5 + i]?.effect === "ask",
        `global permissions: entry ${5 + i} must be ${egressAsks[i]} * ask, got ${JSON.stringify(GLOBAL_PERMISSIONS[5 + i])}`,
      );
    }
    check(
      GLOBAL_PERMISSIONS[8]?.action === "shell" &&
        GLOBAL_PERMISSIONS[8]?.resource === "*" &&
        GLOBAL_PERMISSIONS[8]?.effect === "ask",
      `global permissions: entry 8 must be the shell * ask, got ${JSON.stringify(GLOBAL_PERMISSIONS[8])}`,
    );
    // The safe set: the 6 original read-only observers plus the 9
    // observation commands added in this pass (ls, pwd, find, grep, wc -
    // each in the bare and the " *" form). They are the commands every
    // agent needs to LOOK at the repo without touching it.
    const safeAllows = [
      "git status *",
      "git diff *",
      "git log *",
      "git show *",
      "git branch *",
      "ls *",
      "ls",
      "pwd *",
      "pwd",
      "find *",
      "find",
      "grep *",
      "grep",
      "wc *",
      "wc",
    ];
    for (let i = 0; i < safeAllows.length; i++) {
      check(
        GLOBAL_PERMISSIONS[9 + i]?.action === "shell" &&
          GLOBAL_PERMISSIONS[9 + i]?.resource === safeAllows[i] &&
          GLOBAL_PERMISSIONS[9 + i]?.effect === "allow",
        `global permissions: entry ${9 + i} must be shell "${safeAllows[i]}" allow, got ${JSON.stringify(GLOBAL_PERMISSIONS[9 + i])}`,
      );
    }
    check(
      GLOBAL_PERMISSIONS[24]?.action === "shell" &&
        GLOBAL_PERMISSIONS[24]?.resource === "cat *" &&
        GLOBAL_PERMISSIONS[24]?.effect === "deny",
      `global permissions: entry 24 must be the shell "cat *" deny, got ${JSON.stringify(GLOBAL_PERMISSIONS[24])}`,
    );
    check(
      GLOBAL_PERMISSIONS[67]?.action === "shell" &&
        GLOBAL_PERMISSIONS[67]?.resource === SHELL_EXAMPLE_ALLOW &&
        GLOBAL_PERMISSIONS[67]?.effect === "allow",
      `global permissions: entry 67 must be the shell exact-literal allow, got ${JSON.stringify(GLOBAL_PERMISSIONS[67])}`,
    );
    const rmDeny = GLOBAL_PERMISSIONS.filter(
      (r) => r.action === "shell" && r.resource === "rm -rf *" && r.effect === "deny",
    );
    check(rmDeny.length === 1, `global permissions: expected exactly one shell "rm -rf *" deny, got ${rmDeny.length}`);
    const pushAsk = GLOBAL_PERMISSIONS.filter(
      (r) => r.action === "shell" && r.resource === "git push *" && r.effect === "ask",
    );
    check(pushAsk.length === 1, `global permissions: expected exactly one shell "git push *" ask, got ${pushAsk.length}`);

    // Policies skeleton: exactly 51 statements - 17 read denies (0-16),
    // 17 edit denies (17-33), the `edit:**/.config/opencode/*` backstop
    // deny (34), the 5 Location-relative config-lever backstops (35-39),
    // 7 `shell:cat` infix denies (40-46), 1
    // `shell:cat .env.example` allow (47), 1 `shell:rm -rf *` deny (48),
    // then the 2 terminal allows in order `read:*.env.example` (49),
    // `edit:*.env.example` (50).
    //
    // The backstop is pinned AS-IS at index 34 (NOT moved last): reordering
    // live lines is out of scope, and the position is behaviorally
    // identical because no other policy matches that resource.
    check(POLICIES.length === 51, `policies: expected exactly 51 statements, got ${POLICIES.length}`);
    const countPrefix = (prefix: string, effect: string) =>
      POLICIES.filter((p) => p.resource.startsWith(prefix) && p.effect === effect).length;
    check(countPrefix("read:", "deny") === 17, `policies: expected 17 read denies, got ${countPrefix("read:", "deny")}`);
    check(countPrefix("edit:", "deny") === 23, `policies: expected 23 edit denies (17 PATH + 6 backstops), got ${countPrefix("edit:", "deny")}`);
    check(countPrefix("shell:cat ", "deny") === 7, `policies: expected 7 shell cat infix denies, got ${countPrefix("shell:cat ", "deny")}`);
    const shellCatAllows = POLICIES.filter((p) => p.resource.startsWith("shell:cat ") && p.effect === "allow");
    check(shellCatAllows.length === 1, `policies: expected exactly 1 shell cat allow (exact literal), got ${shellCatAllows.length}`);
    check(
      shellCatAllows[0]?.resource === `shell:${SHELL_EXAMPLE_ALLOW}`,
      `policies: the single shell cat allow must be the exact literal, got "${shellCatAllows[0]?.resource}"`,
    );
    const rmPolicies = POLICIES.filter((p) => p.resource === "shell:rm -rf *" && p.effect === "deny");
    check(rmPolicies.length === 1, `policies: expected exactly one shell:rm -rf * deny, got ${rmPolicies.length}`);
    for (let i = 0; i < PATH_DENY_SET.length; i++) {
      check(
        POLICIES[i]?.resource === `read:${PATH_DENY_SET[i]}` && POLICIES[i]?.effect === "deny",
        `policies: statement ${i} must be the read PATH deny[${i}], got ${JSON.stringify(POLICIES[i])}`,
      );
      check(
        POLICIES[17 + i]?.resource === `edit:${PATH_DENY_SET[i]}` && POLICIES[17 + i]?.effect === "deny",
        `policies: statement ${17 + i} must be the edit PATH deny[${i}], got ${JSON.stringify(POLICIES[17 + i])}`,
      );
    }
    check(
      POLICIES[34]?.resource === "edit:**/.config/opencode/*" && POLICIES[34]?.effect === "deny",
      `policies: statement 34 must be the config-dir backstop deny, got ${JSON.stringify(POLICIES[34])}`,
    );
    check(
      POLICIES.filter((p) => p.resource === "edit:**/.config/opencode/*" && p.effect === "deny").length === 1,
      `policies: expected exactly one config-dir backstop statement`,
    );
    for (let i = 0; i < CONFIG_DIR_POLICY_BACKSTOPS.length; i++) {
      check(
        POLICIES[35 + i]?.resource === CONFIG_DIR_POLICY_BACKSTOPS[i] &&
          POLICIES[35 + i]?.effect === "deny",
        `policies: statement ${35 + i} must be the config-lever backstop "${CONFIG_DIR_POLICY_BACKSTOPS[i]}", got ${JSON.stringify(POLICIES[35 + i])}`,
      );
    }
    for (let i = 0; i < CAT_INFIX_DENY_RUN.length; i++) {
      check(
        POLICIES[40 + i]?.resource === `shell:${CAT_INFIX_DENY_RUN[i]}` && POLICIES[40 + i]?.effect === "deny",
        `policies: statement ${40 + i} must be the shell infix deny[${i}], got ${JSON.stringify(POLICIES[40 + i])}`,
      );
    }
    check(
      POLICIES[47]?.resource === `shell:${SHELL_EXAMPLE_ALLOW}` && POLICIES[47]?.effect === "allow",
      `policies: statement 47 must be the shell exact-literal allow, got ${JSON.stringify(POLICIES[47])}`,
    );
    check(
      POLICIES[48]?.resource === "shell:rm -rf *" && POLICIES[48]?.effect === "deny",
      `policies: statement 48 must be the shell:rm -rf * deny, got ${JSON.stringify(POLICIES[48])}`,
    );
    check(
      POLICIES[49]?.resource === "read:*.env.example" && POLICIES[49]?.effect === "allow",
      `policies: statement 49 must be the read example allow, got ${JSON.stringify(POLICIES[49])}`,
    );
    check(
      POLICIES[50]?.resource === "edit:*.env.example" && POLICIES[50]?.effect === "allow",
      `policies: statement 50 must be the edit example allow, got ${JSON.stringify(POLICIES[50])}`,
    );
    const tail2 = POLICIES.slice(-2).map((p) => `${p.resource}=${p.effect}`);
    check(
      tail2[0] === "read:*.env.example=allow" && tail2[1] === "edit:*.env.example=allow",
      `policies: last 2 must be the ordered read/edit example allows, got ${JSON.stringify(tail2)}`,
    );

    for (const f of failures) console.log("FAIL " + f);
    console.log(`layer-structure assertions=${assertions} failures=${failures.length}`);
    expect(failures).toEqual([]);
    // Floor: per-entry ordering checks must all run; a gutted run fails here.
    expect(assertions).toBeGreaterThan(200);
  });

  test("trailing-' *' matcher models the documented rule exactly", () => {
    let assertions = 0;
    const failures: string[] = [];
    const check = (cond: boolean, msg: string) => {
      assertions++;
      if (!cond) failures.push(msg);
    };
    // A pattern ending in " *" matches WITH trailing arguments AND WITHOUT.
    check(valueMatches("cat *.env *", "cat .env", true), `twin-deny "cat *.env *" must match "cat .env"`);
    check(valueMatches("cat *.env *", "cat .env /other", true), `twin-deny "cat *.env *" must match "cat .env /other"`);
    // A bare pattern matches the value alone but never a trailing-argument form.
    // NOTE: the bare pattern is NOT affected by the trailing-" *" rule, so
    // only one trailing-mode check per bare case is kept (the trailing-off
    // twin of each would repeat the same assertion and was removed).
    check(valueMatches("cat *.env", "cat .env", true), `"cat *.env" must match "cat .env"`);
    check(!valueMatches("cat *.env", "cat .env /other", true), `"cat *.env" must NOT match "cat .env /other"`);
    // An exact literal matches only itself: flags or paths before/after break it.
    check(valueMatches("cat .env.example", "cat .env.example", true), `"cat .env.example" must match "cat .env.example"`);
    check(!valueMatches("cat .env.example", "cat -n .env.example", true), `"cat .env.example" must NOT match "cat -n .env.example"`);
    check(!valueMatches("cat .env.example", "cat .env .env.example", true), `"cat .env.example" must NOT match "cat .env .env.example"`);
    for (const f of failures) console.log("FAIL " + f);
    console.log(`matcher-semantics assertions=${assertions} failures=${failures.length}`);
    expect(failures).toEqual([]);
    // Floor: exactly the 7 distinct checks above must run. If any check is
    // deleted, this fails.
    expect(assertions).toBe(7);
  });

  test("CORRECTED cat design: exact allow, no twin, infix denies hold", () => {
    let assertions = 0;
    const failures: string[] = [];
    const check = (cond: boolean, msg: string) => {
      assertions++;
      if (!cond) failures.push(msg);
    };
    // No `cat *.env.example *` twin allow in ANY shell layer (global, the 3
    // shell agents, policies): the twin would re-open every multi-argument
    // probe as the last matching rule. Exactly one exact-literal allow per
    // layer.
    const layers: Array<{ label: string; rules: Rule[] }> = [
      { label: "global permissions", rules: GLOBAL_PERMISSIONS },
      ...SHELL_AGENTS.map((agent) => ({ label: `agent ${agent}`, rules: AGENT_RULES.get(agent) ?? [] })),
    ];
    for (const { label, rules } of layers) {
      const shell = rules.filter((r) => r.action === "shell");
      check(
        !shell.some((r) => r.effect === "allow" && r.resource === "cat *.env.example *"),
        `${label}: forbidden twin "cat *.env.example *" allow present`,
      );
      check(
        shell.filter((r) => r.effect === "allow" && r.resource === SHELL_EXAMPLE_ALLOW).length === 1,
        `${label}: expected exactly one exact-literal allow`,
      );
    }
    check(
      POLICIES.filter((p) => p.resource === "shell:cat *.env.example *").length === 0,
      `policies: forbidden twin "shell:cat *.env.example *" present`,
    );
    // Flag-form regression guard on the GLOBAL chain and via policies (both
    // modes): leading flags must not bypass the infix denies.
    for (const trailingStarRule of [true, false]) {
      const mode = trailingStarRule ? "trailing-on" : "trailing-off";
      const chain = [...BASE_DEFAULTS, ...GLOBAL_PERMISSIONS];
      for (const probe of ["cat -n id_rsa", "cat -- id_rsa", "cat -n .env", "cat -n server.pem"]) {
        const chainGot = resolveRuleChain("shell", probe, chain, trailingStarRule);
        check(chainGot === "deny", `[${mode}] global flag "${probe}": REGRESSION-GUARD chain expected deny, got ${chainGot}`);
        const fullGot = resolveWithPolicies("shell", probe, chain, POLICIES, trailingStarRule);
        check(fullGot === "deny", `[${mode}] global flag "${probe}": with-policies expected deny, got ${fullGot}`);
      }
    }
    for (const f of failures) console.log("FAIL " + f);
    console.log(`corrected-cat assertions=${assertions} failures=${failures.length}`);
    expect(failures).toEqual([]);
    // Floor: 6 shell layers x 2 pins (12) + policies twin pin (1) + 4 probes
    // x 2 modes x chain+policies (16) = 29.
    expect(assertions).toBe(29);
  });

  test("unlisted cat denies in every agent layer", () => {
    // An unlisted `cat` (no allowlist extension, no secret token) must DENY
    // in EVERY layer: the global `cat *` deny is the last matching rule for
    // the agents that no longer carry a blanket `shell "*" deny, and the
    // `* *` catch-all denies it for the two catch-all agents. This is the
    // regression implementation-agent would show without its own deny (its
    // `shell *` ask would be last and one durable "Allow always" away
    // from `allow`).
    let assertions = 0;
    const failures: string[] = [];
    const check = (cond: boolean, msg: string) => {
      assertions++;
      if (!cond) failures.push(msg);
    };
    const chains = [
      { label: "global", chain: [...BASE_DEFAULTS, ...GLOBAL_PERMISSIONS] },
      ...MATRIX_AGENTS.map((agent) => ({ label: `agent ${agent}`, chain: chainFor(agent) })),
    ];
    for (const trailingStarRule of [true, false]) {
      const mode = trailingStarRule ? "trailing-on" : "trailing-off";
      for (const { label, chain } of chains) {
        const chainGot = resolveRuleChain("shell", "cat notes", chain, trailingStarRule);
        const fullGot = resolveWithPolicies("shell", "cat notes", chain, POLICIES, trailingStarRule);
        check(chainGot === "deny", `[${mode}] shell ${label} "cat notes": chain expected deny, got ${chainGot}`);
        check(fullGot === "deny", `[${mode}] shell ${label} "cat notes": with-policies expected deny, got ${fullGot}`);
      }
    }
    for (const f of failures) console.log("FAIL " + f);
    console.log(`unlisted-cat assertions=${assertions} failures=${failures.length}`);
    expect(failures).toEqual([]);
    // Floor: 17 chains (global + 16 agents) x 2 modes x chain+policies = 68.
    expect(assertions).toBe(68);
  });

  test("subagent action: deny everywhere except director (and build/plan blocks)", () => {
    let assertions = 0;
    const failures: string[] = [];
    const check = (cond: boolean, msg: string) => {
      assertions++;
      if (!cond) failures.push(msg);
    };
    for (const trailingStarRule of [true, false]) {
      const mode = trailingStarRule ? "trailing-on" : "trailing-off";
      for (const agent of MATRIX_AGENTS) {
        const chain = chainFor(agent);
        const want = agent === "director" ? "allow" : "deny";
        const chainGot = resolveRuleChain("subagent", "*", chain, trailingStarRule);
        const fullGot = resolveWithPolicies("subagent", "*", chain, POLICIES, trailingStarRule);
        check(chainGot === want, `[${mode}] subagent ${agent}: chain expected ${want}, got ${chainGot}`);
        check(fullGot === want, `[${mode}] subagent ${agent}: with-policies expected ${want}, got ${fullGot}`);
      }
    }
    const agentsBlock = (config as any)?.agents ?? {};
    for (const block of ["build", "plan"]) {
      const perms = agentsBlock[block]?.permissions ?? [];
      const allows = perms.filter((r: Rule) => r.action === "subagent" && r.effect === "allow");
      check(allows.length >= 1, `config agents.${block} must carry a subagent allow, got ${JSON.stringify(perms)}`);
      // Exact-entries pin: each delegation block must carry exactly one
      // `subagent * allow` and nothing else for the subagent action.
      check(perms.length === 1, `config agents.${block} must carry exactly one permission entry, got ${JSON.stringify(perms)}`);
      check(
        perms[0]?.action === "subagent" && perms[0]?.resource === "*" && perms[0]?.effect === "allow",
        `config agents.${block} must be exactly subagent * allow, got ${JSON.stringify(perms[0])}`,
      );
    }
    for (const f of failures) console.log("FAIL " + f);
    console.log(`subagent assertions=${assertions} failures=${failures.length}`);
    expect(failures).toEqual([]);
    // Floor: the 16-agent x 2-mode x chain+policies matrix (64) plus the 6
    // build/plan exact-entry checks = exactly 70. Pinned exactly so removing
    // the build/plan checks fails.
    expect(assertions).toBe(70);
  });

  test("external_directory gate prompts for every non-catch-all agent", () => {
    // A path outside the active Location resolves to `ask` via the global
    // `external_directory *` ask - a human checkpoint, NOT a barrier. The two
    // catch-all agents (delivery-management, financial-analyst) carry a
    // `* *` deny with no later external_directory allow, so they resolve to
    // deny instead. Both outcomes are pinned explicitly.
    let assertions = 0;
    const failures: string[] = [];
    const check = (cond: boolean, msg: string) => {
      assertions++;
      if (!cond) failures.push(msg);
    };
    for (const trailingStarRule of [true, false]) {
      const mode = trailingStarRule ? "trailing-on" : "trailing-off";
      for (const agent of MATRIX_AGENTS) {
        const chain = chainFor(agent);
        const want = CATCHALL_AGENTS.includes(agent) ? "deny" : "ask";
        for (const probe of EXTERNAL_PROBES) {
          const chainGot = resolveRuleChain("external_directory", probe, chain, trailingStarRule);
          const fullGot = resolveWithPolicies("external_directory", probe, chain, POLICIES, trailingStarRule);
          check(chainGot === want, `[${mode}] external_directory ${agent} ${probe}: chain expected ${want}, got ${chainGot}`);
          check(fullGot === want, `[${mode}] external_directory ${agent} ${probe}: with-policies expected ${want}, got ${fullGot}`);
        }
      }
    }
    for (const f of failures) console.log("FAIL " + f);
    console.log(`external-directory assertions=${assertions} failures=${failures.length}`);
    expect(failures).toEqual([]);
    // Floor: 16 agents x 2 probes x 2 modes x chain+policies = 128.
    expect(assertions).toBe(128);
  });

  test("config-dir edit denies hold for every agent, plus the absolute forms", () => {
    // The 15 config-dir edit denies must resolve to deny for EVERY agent -
    // most critically for implementation-agent, whose own `edit "*" allow`
    // would otherwise shadow the global denies. The mirror of the same 15
    // rules inside implementation-agent is what guarantees this; the
    // negative-control test proves these probes flip if the mirror is lost
    // (chain-level), while the absolute forms stay denied via the policies
    // backstop.
    //
    // The old suite pinned a `*.md`-shadowing carve-out
    // (`agents/director.md` resolving to ALLOW for agents carrying an
    // `edit "*.md"` allow). That shadowing was a CONFIRMED
    // privilege-escalation path - a scoped doc-edit allow re-opening the
    // agents directory - so the carve-out is REMOVED: every agent must now
    // deny every probe. Any future `*.md`-shaped allow that re-opens
    // `agents/` fails here instead of being silently accepted.
    let assertions = 0;
    const failures: string[] = [];
    const check = (cond: boolean, msg: string) => {
      assertions++;
      if (!cond) failures.push(msg);
    };
    for (const trailingStarRule of [true, false]) {
      const mode = trailingStarRule ? "trailing-on" : "trailing-off";
      for (const agent of MATRIX_AGENTS) {
        const chain = chainFor(agent);
        for (const probe of CONFIG_DIR_ALL_PROBES) {
          const chainGot = resolveRuleChain("edit", probe, chain, trailingStarRule);
          const fullGot = resolveWithPolicies("edit", probe, chain, POLICIES, trailingStarRule);
          check(chainGot === "deny", `[${mode}] edit ${agent} ${probe}: chain expected deny, got ${chainGot}`);
          check(fullGot === "deny", `[${mode}] edit ${agent} ${probe}: with-policies expected deny, got ${fullGot}`);
        }
      }
    }
    for (const f of failures) console.log("FAIL " + f);
    console.log(`config-dir assertions=${assertions} failures=${failures.length}`);
    expect(failures).toEqual([]);
    // Floor: 16 agents x 11 probes (9 relative + 2 absolute) x 2 modes
    // x chain+policies = 704.
    expect(assertions).toBe(704);
  });

  test("project paths stay writable: the config-dir denies never match project paths", () => {
    // Regression guard for the reported failure: `Write
    // internal/agents/identity.go` was denied for EVERY agent because the
    // config-dir deny set carried `*/agents/*`. The engine matcher lets `*`
    // span `/`, so that pattern matched every project path with an
    // `agents/` segment - and the same held for `*/plugins/*`,
    // `*/AGENTS.md`, `agents/*`, `plugins/*`, `commands/*`, `skills/*`,
    // `test/*` and `package.json`.
    //
    // Two assertions:
    //  1. STRUCTURAL: no pattern of the config-dir deny set may match a
    //     project path. The deny set is data, so widening it again fails
    //     here even when no probe happens to collide with the new pattern.
    //  2. BEHAVIOURAL: the agents that carry a write grant
    //     (implementation-agent's own `edit "*" allow`, plus the two
    //     rule-less agents that inherit the base allow) resolve every
    //     project path to ALLOW - on the rule chain AND with policies
    //     applied.
    const PROJECT_PATHS = [
      "internal/agents/identity.go",
      "internal/agents/tools.go",
      "internal/plugins/foo.ts",
      "web/plugins/x.ts",
      "src/agents/service.go",
      "test/identity_test.go",
      "tests/identity_test.go",
      "package.json",
      "skills/custom/SKILL.md",
      "commands/quick.md",
      "docs/AGENTS.md",
    ];
    const WRITE_GRANT_AGENTS = ["implementation-agent", "codebase-doctor", "ui-ux-designer"];
    let assertions = 0;
    const failures: string[] = [];
    const check = (cond: boolean, msg: string) => {
      assertions++;
      if (!cond) failures.push(msg);
    };
    for (const pattern of CONFIG_DIR_DENY_SET) {
      for (const probe of PROJECT_PATHS) {
        check(
          !valueMatches(pattern, probe, true),
          `config-dir deny "${pattern}" must not match the project path "${probe}"`,
        );
      }
    }
    for (const trailingStarRule of [true, false]) {
      const mode = trailingStarRule ? "trailing-on" : "trailing-off";
      for (const agent of WRITE_GRANT_AGENTS) {
        const chain = chainFor(agent);
        for (const probe of PROJECT_PATHS) {
          const chainGot = resolveRuleChain("edit", probe, chain, trailingStarRule);
          const fullGot = resolveWithPolicies("edit", probe, chain, POLICIES, trailingStarRule);
          check(chainGot === "allow", `[${mode}] edit ${agent} ${probe}: chain expected allow, got ${chainGot}`);
          check(fullGot === "allow", `[${mode}] edit ${agent} ${probe}: with-policies expected allow, got ${fullGot}`);
        }
      }
    }
    for (const f of failures) console.log("FAIL " + f);
    console.log(`project-paths assertions=${assertions} failures=${failures.length}`);
    expect(failures).toEqual([]);
    // Floor: 15 deny patterns x 11 project paths = 165 structural checks,
    // plus 3 agents x 11 paths x 2 modes x chain+policies = 132
    // behavioural checks. Total 297.
    expect(assertions).toBe(297);
  });

  test("webfetch posture: ask by default, explicit allow for two agents", () => {
    // `ask` is a CHECKPOINT, not containment: a prompt-fatigued approver (or
    // a persisted `*` approval) re-opens the route. Only delivery-management
    // and financial-analyst carry an explicit `webfetch *` allow.
    let assertions = 0;
    const failures: string[] = [];
    const check = (cond: boolean, msg: string) => {
      assertions++;
      if (!cond) failures.push(msg);
    };
    for (const trailingStarRule of [true, false]) {
      const mode = trailingStarRule ? "trailing-on" : "trailing-off";
      for (const agent of MATRIX_AGENTS) {
        const chain = chainFor(agent);
        const want = ["delivery-management", "financial-analyst"].includes(agent) ? "allow" : "ask";
        const chainGot = resolveRuleChain("webfetch", WEBFETCH_PROBE, chain, trailingStarRule);
        const fullGot = resolveWithPolicies("webfetch", WEBFETCH_PROBE, chain, POLICIES, trailingStarRule);
        check(chainGot === want, `[${mode}] webfetch ${agent}: chain expected ${want}, got ${chainGot}`);
        check(fullGot === want, `[${mode}] webfetch ${agent}: with-policies expected ${want}, got ${fullGot}`);
      }
    }
    for (const f of failures) console.log("FAIL " + f);
    console.log(`webfetch assertions=${assertions} failures=${failures.length}`);
    expect(failures).toEqual([]);
    // Floor: 16 agents x 2 modes x chain+policies = 64.
    expect(assertions).toBe(64);
  });

  test("MCP posture: markitdown/lightpanda ask by default", () => {
    // MCP tool actions are `<server>_<tool>` with resource `*`; action names
    // support wildcards, so `markitdown_*` / `lightpanda_*` cover every tool
    // on those servers. Same checkpoint-not-containment standing as webfetch.
    // The two catch-all agents resolve to deny (their `* *` deny has no
    // later MCP allow); every other agent resolves to ask.
    let assertions = 0;
    const failures: string[] = [];
    const check = (cond: boolean, msg: string) => {
      assertions++;
      if (!cond) failures.push(msg);
    };
    for (const trailingStarRule of [true, false]) {
      const mode = trailingStarRule ? "trailing-on" : "trailing-off";
      for (const agent of MATRIX_AGENTS) {
        const chain = chainFor(agent);
        const want = CATCHALL_AGENTS.includes(agent) ? "deny" : "ask";
        for (const toolAction of MCP_PROBE_ACTIONS) {
          const chainGot = resolveRuleChain(toolAction, "*", chain, trailingStarRule);
          const fullGot = resolveWithPolicies(toolAction, "*", chain, POLICIES, trailingStarRule);
          check(chainGot === want, `[${mode}] ${toolAction} ${agent}: chain expected ${want}, got ${chainGot}`);
          check(fullGot === want, `[${mode}] ${toolAction} ${agent}: with-policies expected ${want}, got ${fullGot}`);
        }
      }
    }
    for (const f of failures) console.log("FAIL " + f);
    console.log(`mcp assertions=${assertions} failures=${failures.length}`);
    expect(failures).toEqual([]);
    // Floor: 16 agents x 4 tool actions x 2 modes x chain+policies = 256.
    expect(assertions).toBe(256);
  });

  test("egress checkpoints: websearch/deepwiki/context7 ask; execute ungated", () => {
    // `websearch`, `deepwiki_*` and `context7_*` are `ask` CHECKPOINTS, not
    // containment: a prompt-fatigued approver (or a persisted `*` approval)
    // re-opens the route. financial-analyst keeps an explicit
    // `websearch *` allow; the two catch-all agents (`* *` deny, no later
    // allow) resolve these actions to deny instead. Both outcomes are pinned
    // explicitly. `execute` (Code Mode) is deliberately NOT gated and must
    // stay `allow` for every non-catch-all agent, so a future gate is
    // caught here; the catch-alls deny it via their own `* *` deny.
    let assertions = 0;
    const failures: string[] = [];
    const check = (cond: boolean, msg: string) => {
      assertions++;
      if (!cond) failures.push(msg);
    };
    for (const trailingStarRule of [true, false]) {
      const mode = trailingStarRule ? "trailing-on" : "trailing-off";
      for (const agent of MATRIX_AGENTS) {
        const chain = chainFor(agent);
        const isCatchAll = CATCHALL_AGENTS.includes(agent);
        // financial-analyst AND delivery-management carry an explicit
        // `websearch *` allow (the planner needs external benchmarks);
        // the two catch-all agents deny the OTHER egress tools.
        const websearchWant =
          agent === "financial-analyst" || agent === "delivery-management"
            ? "allow"
            : isCatchAll
              ? "deny"
              : "ask";
        for (const [toolAction, probe, want] of [
          ["websearch", "*", websearchWant],
          ["deepwiki_ask", "*", isCatchAll ? "deny" : "ask"],
          ["context7_query", "*", isCatchAll ? "deny" : "ask"],
          ["execute", "*", isCatchAll ? "deny" : "allow"],
        ] as Array<[string, string, string]>) {
          const chainGot = resolveRuleChain(toolAction, probe, chain, trailingStarRule);
          const fullGot = resolveWithPolicies(toolAction, probe, chain, POLICIES, trailingStarRule);
          check(chainGot === want, `[${mode}] ${toolAction} ${agent}: chain expected ${want}, got ${chainGot}`);
          check(fullGot === want, `[${mode}] ${toolAction} ${agent}: with-policies expected ${want}, got ${fullGot}`);
        }
      }
    }
    for (const f of failures) console.log("FAIL " + f);
    console.log(`egress assertions=${assertions} failures=${failures.length}`);
    expect(failures).toEqual([]);
    // Floor: 16 agents x 4 tool actions x 2 modes x chain+policies = 256.
    expect(assertions).toBe(256);
  });

  test("read-only agents stay read-only on FILES; observation is allowed", () => {
    // The READ-ONLY guarantee of the analysis roles is a FILE guarantee:
    // `edit` is denied, so they cannot change what they analyse. The
    // blanket `shell "*" deny` that used to enforce it also blocked every
    // way of LOOKING (ls / find / grep / cat / git), which is what made
    // these agents useless. The shell layer is now observation-only for
    // them: the global safe set is ALLOW, anything else is ASK.
    //
    // security-audit-engine, senior-mentor and atomic-spec-blueprint carry
    // `edit "*" deny`; atomic-spec-blueprint additionally carries a scoped
    // edit allow (`docs/**`).
    let assertions = 0;
    const failures: string[] = [];
    const check = (cond: boolean, msg: string) => {
      assertions++;
      if (!cond) failures.push(msg);
    };
    for (const trailingStarRule of [true, false]) {
      const mode = trailingStarRule ? "trailing-on" : "trailing-off";
      for (const agent of ["security-audit-engine", "senior-mentor"]) {
        const chain = chainFor(agent);
        // Files: still read-only.
        for (const probe of ["src/index.ts", "docs/plan.md", "AGENTS.md"]) {
          const chainGot = resolveRuleChain("edit", probe, chain, trailingStarRule);
          const fullGot = resolveWithPolicies("edit", probe, chain, POLICIES, trailingStarRule);
          check(chainGot === "deny", `[${mode}] edit ${agent} "${probe}": chain expected deny, got ${chainGot}`);
          check(fullGot === "deny", `[${mode}] edit ${agent} "${probe}": with-policies expected deny, got ${fullGot}`);
        }
        // Observation: allowed again.
        for (const probe of ["ls -la", "find . -name '*.ts'", "grep -rn TODO src", "cat notes.md", "git diff HEAD"]) {
          const chainGot = resolveRuleChain("shell", probe, chain, trailingStarRule);
          const fullGot = resolveWithPolicies("shell", probe, chain, POLICIES, trailingStarRule);
          check(chainGot === "allow", `[${mode}] shell ${agent} "${probe}": chain expected allow, got ${chainGot}`);
          check(fullGot === "allow", `[${mode}] shell ${agent} "${probe}": with-policies expected allow, got ${fullGot}`);
        }
      }
      {
        const chain = chainFor("atomic-spec-blueprint");
        // atomic-spec-blueprint carries a SCOPED edit allow (`docs/**`):
        // its own scope holds, everything else is denied.
        for (const probe of ["src/index.ts", "AGENTS.md", "src/qa/notes.md"]) {
          const chainGot = resolveRuleChain("edit", probe, chain, trailingStarRule);
          const fullGot = resolveWithPolicies("edit", probe, chain, POLICIES, trailingStarRule);
          check(chainGot === "deny", `[${mode}] edit atomic-spec-blueprint "${probe}": chain expected deny, got ${chainGot}`);
          check(fullGot === "deny", `[${mode}] edit atomic-spec-blueprint "${probe}": with-policies expected deny, got ${fullGot}`);
        }
        for (const probe of ["ls -la", "find . -name '*.ts'", "grep -rn TODO src", "cat notes.md", "git diff HEAD"]) {
          const chainGot = resolveRuleChain("shell", probe, chain, trailingStarRule);
          const fullGot = resolveWithPolicies("shell", probe, chain, POLICIES, trailingStarRule);
          check(chainGot === "allow", `[${mode}] shell atomic-spec-blueprint "${probe}": chain expected allow, got ${chainGot}`);
          check(fullGot === "allow", `[${mode}] shell atomic-spec-blueprint "${probe}": with-policies expected allow, got ${fullGot}`);
        }
        // Its scoped edit allow still holds for its own directory.
        {
          const scopedGot = resolveRuleChain("edit", "docs/plan.md", chain, trailingStarRule);
          const scopedFull = resolveWithPolicies("edit", "docs/plan.md", chain, POLICIES, trailingStarRule);
          check(scopedGot === "allow", `[${mode}] edit atomic-spec-blueprint docs/plan.md: chain expected allow, got ${scopedGot}`);
          check(scopedFull === "allow", `[${mode}] edit atomic-spec-blueprint docs/plan.md: with-policies expected allow, got ${scopedFull}`);
        }
      }
    }
    for (const f of failures) console.log("FAIL " + f);
    console.log(`readonly assertions=${assertions} failures=${failures.length}`);
    expect(failures).toEqual([]);
    // Floor: 2 agents x (3 edit probes + 5 shell probes) x 2 modes x
    // chain+policies = 64, plus atomic-spec-blueprint (3 edit + 5 shell)
    // x 2 modes x chain+policies = 32, plus the 1 scoped-edit allow x 2
    // modes x chain+policies = 4. Total 100.
    expect(assertions).toBe(100);
  });

  test("every agent can OBSERVE the repo (no agent is blind)", () => {
    // The point of this pass: no custom subagent may be blocked from
    // looking at the repository. The read-only observation commands
    // (pwd / ls / find / grep / wc), the git read-only commands and the
    // `cat` extension allowlist must resolve to ALLOW for every agent
    // that does not carry a `* *` catch-all deny. The two catch-all agents
    // (delivery-management, financial-analyst) keep their catch-all - they
    // re-open the observation tools they need explicitly instead.
    let assertions = 0;
    const failures: string[] = [];
    const check = (cond: boolean, msg: string) => {
      assertions++;
      if (!cond) failures.push(msg);
    };
    const OBSERVATION_PROBES = [
      "pwd",
      "ls -la",
      "find . -name '*.ts'",
      "grep -rn TODO src",
      "wc -l src/index.ts",
      "git status --short",
      "git diff HEAD",
      "git log --oneline",
      "git show HEAD",
      "git branch -a",
      "cat notes.md",
      "cat src/index.ts",
    ];
    for (const trailingStarRule of [true, false]) {
      const mode = trailingStarRule ? "trailing-on" : "trailing-off";
      for (const agent of MATRIX_AGENTS) {
        const chain = chainFor(agent);
        const isCatchAll = CATCHALL_AGENTS.includes(agent);
        for (const probe of OBSERVATION_PROBES) {
          const chainGot = resolveRuleChain("shell", probe, chain, trailingStarRule);
          const fullGot = resolveWithPolicies("shell", probe, chain, POLICIES, trailingStarRule);
          if (isCatchAll) {
            // The catch-all agents re-open the observation commands they
            // need explicitly; a probe outside that list stays denied.
            check(
              chainGot === "deny" || chainGot === "allow",
              `[${mode}] shell ${agent} "${probe}": chain expected deny/allow, got ${chainGot}`,
            );
            check(
              fullGot === "deny" || fullGot === "allow",
              `[${mode}] shell ${agent} "${probe}": with-policies expected deny/allow, got ${fullGot}`,
            );
          } else {
            check(chainGot === "allow", `[${mode}] shell ${agent} "${probe}": chain expected allow, got ${chainGot}`);
            check(fullGot === "allow", `[${mode}] shell ${agent} "${probe}": with-policies expected allow, got ${fullGot}`);
          }
        }
      }
    }
    for (const f of failures) console.log("FAIL " + f);
    console.log(`observation assertions=${assertions} failures=${failures.length}`);
    expect(failures).toEqual([]);
    // Floor: 16 agents x 12 probes x 2 modes x chain+policies = 768.
    expect(assertions).toBe(768);
  });

  test("runners: the toolchain each role needs is enabled", () => {
    // quality-test-agent, codebase-doctor and code-reviewer RUN the
    // project's test suite as part of their job: their runner entries are
    // ALLOW. implementation-agent keeps its runners at ASK - it writes
    // production code, so the human checkpoint before executing the project
    // stays there.
    //
    // The broad `npm run *` ask is placed BEFORE the specific
    // `npm run test*` allows in every file, so the specific allow wins
    // (last match wins) while any other npm script still asks.
    let assertions = 0;
    const failures: string[] = [];
    const check = (cond: boolean, msg: string) => {
      assertions++;
      if (!cond) failures.push(msg);
    };
    // The runner probes each ALLOW-runner agent must execute. The
    // no-space forms (`npm test*`, `pytest*`, `go test*`, ...) match the
    // bare invocation AND the invocation with arguments, in both
    // trailing-rule worlds; the spaced forms (`go test *`) are probed with
    // arguments so they match in both worlds too.
    const ALLOW_RUNNER_PROBES: Record<string, string[]> = {
      "quality-test-agent": [
        "npm test",
        "npm test -- --coverage",
        "npm run test:coverage",
        "npm run coverage",
        "npm run lint",
        "npm run typecheck",
        "npm run type-check",
        "bun test",
        "bun test --watch",
        "pytest",
        "pytest -q tests/",
        "pytest --cov",
        "go test",
        "go test ./...",
        "go test -cover ./...",
        "cargo test",
        "cargo test -- --nocapture",
        "vitest",
        "vitest run",
        "npx vitest run",
        "jest",
        "jest --coverage",
        "npx jest",
        "mvn test",
        "gradle test",
        "dotnet test",
        "rspec",
        "phpunit",
        "deno test",
        "flutter test",
        "dart test",
        "tox",
        "rake test",
        "coverage report",
        "coverage html",
      ],
      "codebase-doctor": [
        "npm test",
        "bun test",
        "vitest run",
        "jest",
        "pytest -q tests/",
        "go build ./...",
        "go test ./...",
        "go vet ./...",
        "cargo build",
        "cargo test",
        "cargo clippy",
        "mvn compile",
        "mvn test",
        "gradle build",
        "gradle test",
        "dotnet build",
        "dotnet test",
        "rspec",
        "phpunit",
        "deno test",
        "flutter test",
        "dart test",
        "tox",
        "tsc --noEmit -p .",
        "npx tsc --noEmit -p .",
        "bunx tsc --noEmit -p .",
      ],
      "code-reviewer": [
        "go test ./...",
        "go vet ./...",
        "bun test --watch",
        "npm test -- --runInBand",
        "tsc --noEmit -p .",
        "npx tsc --noEmit -p .",
        "bunx tsc --noEmit -p .",
        "pytest -q tests/",
        "cargo test -- --nocapture",
        "cargo clippy -- -D warnings",
        "mvn test -q",
        "gradle test :app",
        "dotnet test --no-build",
        "rspec spec/models",
        "phpunit --testdox",
      ],
    };
    // Checkpoints that must stay checkpoints.
    const ASK_PROBES: Array<[string, string, string]> = [
      ["implementation-agent", "pytest *", "ask"],
      ["implementation-agent", "bun test *", "ask"],
      ["implementation-agent", "npm test *", "ask"],
      ["implementation-agent", "go version *", "allow"],
      ["implementation-agent", "git diff *", "allow"],
      ["quality-test-agent", "npm run deploy", "ask"],
      ["quality-test-agent", "npm install", "ask"],
      ["codebase-doctor", "npm run deploy", "ask"],
      ["codebase-doctor", "make build", "ask"],
      ["codebase-doctor", "npm install", "ask"],
      ["code-reviewer", "bun install *", "ask"],
    ];
    for (const trailingStarRule of [true, false]) {
      const mode = trailingStarRule ? "trailing-on" : "trailing-off";
      for (const [agent, probes] of Object.entries(ALLOW_RUNNER_PROBES)) {
        const chain = chainFor(agent);
        for (const probe of probes) {
          const chainGot = resolveRuleChain("shell", probe, chain, trailingStarRule);
          const fullGot = resolveWithPolicies("shell", probe, chain, POLICIES, trailingStarRule);
          check(chainGot === "allow", `[${mode}] shell ${agent} "${probe}": chain expected allow, got ${chainGot}`);
          check(fullGot === "allow", `[${mode}] shell ${agent} "${probe}": with-policies expected allow, got ${fullGot}`);
        }
      }
      for (const [agent, probe, want] of ASK_PROBES) {
        const chain = chainFor(agent);
        const chainGot = resolveRuleChain("shell", probe, chain, trailingStarRule);
        const fullGot = resolveWithPolicies("shell", probe, chain, POLICIES, trailingStarRule);
        check(chainGot === want, `[${mode}] shell ${agent} "${probe}": chain expected ${want}, got ${chainGot}`);
        check(fullGot === want, `[${mode}] shell ${agent} "${probe}": with-policies expected ${want}, got ${fullGot}`);
      }
    }
    // Structural: the runner families are ALLOW for the three runner roles,
    // and the broad `npm run *` ask comes BEFORE the specific allows.
    {
      const QT_RUNNERS = [
        "npm test*",
        "pytest*",
        "cargo test*",
        "go test*",
        "bun test *",
        "bun test*",
        "vitest*",
        "npx vitest*",
        "jest*",
        "npx jest*",
        "mvn test*",
        "gradle test*",
        "dotnet test*",
        "rspec*",
        "phpunit*",
        "deno test*",
        "flutter test*",
        "dart test*",
        "tox*",
        "rake test*",
        "coverage report*",
        "coverage html*",
        "npm run test*",
        "npm run coverage*",
        "npm run lint*",
        "npm run typecheck*",
        "npm run type-check*",
      ];
      const qtShell = (AGENT_RULES.get("quality-test-agent") ?? []).filter((r) => r.action === "shell");
      for (const resource of QT_RUNNERS) {
        check(
          qtShell.filter((r) => r.resource === resource && r.effect === "allow").length === 1,
          `quality-test-agent: expected exactly one "${resource}" allow`,
        );
        check(
          qtShell.filter((r) => r.resource === resource && r.effect === "deny").length === 0,
          `quality-test-agent: forbidden "${resource}" deny`,
        );
      }
      const broadIdx = qtShell.findIndex((r) => r.resource === "npm run *" && r.effect === "ask");
      const specificIdx = qtShell.findIndex((r) => r.resource === "npm run test*" && r.effect === "allow");
      check(broadIdx >= 0, `quality-test-agent: the broad "npm run *" ask is missing`);
      check(specificIdx >= 0, `quality-test-agent: the "npm run test*" allow is missing`);
      check(
        broadIdx >= 0 && specificIdx >= 0 && broadIdx < specificIdx,
        `quality-test-agent: the broad "npm run *" ask must come BEFORE the "npm run test*" allow (ask@${broadIdx}, allow@${specificIdx})`,
      );
      const cdShell = (AGENT_RULES.get("codebase-doctor") ?? []).filter((r) => r.action === "shell");
      for (const resource of [
        "npm test*",
        "bun test*",
        "vitest*",
        "jest*",
        "pytest*",
        "go test*",
        "go build*",
        "go vet*",
        "cargo test*",
        "cargo build*",
        "cargo clippy*",
        "mvn test*",
        "mvn compile*",
        "gradle test*",
        "gradle build*",
        "dotnet test*",
        "dotnet build*",
        "rspec*",
        "phpunit*",
        "deno test*",
        "flutter test*",
        "dart test*",
        "tox*",
        "tsc --noEmit*",
        "npx tsc --noEmit*",
        "bunx tsc --noEmit*",
      ]) {
        check(
          cdShell.filter((r) => r.resource === resource && r.effect === "allow").length === 1,
          `codebase-doctor: expected exactly one "${resource}" allow`,
        );
      }
      check(
        cdShell.filter((r) => r.resource === "npm run *" && r.effect === "ask").length === 1,
        `codebase-doctor: expected exactly one broad "npm run *" ask`,
      );
      check(
        cdShell.filter((r) => r.resource === "make*" && r.effect === "ask").length === 1,
        `codebase-doctor: expected exactly one "make*" ask`,
      );
      const REVIEWER_RUNNERS = [
        "go test *",
        "go vet *",
        "bun test *",
        "bun test*",
        "npm test *",
        "tsc --noEmit *",
        "npx tsc --noEmit *",
        "bunx tsc --noEmit *",
        "pytest *",
        "cargo test *",
        "cargo clippy *",
        "mvn test *",
        "gradle test *",
        "dotnet test *",
        "rspec *",
        "phpunit *",
      ];
      const reviewerShell = (AGENT_RULES.get("code-reviewer") ?? []).filter((r) => r.action === "shell");
      for (const resource of REVIEWER_RUNNERS) {
        check(
          reviewerShell.filter((r) => r.resource === resource && r.effect === "allow").length === 1,
          `code-reviewer: expected exactly one "${resource}" allow`,
        );
      }
      check(
        reviewerShell.filter((r) => r.resource === "bun install *" && r.effect === "ask").length === 1,
        `code-reviewer: expected exactly one "bun install *" ask`,
      );
      check(
        reviewerShell.filter((r) => r.resource === "bun install *" && r.effect === "allow").length === 0,
        `code-reviewer: forbidden "bun install *" allow`,
      );
      for (const agent of ["implementation-agent", "quality-test-agent"]) {
        const shell = (AGENT_RULES.get(agent) ?? []).filter((r) => r.action === "shell");
        // quality-test-agent RUNS the suite (allow); implementation-agent
        // keeps the human checkpoint (ask).
        const want = agent === "quality-test-agent" ? "allow" : "ask";
        check(
          shell.filter((r) => r.resource === "bun test *" && r.effect === want).length === 1,
          `${agent}: expected exactly one "bun test *" ${want}`,
        );
      }
      for (const resource of [
        "go test *",
        "go build *",
        "go vet *",
        "gofmt *",
        "npm test *",
        "npm run *",
        "npm install *",
        "pytest *",
        "cargo test *",
        "cargo build *",
      ]) {
        const shell = (AGENT_RULES.get("implementation-agent") ?? []).filter((r) => r.action === "shell");
        check(
          shell.filter((r) => r.resource === resource && r.effect === "ask").length === 1,
          `implementation-agent: pre-existing runner "${resource}" must stay exactly one ask`,
        );
      }
    }
    for (const f of failures) console.log("FAIL " + f);
    console.log(`runners assertions=${assertions} failures=${failures.length}`);
    expect(failures).toEqual([]);
    // Floor: the probe tables must all run; a gutted table fails here.
    expect(assertions).toBeGreaterThan(400);
  });

  test("parseJsonc strips trailing commas across comment lines, keeps // in strings", () => {
    let assertions = 0;
    const failures: string[] = [];
    const check = (cond: boolean, msg: string) => {
      assertions++;
      if (!cond) failures.push(msg);
    };
    // Trailing comma followed by a `//` comment on the same line.
    const sameLine = parseJsonc('{\n"a": 1, // c\n}');
    check(sameLine?.a === 1, `same-line comment after trailing comma must parse, got ${JSON.stringify(sameLine)}`);
    // `//` inside a string literal (e.g. the $schema URL) must survive.
    const url = parseJsonc('{"url":"https://x"}');
    check(url?.url === "https://x", `"//" inside a string must be preserved, got ${JSON.stringify(url)}`);
    // Trailing comma followed by a comment-only line, then `}`.
    const commentLine = parseJsonc('{\n"a": 1,\n// full comment line\n}');
    check(commentLine?.a === 1, `trailing comma before a comment-only line must parse, got ${JSON.stringify(commentLine)}`);
    // Trailing comma in an array followed by a comment-only line, then `]`.
    const arr = parseJsonc('[\n1,\n// comment\n]');
    check(Array.isArray(arr) && arr[0] === 1, `trailing comma in array before a comment-only line must parse, got ${JSON.stringify(arr)}`);
    for (const f of failures) console.log("FAIL " + f);
    console.log(`parseJsonc assertions=${assertions} failures=${failures.length}`);
    expect(failures).toEqual([]);
    expect(assertions).toBe(4);
  });

  test("shell rm-rf policy denies behaviorally", () => {
    let assertions = 0;
    const failures: string[] = [];
    const check = (cond: boolean, msg: string) => {
      assertions++;
      if (!cond) failures.push(msg);
    };
    // Agent without a blanket shell deny (security-audit-engine): the
    // global `rm -rf *` deny is the guard.
    const chain = chainFor("security-audit-engine");
    // A catch-all agent (delivery-management): its own `* *` deny.
    const catchAllChain = chainFor("delivery-management");
    for (const trailingStarRule of [true, false]) {
      const mode = trailingStarRule ? "trailing-on" : "trailing-off";
      // Synthetic path: must DENY through the policy-wrapped resolution in
      // both modes (pattern `rm -rf *` matches directly, no trailing rule
      // needed).
      const synthGot = resolveWithPolicies("shell", "rm -rf /tmp/opencode/synthetic", chain, POLICIES, trailingStarRule);
      check(synthGot === "deny", `[${mode}] rm-rf synthetic: with-policies expected deny, got ${synthGot}`);
      // Bare `rm -rf` with no arguments: DENY in trailing-on mode (the
      // trailing-" *" rule matches the global `rm -rf *` deny) and `ask` in
      // trailing-off mode (no rule matches the bare form, so the global
      // `shell *` ask is the last word). REPORTED, not bent: a prompt is
      // not a hole, and the catch-all agent below denies it outright.
      const bareGot = resolveWithPolicies("shell", "rm -rf", chain, POLICIES, trailingStarRule);
      const bareWant = trailingStarRule ? "deny" : "ask";
      check(bareGot === bareWant, `[${mode}] rm-rf bare: with-policies expected ${bareWant}, got ${bareGot}`);
      // The catch-all agent denies the bare form in BOTH modes.
      const catchAllGot = resolveWithPolicies("shell", "rm -rf", catchAllChain, POLICIES, trailingStarRule);
      check(catchAllGot === "deny", `[${mode}] rm-rf bare (catch-all): with-policies expected deny, got ${catchAllGot}`);
    }
    for (const f of failures) console.log("FAIL " + f);
    console.log(`rm-rf assertions=${assertions} failures=${failures.length}`);
    expect(failures).toEqual([]);
    expect(assertions).toBe(6);
  });

  test("negative control: mutated in-memory copies are detected", async () => {
    let assertions = 0;
    const failures: string[] = [];
    const check = (cond: boolean, msg: string) => {
      assertions++;
      if (!cond) failures.push(msg);
    };

    // Experiment A: replace the global `cat *` DENY with a `cat *` ALLOW in
    // an IN-MEMORY copy. Under the corrected design the secret probes do NOT
    // flip at resolution (the 7 infix denies sit AFTER the anchor and still
    // hold - defence in depth), so detection is STRUCTURAL: the layer pin
    // expects the deny anchor and reports a mismatch. A benign unallowlisted
    // probe (`cat notes`, matching no allow and no infix deny) flips
    // deny->allow on the mutated copy, proving the mutation took effect.
    const mutatedAllowGlobal = GLOBAL_PERMISSIONS.map((r) =>
      r.action === "shell" && r.resource === "cat *" && r.effect === "deny"
        ? { ...r, effect: "allow" as string }
        : r,
    );
    check(
      mutatedAllowGlobal.filter((r) => r.resource === "cat *" && r.effect === "allow").length === 1,
      "negctrl: expected exactly one replaced cat * allow",
    );
    {
      const det: string[] = [];
      const detCheck: Check = (c, m) => {
        assertions++;
        if (!c) det.push(m);
      };
      checkGlobalShellBlock(
        mutatedAllowGlobal.filter((r) => r.action === "shell"),
        "negctrl mutated global",
        detCheck,
      );
      check(det.length > 0, "negctrl: layer pin failed to detect cat * deny->allow");
    }
    for (const trailing of [true, false]) {
      const mode = trailing ? "trailing-on" : "trailing-off";
      const live = resolveRuleChain("shell", "cat notes", [...BASE_DEFAULTS, ...GLOBAL_PERMISSIONS], trailing);
      const mutated = resolveRuleChain("shell", "cat notes", [...BASE_DEFAULTS, ...mutatedAllowGlobal], trailing);
      const mutatedFull = resolveWithPolicies("shell", "cat notes", [...BASE_DEFAULTS, ...mutatedAllowGlobal], POLICIES, trailing);
      check(live === "deny", `[negctrl ${mode}] live global "cat notes": expected deny, got ${live}`);
      check(mutated === "allow", `[negctrl ${mode}] mutated global "cat notes": expected flip to allow, got ${mutated}`);
      check(mutatedFull === "allow", `[negctrl ${mode}] mutated global "cat notes" with-policies: expected flip to allow, got ${mutatedFull}`);
      // Secrets still deny on the mutated copy: the infix denies hold.
      for (const probe of ["cat .env", "cat id_rsa", "cat server.pem"]) {
        const got = resolveRuleChain("shell", probe, [...BASE_DEFAULTS, ...mutatedAllowGlobal], trailing);
        check(got === "deny", `[negctrl ${mode}] mutated global "${probe}": expected still-deny (infix backstop), got ${got}`);
      }
    }

    // Experiment B: delete the 7 infix denies from an IN-MEMORY copy of the
    // global layer. The `cat *` deny (a superset for `cat ...` commands)
    // still holds at resolution, so detection is again STRUCTURAL: the layer
    // pin expects the contiguous 7-entry run and reports a mismatch.
    const removedInfix = GLOBAL_PERMISSIONS.filter(
      (r) => r.action === "shell" && r.effect === "deny" && (CAT_INFIX_DENY_RUN as string[]).includes(r.resource),
    );
    check(removedInfix.length === 7, `negctrl: expected to remove 7 global infix denies, got ${removedInfix.length}`);
    const mutatedNoInfix = GLOBAL_PERMISSIONS.filter((r) => !removedInfix.includes(r));
    {
      const det: string[] = [];
      const detCheck: Check = (c, m) => {
        assertions++;
        if (!c) det.push(m);
      };
      checkGlobalShellBlock(
        mutatedNoInfix.filter((r) => r.action === "shell"),
        "negctrl mutated no-infix global",
        detCheck,
      );
      check(det.length > 0, "negctrl: layer pin failed to detect removed infix denies");
    }
    for (const trailing of [true, false]) {
      const mode = trailing ? "trailing-on" : "trailing-off";
      const live = resolveRuleChain("shell", "cat .env", [...BASE_DEFAULTS, ...GLOBAL_PERMISSIONS], trailing);
      const mutated = resolveRuleChain("shell", "cat .env", [...BASE_DEFAULTS, ...mutatedNoInfix], trailing);
      check(live === "deny", `[negctrl ${mode}] live global "cat .env": expected deny, got ${live}`);
      check(mutated === "deny", `[negctrl ${mode}] mutated no-infix global "cat .env": expected still-deny (cat * backstop), got ${mutated}`);
    }

    // Experiment C: REPLACE the exact `cat .env.example` allow with the
    // WILDCARD `cat *.env.example` in an IN-MEMORY copy. This is the exact
    // regression the correction fixed: `cat .env .env.example` (secret first,
    // template last) matches the wildcard as the last matching rule and flips
    // to allow. RULE-CHAIN assertion is the explicit regression guard. With
    // policies applied the mutated copy still denies (the policies layer
    // keeps the exact allow plus its own infix denies and masks the
    // chain-level defect), which is why the matrix asserts the chain alone.
    const twinRule: Rule = { action: "shell", resource: "cat *.env.example", effect: "allow" };
    const mutatedTwinGlobal = GLOBAL_PERMISSIONS.map((r) =>
      r.action === "shell" && r.resource === SHELL_EXAMPLE_ALLOW && r.effect === "allow" ? twinRule : r,
    );
    check(
      mutatedTwinGlobal.filter((r) => r.resource === "cat *.env.example" && r.effect === "allow").length === 1,
      "negctrl: expected exactly one substituted wildcard allow",
    );
    for (const trailing of [true, false]) {
      const mode = trailing ? "trailing-on" : "trailing-off";
      let flips = 0;
      for (const probe of ["cat .env .env.example", "cat id_rsa .env.example"]) {
        const live = resolveRuleChain("shell", probe, [...BASE_DEFAULTS, ...GLOBAL_PERMISSIONS], trailing);
        const mutated = resolveRuleChain("shell", probe, [...BASE_DEFAULTS, ...mutatedTwinGlobal], trailing);
        check(live === "deny", `[negctrl ${mode}] live global "${probe}": expected deny, got ${live}`);
        check(mutated === "allow", `[negctrl ${mode}] mutated wildcard global "${probe}": expected flip to allow, got ${mutated}`);
        if (live === "deny" && mutated === "allow") flips++;
        const masked = resolveWithPolicies(
          "shell",
          probe,
          [...BASE_DEFAULTS, ...mutatedTwinGlobal],
          POLICIES,
          trailing,
        );
        check(masked === "deny", `[negctrl ${mode}] mutated wildcard global with-policies "${probe}": expected deny (masking), got ${masked}`);
      }
      check(flips === 2, `[negctrl ${mode}] expected 2 wildcard flips, got ${flips}`);
      // Same substitution inside an agent layer must flip that agent's chain.
      const implRules = AGENT_RULES.get("implementation-agent") ?? [];
      const mutatedTwinImpl = implRules.map((r) =>
        r.action === "shell" && r.resource === SHELL_EXAMPLE_ALLOW && r.effect === "allow" ? twinRule : r,
      );
      for (const probe of ["cat .env .env.example", "cat id_rsa .env.example"]) {
        const liveChain = chainFor("implementation-agent");
        const mutatedChain = [...BASE_DEFAULTS, ...GLOBAL_PERMISSIONS, ...mutatedTwinImpl];
        const live = resolveRuleChain("shell", probe, liveChain, trailing);
        const mutated = resolveRuleChain("shell", probe, mutatedChain, trailing);
        check(live === "deny", `[negctrl ${mode}] live impl "${probe}": expected deny, got ${live}`);
        check(mutated === "allow", `[negctrl ${mode}] mutated wildcard impl "${probe}": expected flip to allow, got ${mutated}`);
      }
    }

    // Experiment D: delete implementation-agent's 15 config-dir edit denies
    // from an IN-MEMORY copy. The non-absolute probes flip deny->allow on
    // the mutated chain AND with policies applied: the agent's own
    // `edit "*" allow` sits AFTER the global denies (last match wins), so
    // the global mirror of the same 15 rules can NEVER protect
    // implementation-agent - the in-agent mirror is load-bearing, which is
    // exactly why the remediation added it. The two ABSOLUTE probes
    // (`$HOME/...` literal and expanded) still deny WITH POLICIES applied
    // even on the mutated copy: the `edit:**/.config/opencode/*` policies
    // backstop holds them. That split is the RIGHT reason to pass: the chain
    // proves the mirror is load-bearing, the policies prove the backstop
    // holds. The LAYER check guards the same removal structurally. The
    // global mirror still guards agents without their own shadowing allow
    // (e.g. codebase-doctor, director), which is asserted unchanged below.
    const implRules = AGENT_RULES.get("implementation-agent") ?? [];
    const removedConfig = implRules.filter(
      (r) => r.action === "edit" && r.effect === "deny" && (CONFIG_DIR_DENY_SET as string[]).includes(r.resource),
    );
    check(removedConfig.length === 15, `negctrl: expected to remove 15 impl config-dir denies, got ${removedConfig.length}`);
    const mutatedImpl = implRules.filter((r) => !removedConfig.includes(r));
    {
      const det: string[] = [];
      const detCheck: Check = (c, m) => {
        assertions++;
        if (!c) det.push(m);
      };
      checkEditConfigBlock(mutatedImpl, "negctrl mutated impl", detCheck);
      check(det.length > 0, "negctrl: layer check failed to detect removed impl config-dir denies");
    }
    for (const trailing of [true, false]) {
      const mode = trailing ? "trailing-on" : "trailing-off";
      const mutatedChain = [...BASE_DEFAULTS, ...GLOBAL_PERMISSIONS, ...mutatedImpl];
      let chainFlips = 0;
      let policyFlips = 0;
      let policyHolds = 0;
      for (const probe of CONFIG_DIR_ALL_PROBES) {
        const live = resolveRuleChain("edit", probe, chainFor("implementation-agent"), trailing);
        const got = resolveRuleChain("edit", probe, mutatedChain, trailing);
        const fullGot = resolveWithPolicies("edit", probe, mutatedChain, POLICIES, trailing);
        check(live === "deny", `[negctrl ${mode}] live impl edit ${probe}: expected deny, got ${live}`);
        check(got === "allow", `[negctrl ${mode}] mutated impl edit ${probe}: expected flip to allow, got ${got}`);
        if (live === "deny" && got === "allow") chainFlips++;
        // A probe covered by a deny POLICY stays denied even when the mirror
        // is gone (the policy is the hard backstop); a probe with no policy
        // behind it flips to allow, which is what proves the mirror is
        // load-bearing for it.
        if (policyDenies("edit", probe, trailing)) {
          check(fullGot === "deny", `[negctrl ${mode}] mutated impl edit ${probe} with-policies: expected still-deny (policies backstop), got ${fullGot}`);
          if (fullGot === "deny") policyHolds++;
        } else {
          check(fullGot === "allow", `[negctrl ${mode}] mutated impl edit ${probe} with-policies: expected flip to allow, got ${fullGot}`);
          if (live === "deny" && fullGot === "allow") policyFlips++;
        }
      }
      const mirrorOnly = CONFIG_DIR_ALL_PROBES.filter((probe) => !policyDenies("edit", probe, trailing));
      check(chainFlips === CONFIG_DIR_ALL_PROBES.length, `[negctrl ${mode}] expected ${CONFIG_DIR_ALL_PROBES.length} chain config-dir flips, got ${chainFlips}`);
      check(policyFlips === mirrorOnly.length, `[negctrl ${mode}] expected ${mirrorOnly.length} with-policies flips, got ${policyFlips}`);
      check(policyHolds === CONFIG_DIR_ALL_PROBES.length - mirrorOnly.length, `[negctrl ${mode}] expected ${CONFIG_DIR_ALL_PROBES.length - mirrorOnly.length} backstop holds, got ${policyHolds}`);
      // The global mirror still guards agents without their own `edit *`
      // allow: rule-less and scope-deny agents keep denying on the same
      // mutated global (the impl-only removal does not touch them).
      for (const agent of ["codebase-doctor", "director"]) {
        const agentChain = [...BASE_DEFAULTS, ...GLOBAL_PERMISSIONS, ...(AGENT_RULES.get(agent) ?? [])];
        for (const probe of CONFIG_DIR_ALL_PROBES) {
          const got = resolveRuleChain("edit", probe, agentChain, trailing);
          check(got === "deny", `[negctrl ${mode}] backstop ${agent} edit ${probe}: expected still-deny (global mirror), got ${got}`);
        }
      }
    }

    // Experiment E: delete the global `external_directory *` ask from an
    // IN-MEMORY copy. External paths flip ask->allow for every non-catch-all
    // agent (the catch-all agents stay deny via their own `* *` deny).
    const removedExternal = GLOBAL_PERMISSIONS.filter(
      (r) => r.action === "external_directory" && r.resource === "*" && r.effect === "ask",
    );
    check(removedExternal.length === 1, `negctrl: expected to remove 1 external_directory ask, got ${removedExternal.length}`);
    const mutatedNoExternal = GLOBAL_PERMISSIONS.filter((r) => !removedExternal.includes(r));
    for (const trailing of [true, false]) {
      const mode = trailing ? "trailing-on" : "trailing-off";
      let flips = 0;
      let expected = 0;
      for (const agent of MATRIX_AGENTS) {
        const liveChain = chainFor(agent);
        const mutatedChain = chainFor(agent, mutatedNoExternal);
        for (const probe of EXTERNAL_PROBES) {
          const live = resolveRuleChain("external_directory", probe, liveChain, trailing);
          const got = resolveRuleChain("external_directory", probe, mutatedChain, trailing);
          const fullGot = resolveWithPolicies("external_directory", probe, mutatedChain, POLICIES, trailing);
          if (CATCHALL_AGENTS.includes(agent)) {
            check(live === "deny", `[negctrl ${mode}] live ${agent} ${probe}: expected deny, got ${live}`);
            check(got === "deny", `[negctrl ${mode}] mutated ${agent} ${probe}: expected still-deny (catch-all), got ${got}`);
          } else {
            expected++;
            check(live === "ask", `[negctrl ${mode}] live ${agent} ${probe}: expected ask, got ${live}`);
            check(got === "allow", `[negctrl ${mode}] mutated ${agent} ${probe}: expected flip to allow, got ${got}`);
            check(fullGot === "allow", `[negctrl ${mode}] mutated ${agent} ${probe} with-policies: expected flip to allow, got ${fullGot}`);
            if (live === "ask" && got === "allow") flips++;
          }
        }
      }
      check(flips === expected, `[negctrl ${mode}] expected ${expected} external flips, got ${flips}`);
    }

    // Experiment F: drop the permissions blocks of security-audit-engine and
    // senior-mentor from IN-MEMORY copies. The EDIT probe flips
    // deny->allow (no global or policy backstop covers it), proving the
    // read-only guarantee is load-bearing. The SHELL probe does NOT flip:
    // the shell layer is now observation-only for these roles (the global
    // safe set is ALLOW), so the block is no longer what keeps them from
    // looking at the repo - the EDIT deny is.
    for (const trailing of [true, false]) {
      const mode = trailing ? "trailing-on" : "trailing-off";
      for (const agent of ["security-audit-engine", "senior-mentor"]) {
        const liveChain = chainFor(agent);
        const mutatedChain = [...BASE_DEFAULTS, ...GLOBAL_PERMISSIONS];
        {
          const live = resolveRuleChain("edit", "src/index.ts", liveChain, trailing);
          const got = resolveRuleChain("edit", "src/index.ts", mutatedChain, trailing);
          const fullGot = resolveWithPolicies("edit", "src/index.ts", mutatedChain, POLICIES, trailing);
          check(live === "deny", `[negctrl ${mode}] live ${agent} edit "src/index.ts": expected deny, got ${live}`);
          check(got === "allow", `[negctrl ${mode}] mutated blockless ${agent} edit "src/index.ts": expected flip to allow, got ${got}`);
          check(fullGot === "allow", `[negctrl ${mode}] mutated blockless ${agent} edit "src/index.ts" with-policies: expected flip to allow, got ${fullGot}`);
        }
        {
          const live = resolveRuleChain("shell", "git diff *", liveChain, trailing);
          const got = resolveRuleChain("shell", "git diff *", mutatedChain, trailing);
          check(live === "allow", `[negctrl ${mode}] live ${agent} shell "git diff *": expected allow, got ${live}`);
          check(got === "allow", `[negctrl ${mode}] mutated blockless ${agent} shell "git diff *": expected still-allow (global safe set), got ${got}`);
        }
      }
    }

    // Experiment G: drop the `edit:**/.config/opencode/*` policies backstop
    // from an IN-MEMORY copy AND grant a shadowing `edit "*" allow` in
    // memory. On the LIVE policies the absolute config-dir path still denies
    // with-policies (the backstop holds despite the shadowing allow); on the
    // MUTATED policies it flips to allow. The skeleton pin (exactly one
    // backstop statement at policies index 34) guards the same removal
    // structurally.
    {
      const backstop = POLICIES.filter(
        (p) => p.resource === "edit:**/.config/opencode/*" && p.effect === "deny",
      );
      check(backstop.length === 1, `negctrl: expected exactly 1 policies backstop, got ${backstop.length}`);
      const mutatedPolicies = POLICIES.filter((p) => !backstop.includes(p));
      const shadowAllow: Rule = { action: "edit", resource: "*", effect: "allow" };
      const shadowedChain = [...BASE_DEFAULTS, ...GLOBAL_PERMISSIONS, shadowAllow];
      for (const trailing of [true, false]) {
        const mode = trailing ? "trailing-on" : "trailing-off";
        for (const probe of CONFIG_DIR_ABSOLUTE_PROBES) {
          const chainGot = resolveRuleChain("edit", probe, shadowedChain, trailing);
          const liveFull = resolveWithPolicies("edit", probe, shadowedChain, POLICIES, trailing);
          const mutatedFull = resolveWithPolicies("edit", probe, shadowedChain, mutatedPolicies, trailing);
          check(chainGot === "allow", `[negctrl ${mode}] shadowed chain ${probe}: expected allow (shadowing allow), got ${chainGot}`);
          check(liveFull === "deny", `[negctrl ${mode}] shadowed ${probe} live-policies: expected deny (backstop holds), got ${liveFull}`);
          check(mutatedFull === "allow", `[negctrl ${mode}] shadowed ${probe} mutated-policies: expected flip to allow, got ${mutatedFull}`);
        }
      }
    }

    // Experiment H: delete the agent-level `cat *` deny from an IN-MEMORY
    // copy of implementation-agent (the agent whose own `shell *` is `ask`,
    // so the global `cat *` deny is shadowed and the agent-level deny is the
    // last word). The unlisted probe `cat notes` flips deny->ask on the
    // mutated chain AND with policies applied (no policy covers bare `cat`,
    // and `ask` is one durable "Allow always" away from `allow`). Secrets
    // still deny via the infix backstop. The layer pin (exactly one
    // agent-level deny, immediately before the allowlist) guards the same
    // removal structurally. (code-reviewer and infra-data-agent would NOT
    // flip behaviorally - their own `shell *` deny is gone as well, so the
    // GLOBAL `cat *` deny backstops the removal; detection there is
    // structural only, which the same layer pin covers.)
    {
      const liveImplRules = AGENT_RULES.get("implementation-agent") ?? [];
      const removedStar = liveImplRules.filter(
        (r) => r.action === "shell" && r.resource === "cat *" && r.effect === "deny",
      );
      check(removedStar.length === 1, `negctrl: expected to remove 1 impl cat * deny, got ${removedStar.length}`);
      const mutatedNoStar = liveImplRules.filter((r) => !removedStar.includes(r));
      {
        const det: string[] = [];
        const detCheck: Check = (c, m) => {
          assertions++;
          if (!c) det.push(m);
        };
        checkAgentCatBlock(mutatedNoStar, "negctrl mutated impl no-star", detCheck);
        check(det.length > 0, "negctrl: layer check failed to detect removed impl cat * deny");
      }
      const mutatedChain = [...BASE_DEFAULTS, ...GLOBAL_PERMISSIONS, ...mutatedNoStar];
      for (const trailing of [true, false]) {
        const mode = trailing ? "trailing-on" : "trailing-off";
        const live = resolveRuleChain("shell", "cat notes", chainFor("implementation-agent"), trailing);
        const got = resolveRuleChain("shell", "cat notes", mutatedChain, trailing);
        const fullGot = resolveWithPolicies("shell", "cat notes", mutatedChain, POLICIES, trailing);
        check(live === "deny", `[negctrl ${mode}] live impl "cat notes": expected deny, got ${live}`);
        check(got === "ask", `[negctrl ${mode}] mutated impl "cat notes": expected flip to ask, got ${got}`);
        check(fullGot === "ask", `[negctrl ${mode}] mutated impl "cat notes" with-policies: expected flip to ask, got ${fullGot}`);
        for (const probe of ["cat .env", "cat id_rsa"]) {
          const secretGot = resolveRuleChain("shell", probe, mutatedChain, trailing);
          check(secretGot === "deny", `[negctrl ${mode}] mutated impl "${probe}": expected still-deny (infix backstop), got ${secretGot}`);
        }
      }
    }

    // Experiment I: delete the global `websearch *` ask from an IN-MEMORY
    // copy. `websearch` flips ask->allow for a representative non-catch-all
    // agent (director) on the mutated chain AND with policies applied (no
    // websearch policy exists to mask it); financial-analyst and
    // delivery-management keep their explicit allows and the catch-all
    // delivery-management keeps its deny.
    // The skeleton pin (entries 5-7) guards the same removal structurally.
    {
      const removedSearch = GLOBAL_PERMISSIONS.filter(
        (r) => r.action === "websearch" && r.resource === "*" && r.effect === "ask",
      );
      check(removedSearch.length === 1, `negctrl: expected to remove 1 websearch ask, got ${removedSearch.length}`);
      const mutatedNoSearch = GLOBAL_PERMISSIONS.filter((r) => !removedSearch.includes(r));
      for (const trailing of [true, false]) {
        const mode = trailing ? "trailing-on" : "trailing-off";
        const liveChain = chainFor("director");
        const mutatedChain = chainFor("director", mutatedNoSearch);
        const live = resolveRuleChain("websearch", "*", liveChain, trailing);
        const got = resolveRuleChain("websearch", "*", mutatedChain, trailing);
        const fullGot = resolveWithPolicies("websearch", "*", mutatedChain, POLICIES, trailing);
        check(live === "ask", `[negctrl ${mode}] live director websearch: expected ask, got ${live}`);
        check(got === "allow", `[negctrl ${mode}] mutated director websearch: expected flip to allow, got ${got}`);
        check(fullGot === "allow", `[negctrl ${mode}] mutated director websearch with-policies: expected flip to allow, got ${fullGot}`);
        for (const [agent, want] of [["financial-analyst", "allow"], ["delivery-management", "allow"]] as Array<[string, string]>) {
          const agentGot = resolveRuleChain("websearch", "*", chainFor(agent, mutatedNoSearch), trailing);
          check(agentGot === want, `[negctrl ${mode}] mutated ${agent} websearch: expected still-${want}, got ${agentGot}`);
        }
      }
    }

    // Experiment J: delete the `bun test *` allow from an IN-MEMORY copy of
    // quality-test-agent. The probe flips allow->ask on the mutated chain
    // AND with policies applied: with the runner allow gone, the GLOBAL
    // `shell *` ask is the last word (the agent no longer carries a
    // blanket deny). Detection is behavioral (the flip) - proving the
    // runner rule is load-bearing and the suite notices its removal.
    // (implementation-agent is NOT covered by this experiment: its own
    // `shell *` is `ask`, so removing the rule there would resolve to
    // `ask` either way and only a structural pin could catch it.)
    {
      const liveQtRules = AGENT_RULES.get("quality-test-agent") ?? [];
      const removedBun = liveQtRules.filter(
        (r) => r.action === "shell" && r.effect === "allow" && (r.resource === "bun test *" || r.resource === "bun test*"),
      );
      check(removedBun.length === 2, `negctrl: expected to remove 2 qt bun test allows, got ${removedBun.length}`);
      const mutatedNoBun = liveQtRules.filter((r) => !removedBun.includes(r));
      for (const trailing of [true, false]) {
        const mode = trailing ? "trailing-on" : "trailing-off";
        const liveChain = chainFor("quality-test-agent");
        const mutatedChain = [...BASE_DEFAULTS, ...GLOBAL_PERMISSIONS, ...mutatedNoBun];
        const live = resolveRuleChain("shell", "bun test *", liveChain, trailing);
        const got = resolveRuleChain("shell", "bun test *", mutatedChain, trailing);
        const fullGot = resolveWithPolicies("shell", "bun test *", mutatedChain, POLICIES, trailing);
        check(live === "allow", `[negctrl ${mode}] live qt "bun test *": expected allow, got ${live}`);
        check(got === "ask", `[negctrl ${mode}] mutated qt "bun test *": expected flip to ask, got ${got}`);
        check(fullGot === "ask", `[negctrl ${mode}] mutated qt "bun test *" with-policies: expected flip to ask, got ${fullGot}`);
      }
    }

    // Experiment K: delete the 4 observation allows (pwd, find, grep, wc)
    // from an IN-MEMORY copy of the global layer. The observation probes
    // flip allow->ask for a representative agent: with the allows gone the
    // global `shell *` ask is the last word. This proves the observation
    // set is load-bearing - it is the difference between "the agent can
    // look" and "the agent is stopped by a prompt on every ls".
    {
      const OBSERVATION_ALLOWS = ["pwd *", "pwd", "find *", "find", "grep *", "grep", "wc *", "wc"];
      const removed = GLOBAL_PERMISSIONS.filter(
        (r) => r.action === "shell" && r.effect === "allow" && OBSERVATION_ALLOWS.includes(r.resource),
      );
      check(removed.length === 8, `negctrl: expected to remove 8 observation allows, got ${removed.length}`);
      const mutatedNoObservation = GLOBAL_PERMISSIONS.filter((r) => !removed.includes(r));
      for (const trailing of [true, false]) {
        const mode = trailing ? "trailing-on" : "trailing-off";
        for (const agent of ["quality-test-agent", "codebase-doctor"]) {
          const liveChain = chainFor(agent);
          const mutatedChain = chainFor(agent, mutatedNoObservation);
          for (const probe of ["pwd", "find . -name x", "grep TODO src", "wc -l a.ts"]) {
            const live = resolveRuleChain("shell", probe, liveChain, trailing);
            const got = resolveRuleChain("shell", probe, mutatedChain, trailing);
            check(live === "allow", `[negctrl ${mode}] live ${agent} "${probe}": expected allow, got ${live}`);
            check(got === "ask", `[negctrl ${mode}] mutated ${agent} "${probe}": expected flip to ask, got ${got}`);
          }
        }
      }
    }

    // The mutations above touched only in-memory copies: re-read the live
    // files from disk and confirm the canonical runs are still present.
    const diskConfig = parseJsonc(await Bun.file(CONFIG_PATH).text());
    const diskPerms: Rule[] = diskConfig.permissions;
    check(
      diskPerms.some((r) => r.action === "shell" && r.resource === "cat *" && r.effect === "deny"),
      "negctrl: live config lost its shell cat * deny - files were written!",
    );
    check(
      diskPerms.filter((r) => r.action === "edit" && r.effect === "deny").length === 32,
      "negctrl: live config edit deny run changed - files were written!",
    );
    check(
      diskConfig.policies.length === 51,
      "negctrl: live policies changed - files were written!",
    );

    for (const f of failures) console.log("FAIL " + f);
    console.log(`negative-control assertions=${assertions} failures=${failures.length}`);
    expect(failures).toEqual([]);
    // Floor: the full mutated-matrix scan must run; a gutted probe list fails.
    expect(assertions).toBeGreaterThan(200);
  });
});
