import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const AGENTS_DIR = join(ROOT, "agents");
const COMMANDS_DIR = join(ROOT, "commands");

type Effect = "allow" | "ask" | "deny";
type Rule = { action: string; resource: string; effect: Effect };
type Agent = {
	id: string;
	description: string;
	mode: string;
	model: string;
	permissions: Rule[];
	prompt: string;
};

const BASE_RULES: Rule[] = [
	{ action: "*", resource: "*", effect: "allow" },
	{ action: "read", resource: "*.env", effect: "ask" },
	{ action: "read", resource: "*.env.*", effect: "ask" },
	{ action: "read", resource: "*.env.example", effect: "allow" },
];

const EXPECTED_AGENTS: Record<string, { mode: string; model: string }> = {
	director: { mode: "primary", model: "opencode-go/deepseek-v4.1-flash#high" },
	planner: { mode: "subagent", model: "opencode-go/deepseek-v4.1-flash#high" },
	architect: { mode: "subagent", model: "opencode-go/glm-5.3#high" },
	implementer: { mode: "subagent", model: "opencode-go/deepseek-v4.1-flash#high" },
	reviewer: { mode: "subagent", model: "opencode-go/glm-5.3-flash#high" },
	"security-auditor": { mode: "subagent", model: "opencode-go/glm-5.3#high" },
	"support-writer": { mode: "subagent", model: "opencode-go/muse-ember-1.1#medium" },
	researcher: { mode: "subagent", model: "opencode-go/deepseek-v4.1-flash#high" },
	"test-runner": { mode: "subagent", model: "opencode-go/hy4-flash#high" },
};

const MODEL_VARIANTS: Record<string, string[]> = {
	"deepseek-v4.1-flash": ["low", "high", "max"],
	"glm-5.3": ["low", "high", "max"],
	"glm-5.3-flash": ["low", "high", "max"],
	"muse-ember-1.1": ["minimal", "low", "medium", "high", "xhigh", "max"],
	"hy4-flash": ["none", "high"],
};

const BUILTIN_AGENTS = new Set(["build", "plan", "general", "explore", "summary", "compaction", "title"]);
const DIRECTOR_SUBAGENTS = [
	"explore",
	"researcher",
	"planner",
	"architect",
	"implementer",
	"reviewer",
	"security-auditor",
	"support-writer",
	"test-runner",
];

function parseFrontmatter(text: string): { data: Record<string, any>; body: string } {
	const match = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
	if (!match) throw new Error("missing YAML frontmatter");
	const data = Bun.YAML.parse(match[1]) as Record<string, any>;
	return { data, body: match[2] };
}

function loadAgents(): Map<string, Agent> {
	const agents = new Map<string, Agent>();
	for (const file of readdirSync(AGENTS_DIR).filter((f) => f.endsWith(".md")).sort()) {
		const id = file.slice(0, -3);
		const { data, body } = parseFrontmatter(readFileSync(join(AGENTS_DIR, file), "utf8"));
		agents.set(id, {
			id,
			description: String(data.description ?? ""),
			mode: String(data.mode ?? ""),
			model: String(data.model ?? ""),
			permissions: Array.isArray(data.permissions) ? (data.permissions as Rule[]) : [],
			prompt: body,
		});
	}
	return agents;
}

function wildcardMatch(pattern: string, value: string): boolean {
	const expression = pattern
		.split("")
		.map((char) => {
			if (char === "*") return ".*";
			if (char === "?") return ".";
			return char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
		})
		.join("");
	return new RegExp(`^${expression}$`).test(value);
}

function resourceMatches(pattern: string, resource: string): boolean {
	if (wildcardMatch(pattern, resource)) return true;
	if (pattern.endsWith(" *") && wildcardMatch(pattern.slice(0, -2), resource)) return true;
	return false;
}

function effectFor(agent: Agent, action: string, resource: string): Effect {
	let effect: Effect = "ask";
	for (const rule of [...BASE_RULES, ...agent.permissions]) {
		if (wildcardMatch(rule.action, action) && resourceMatches(rule.resource, resource)) {
			effect = rule.effect;
		}
	}
	return effect;
}

function assertModelSelector(selector: string) {
	const match = selector.match(/^opencode-go\/([a-z0-9.-]+)#([a-z]+)$/);
	expect(match).not.toBeNull();
	if (!match) return;
	const [, model, variant] = match;
	expect(MODEL_VARIANTS[model]).toContain(variant);
}

function assertCommandModel(selector: string) {
	const match = selector.match(/^([a-z0-9-]+)\/([a-z0-9.-]+)(?:#([a-z]+))?$/);
	expect(match).not.toBeNull();
	if (!match) return;
	const [, provider, model, variant] = match;
	if (provider === "opencode-go" && MODEL_VARIANTS[model]) {
		if (variant) expect(MODEL_VARIANTS[model]).toContain(variant);
	} else if (variant) {
		expect(["minimal", "low", "medium", "high", "xhigh", "max", "none"]).toContain(variant);
	}
}

const agents = loadAgents();

describe("reduced agent roster", () => {
	test("contains exactly the intended agents, modes, and models", () => {
		expect([...agents.keys()].sort()).toEqual(Object.keys(EXPECTED_AGENTS).sort());
		for (const [id, expected] of Object.entries(EXPECTED_AGENTS)) {
			const agent = agents.get(id)!;
			expect(agent.mode).toBe(expected.mode);
			expect(agent.model).toBe(expected.model);
			expect(agent.description.length).toBeGreaterThan(20);
			expect(agent.prompt.trim().length).toBeGreaterThan(200);
			assertModelSelector(agent.model);
			for (const rule of agent.permissions) {
				expect(typeof rule.action).toBe("string");
				expect(typeof rule.resource).toBe("string");
				expect(["allow", "ask", "deny"]).toContain(rule.effect);
			}
		}
	});

	test("commands target configured or built-in agents", () => {
		const commands = new Map<string, Record<string, any>>();
		for (const file of readdirSync(COMMANDS_DIR).filter((f) => f.endsWith(".md"))) {
			const { data } = parseFrontmatter(readFileSync(join(COMMANDS_DIR, file), "utf8"));
			commands.set(file.slice(0, -3), data);
		}
		for (const [, data] of commands) {
			if (data.model) assertCommandModel(String(data.model));
			if (data.agent) {
				expect(agents.has(String(data.agent)) || BUILTIN_AGENTS.has(String(data.agent))).toBe(true);
			}
			if (data.subagent !== undefined) expect(typeof data.subagent).toBe("boolean");
		}
		expect(commands.get("quick")?.agent).toBe("director");
		expect(commands.get("medium")?.agent).toBe("director");
		expect(commands.get("full")?.agent).toBe("director");
		expect(commands.get("review")?.agent).toBe("reviewer");
		expect(commands.get("security-scan")?.agent).toBe("security-auditor");
		expect(commands.get("security-scan")?.subagent).toBe(true);
		expect(commands.get("usage")?.agent).toBe("general");
		expect(commands.get("mentor")?.agent).toBe("general");
		expect(commands.get("finance")?.agent).toBe("general");
	});
});

describe("enforced agent boundaries", () => {
	test("director writes only the plan board, cannot shell, and can only launch workflow subagents", () => {
		const director = agents.get("director")!;
		expect(effectFor(director, "edit", ".agent/PLAN.md")).toBe("allow");
		expect(effectFor(director, "edit", "src/app.ts")).toBe("deny");
		expect(effectFor(director, "edit", ".agent/plans/feature.md")).toBe("deny");
		expect(effectFor(director, "shell", "git status")).toBe("deny");
		for (const id of DIRECTOR_SUBAGENTS) {
			expect(effectFor(director, "subagent", id)).toBe("allow");
		}
		for (const id of ["general", "build", "plan", "summary", "title"]) {
			expect(effectFor(director, "subagent", id)).toBe("deny");
		}
	});

	test("planner can write only planning artifacts and cannot shell or nest agents", () => {
		const planner = agents.get("planner")!;
		expect(effectFor(planner, "edit", "docs/product/prd.md")).toBe("allow");
		expect(effectFor(planner, "edit", "docs/prd/feature.md")).toBe("allow");
		expect(effectFor(planner, "edit", ".agent/plans/feature.md")).toBe("allow");
		expect(effectFor(planner, "edit", "src/app.ts")).toBe("deny");
		expect(effectFor(planner, "edit", ".agent/PLAN.md")).toBe("deny");
		expect(effectFor(planner, "shell", "git status")).toBe("deny");
		expect(effectFor(planner, "subagent", "implementer")).toBe("deny");
	});

	test("architect can write only architecture docs and cannot shell or nest agents", () => {
		const architect = agents.get("architect")!;
		expect(effectFor(architect, "edit", "docs/architecture/adr.md")).toBe("allow");
		expect(effectFor(architect, "edit", "src/app.ts")).toBe("deny");
		expect(effectFor(architect, "shell", "git status")).toBe("deny");
		expect(effectFor(architect, "subagent", "implementer")).toBe("deny");
	});

	test("implementer can edit code and run tests, but not touch plan artifacts or push/sudo", () => {
		const implementer = agents.get("implementer")!;
		expect(effectFor(implementer, "edit", "src/app.ts")).toBe("allow");
		expect(effectFor(implementer, "edit", "tests/app.test.ts")).toBe("allow");
		expect(effectFor(implementer, "edit", ".agent/PLAN.md")).toBe("deny");
		expect(effectFor(implementer, "edit", ".agent/plans/feature.md")).toBe("deny");
		expect(effectFor(implementer, "shell", "bun test")).toBe("allow");
		expect(effectFor(implementer, "shell", "npm run build")).toBe("allow");
		expect(effectFor(implementer, "shell", "git push origin main")).toBe("deny");
		expect(effectFor(implementer, "shell", "sudo rm -f file")).toBe("deny");
		expect(effectFor(implementer, "subagent", "reviewer")).toBe("deny");
	});

	test("reviewer cannot edit production code but can add tests and run checks", () => {
		const reviewer = agents.get("reviewer")!;
		expect(effectFor(reviewer, "edit", "src/app.ts")).toBe("deny");
		expect(effectFor(reviewer, "edit", ".agent/PLAN.md")).toBe("deny");
		expect(effectFor(reviewer, "edit", "tests/app.test.ts")).toBe("allow");
		expect(effectFor(reviewer, "edit", "src/app.test.ts")).toBe("allow");
		expect(effectFor(reviewer, "edit", "test/app.spec.ts")).toBe("allow");
		expect(effectFor(reviewer, "edit", "test-plans/plan.md")).toBe("allow");
		expect(effectFor(reviewer, "edit", "docs/qa/report.md")).toBe("allow");
		expect(effectFor(reviewer, "shell", "bun test")).toBe("allow");
		expect(effectFor(reviewer, "shell", "git diff --stat")).toBe("allow");
		expect(effectFor(reviewer, "shell", "git log --oneline -5")).toBe("allow");
		expect(effectFor(reviewer, "shell", "git push origin main")).toBe("deny");
		expect(effectFor(reviewer, "shell", "git commit -m test")).toBe("deny");
		expect(effectFor(reviewer, "shell", "git reset --hard HEAD")).toBe("deny");
		expect(effectFor(reviewer, "shell", "git checkout main")).toBe("deny");
		expect(effectFor(reviewer, "shell", "git switch main")).toBe("deny");
		expect(effectFor(reviewer, "shell", "git merge task")).toBe("deny");
		expect(effectFor(reviewer, "shell", "git rebase main")).toBe("deny");
		expect(effectFor(reviewer, "shell", "git stash")).toBe("deny");
		expect(effectFor(reviewer, "shell", "git restore src/app.ts")).toBe("deny");
		expect(effectFor(reviewer, "shell", "git clean -fd")).toBe("deny");
		expect(effectFor(reviewer, "subagent", "implementer")).toBe("deny");
	});

	test("security auditor can run only the scanner and read-only git commands", () => {
		const auditor = agents.get("security-auditor")!;
		expect(effectFor(auditor, "edit", "src/app.ts")).toBe("deny");
		expect(effectFor(auditor, "edit", ".agent/PLAN.md")).toBe("deny");
		expect(effectFor(auditor, "edit", "docs/security/scan.md")).toBe("allow");
		expect(
			effectFor(auditor, "shell", "/home/amurru/.config/opencode/scripts/security-scan.sh --target . --lane full"),
		).toBe("allow");
		expect(effectFor(auditor, "shell", "git diff --stat")).toBe("allow");
		expect(effectFor(auditor, "shell", "git status --short")).toBe("allow");
		expect(effectFor(auditor, "shell", "git log --oneline -5")).toBe("allow");
		expect(effectFor(auditor, "shell", "node exploit.js")).toBe("deny");
		expect(effectFor(auditor, "shell", "bun test")).toBe("deny");
		expect(effectFor(auditor, "shell", "git commit -m test")).toBe("deny");
		expect(effectFor(auditor, "shell", "rm -rf .")).toBe("deny");
		expect(effectFor(auditor, "subagent", "implementer")).toBe("deny");
		expect(effectFor(auditor, "subagent", "test-runner")).toBe("allow");
	});

	test("test runner can run verification commands but cannot edit, mutate git, or nest agents", () => {
		const runner = agents.get("test-runner")!;
		expect(effectFor(runner, "edit", "src/app.ts")).toBe("deny");
		expect(effectFor(runner, "edit", "tests/app.test.ts")).toBe("deny");
		expect(effectFor(runner, "shell", "bun test")).toBe("allow");
		expect(effectFor(runner, "shell", "go test -count=1 ./...")).toBe("allow");
		expect(effectFor(runner, "shell", "pytest tests/")).toBe("allow");
		expect(effectFor(runner, "shell", "make test-e2e")).toBe("allow");
		expect(effectFor(runner, "shell", "git diff --stat")).toBe("allow");
		expect(effectFor(runner, "shell", "git status --short")).toBe("allow");
		expect(effectFor(runner, "shell", "git log --oneline -5")).toBe("allow");
		expect(effectFor(runner, "shell", "git show HEAD")).toBe("allow");
		expect(effectFor(runner, "shell", "node exploit.js")).toBe("deny");
		expect(effectFor(runner, "shell", "git commit -m test")).toBe("deny");
		expect(effectFor(runner, "shell", "git push origin main")).toBe("deny");
		expect(effectFor(runner, "shell", "rm -rf .")).toBe("deny");
		expect(effectFor(runner, "subagent", "implementer")).toBe("deny");
	});

	test("support writer can edit only docs and delivery artifacts, with read-only git shell", () => {
		const writer = agents.get("support-writer")!;
		expect(effectFor(writer, "edit", "docs/specs/spec.md")).toBe("allow");
		expect(effectFor(writer, "edit", "support/ticket.md")).toBe("allow");
		expect(effectFor(writer, "edit", "projects/plan.md")).toBe("allow");
		expect(effectFor(writer, "edit", "README.md")).toBe("allow");
		expect(effectFor(writer, "edit", "CHANGELOG.md")).toBe("allow");
		expect(effectFor(writer, "edit", ".agent/PLAN.md")).toBe("deny");
		expect(effectFor(writer, "edit", "src/app.ts")).toBe("deny");
		expect(effectFor(writer, "shell", "git log --oneline -10")).toBe("allow");
		expect(effectFor(writer, "shell", "git show HEAD")).toBe("allow");
		expect(effectFor(writer, "shell", "bun test")).toBe("deny");
		expect(effectFor(writer, "subagent", "implementer")).toBe("deny");
	});

	test("beads boundaries: director coordinates, implementer executes, reviewer stays read-only", () => {
		const director = agents.get("director")!;
		expect(effectFor(director, "shell", "bd ready")).toBe("allow");
		expect(effectFor(director, "shell", "bd ready --json")).toBe("allow");
		expect(effectFor(director, "shell", "bd show bd-a1b2")).toBe("allow");
		expect(effectFor(director, "shell", "bd update bd-a1b2 --claim")).toBe("allow");
		expect(effectFor(director, "shell", "bd close bd-a1b2")).toBe("allow");
		expect(effectFor(director, "shell", 'bd create "Fix auth"')).toBe("allow");
		expect(effectFor(director, "shell", "bd dep add bd-a1b2 bd-c3d4")).toBe("allow");
		expect(effectFor(director, "shell", "bd note bd-a1b2 blocked")).toBe("allow");
		expect(effectFor(director, "shell", "bd dolt push")).toBe("deny");
		expect(effectFor(director, "shell", "bd delete bd-a1b2")).toBe("deny");
		expect(effectFor(director, "shell", "bd purge")).toBe("deny");
		expect(effectFor(director, "shell", "bd prune")).toBe("deny");
		expect(effectFor(director, "shell", "bd merge-slot acquire")).toBe("deny");
		expect(effectFor(director, "shell", "bd gate wait")).toBe("deny");

		const implementer = agents.get("implementer")!;
		expect(effectFor(implementer, "shell", "bd show bd-a1b2")).toBe("allow");
		expect(effectFor(implementer, "shell", "bd update bd-a1b2 --claim")).toBe("allow");
		expect(effectFor(implementer, "shell", "bd close bd-a1b2")).toBe("allow");
		expect(effectFor(implementer, "shell", "bd dolt push")).toBe("deny");
		expect(effectFor(implementer, "shell", "bd delete bd-a1b2")).toBe("deny");
		expect(effectFor(implementer, "shell", "bd purge")).toBe("deny");
		expect(effectFor(implementer, "shell", "bd prune")).toBe("deny");

		const reviewer = agents.get("reviewer")!;
		expect(effectFor(reviewer, "shell", "bd show bd-a1b2")).toBe("allow");
		expect(effectFor(reviewer, "shell", "bd list")).toBe("allow");
		expect(effectFor(reviewer, "shell", "bd prime")).toBe("allow");
		expect(effectFor(reviewer, "shell", "bd update bd-a1b2 --claim")).toBe("deny");
		expect(effectFor(reviewer, "shell", "bd close bd-a1b2")).toBe("deny");
		expect(effectFor(reviewer, "shell", 'bd create "Follow-up"')).toBe("deny");
		expect(effectFor(reviewer, "shell", "bd dolt push")).toBe("deny");

		expect(effectFor(agents.get("planner")!, "shell", "bd ready")).toBe("deny");
		expect(effectFor(agents.get("researcher")!, "shell", "bd ready")).toBe("deny");
	});

	test("researcher can read and search the web but cannot edit, shell, or nest agents", () => {
		const researcher = agents.get("researcher")!;
		expect(effectFor(researcher, "read", "src/app.ts")).toBe("allow");
		expect(effectFor(researcher, "grep", "TODO")).toBe("allow");
		expect(effectFor(researcher, "webfetch", "https://opencode.ai/docs")).toBe("allow");
		expect(effectFor(researcher, "websearch", "opencode go models")).toBe("allow");
		expect(effectFor(researcher, "edit", "docs/research.md")).toBe("deny");
		expect(effectFor(researcher, "edit", ".agent/PLAN.md")).toBe("deny");
		expect(effectFor(researcher, "shell", "git status")).toBe("deny");
		expect(effectFor(researcher, "subagent", "implementer")).toBe("deny");
	});

	test("agents can use GitHub CLI extensions and gh-axi within role boundaries", () => {
		const director = agents.get("director")!;
		expect(effectFor(director, "shell", "gh pr merge 42")).toBe("allow");
		expect(effectFor(director, "shell", "gh actions-lock --relock")).toBe("allow");
		expect(effectFor(director, "shell", "gh signoff status")).toBe("allow");
		expect(effectFor(director, "shell", "npx -y gh-axi pr merge 42")).toBe("allow");
		expect(effectFor(director, "shell", "npx -y gh-axi issue create --title x")).toBe("allow");

		for (const id of ["implementer", "reviewer"]) {
			const agent = agents.get(id)!;
			expect(effectFor(agent, "shell", "gh pr view 42")).toBe("allow");
			expect(effectFor(agent, "shell", "npx -y gh-axi pr view 42")).toBe("allow");
		}

		for (const id of ["planner", "architect", "researcher", "security-auditor", "support-writer"]) {
			const agent = agents.get(id)!;
			expect(effectFor(agent, "shell", "gh pr view 42")).toBe("allow");
			expect(effectFor(agent, "shell", "gh actions-lock --verify")).toBe("allow");
			expect(effectFor(agent, "shell", "gh signoff status")).toBe("allow");
			expect(effectFor(agent, "shell", "npx -y gh-axi pr view 42")).toBe("allow");
			expect(effectFor(agent, "shell", "npx -y gh-axi search repos opencode")).toBe("allow");
			expect(effectFor(agent, "shell", "gh pr merge 42")).toBe("deny");
			expect(effectFor(agent, "shell", "gh actions-lock --relock")).toBe("deny");
			expect(effectFor(agent, "shell", "gh signoff")).toBe("deny");
			expect(effectFor(agent, "shell", "gh api -X POST /repos/o/r/issues")).toBe("deny");
			expect(effectFor(agent, "shell", "npx -y gh-axi pr merge 42")).toBe("deny");
			expect(effectFor(agent, "shell", "npx -y gh-axi issue create --title x")).toBe("deny");
			expect(effectFor(agent, "shell", "npx -y gh-axi api POST /repos/o/r/issues")).toBe("deny");
		}

		const runner = agents.get("test-runner")!;
		expect(effectFor(runner, "shell", "gh pr checks 42")).toBe("allow");
		expect(effectFor(runner, "shell", "gh run view 123")).toBe("allow");
		expect(effectFor(runner, "shell", "gh actions-lock --verify")).toBe("allow");
		expect(effectFor(runner, "shell", "npx -y gh-axi pr checks 42")).toBe("allow");
		expect(effectFor(runner, "shell", "npx -y gh-axi run view 123")).toBe("allow");
		expect(effectFor(runner, "shell", "gh pr merge 42")).toBe("deny");
		expect(effectFor(runner, "shell", "gh issue list")).toBe("deny");
		expect(effectFor(runner, "shell", "npx -y gh-axi pr merge 42")).toBe("deny");
	});
});
