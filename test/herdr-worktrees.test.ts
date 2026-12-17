import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHerdrWorktreeStrategy } from "../plugins/herdr-worktrees.ts";

// A fake `herdr` executable stands in for the CLI, so these tests exercise the
// strategy's argument construction, JSON handling and error mapping without a
// live Herdr server or any workspace side effects.
const FAKE_HERDR = `#!/usr/bin/env bash
set -e
echo "$@" >> "$FAKE_HERDR_LOG"
cmd="$1 $2"
case "$cmd" in
  "workspace list")
    echo '{"result":{"workspaces":[]}}'
    ;;
  "worktree create")
    path=""
    args=("$@")
    for ((i=0;i<"\${#args[@]}";i++)); do
      if [ "\${args[$i]}" = "--path" ]; then path="\${args[$((i+1))]}"; fi
    done
    printf '{"result":{"type":"worktree_created","workspace":{"workspace_id":"wT"},"worktree":{"path":"%s","is_linked_worktree":true,"is_prunable":false,"branch":"worktree/x","label":"x","open_workspace_id":"wT"}}}\\n' "$path"
    ;;
  "worktree list")
    open=",\\"open_workspace_id\\":\\"wT\\""
    if [ "\${FAKE_LIST_NO_WORKSPACE:-}" = "1" ]; then open=""; fi
    printf '{"result":{"type":"worktree_list","worktrees":[{"path":"%s","is_linked_worktree":false,"is_prunable":false,"branch":"main","label":"root"},{"path":"%s","is_linked_worktree":true,"is_prunable":false,"branch":"worktree/task"%s}]}}\\n' "$FAKE_REPO" "$FAKE_WORKTREE" "$open"
    ;;
  "worktree open")
    echo '{"result":{"type":"worktree_opened","already_open":false,"workspace":{"workspace_id":"wR"},"worktree":{"path":"x","is_linked_worktree":true,"is_prunable":false,"branch":"b","label":"l","open_workspace_id":"wR"}}}'
    ;;
  "worktree remove")
    if [ "\${FAKE_REMOVE_DIRTY:-}" = "1" ] && [[ "$*" != *--force* ]]; then
      echo '{"error":{"code":"dirty_worktree_requires_force","message":"contains modified or untracked files, use --force to delete it"}}' >&2
      exit 1
    fi
    echo '{"result":{"type":"worktree_removed","path":"x","workspace_id":"wT","forced":false}}'
    ;;
  *)
    echo "unexpected herdr call: $@" >&2
    exit 2
    ;;
esac
`;

let root: string;
let repo: string;
let fakeHerdr: string;
let logFile: string;
let worktree: string;
let savedEnv: Record<string, string | undefined>;

function git(args: string[], cwd = repo): string {
	return execFileSync("git", args, {
		cwd,
		encoding: "utf8",
		env: {
			...process.env,
			GIT_AUTHOR_NAME: "Test",
			GIT_AUTHOR_EMAIL: "test@example.com",
			GIT_COMMITTER_NAME: "Test",
			GIT_COMMITTER_EMAIL: "test@example.com",
		},
	});
}

function strategy() {
	return createHerdrWorktreeStrategy({
		binary: fakeHerdr,
		trustRepository: false,
		focus: false,
	});
}

function calls(): string[] {
	return readFileSync(logFile, "utf8").trim().split("\n").filter(Boolean);
}

beforeAll(() => {
	root = mkdtempSync(join(tmpdir(), "herdr-worktrees-"));
	repo = join(root, "repo");
	fakeHerdr = join(root, "herdr");
	logFile = join(root, "calls.log");
	mkdirSync(repo);
	writeFileSync(fakeHerdr, FAKE_HERDR);
	chmodSync(fakeHerdr, 0o755);
	writeFileSync(logFile, "");
	git(["init", "-q", "-b", "main"]);
	writeFileSync(join(repo, "file.txt"), "one\n");
	git(["add", "."]);
	git(["commit", "-qm", "one"]);
	savedEnv = {
		FAKE_HERDR_LOG: process.env.FAKE_HERDR_LOG,
		FAKE_REPO: process.env.FAKE_REPO,
		FAKE_WORKTREE: process.env.FAKE_WORKTREE,
	};
	worktree = join(root, "worktree");
	process.env.FAKE_HERDR_LOG = logFile;
	process.env.FAKE_REPO = repo;
	process.env.FAKE_WORKTREE = worktree;
});

afterAll(() => {
	for (const [key, value] of Object.entries(savedEnv)) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	delete process.env.FAKE_LIST_NO_WORKSPACE;
	delete process.env.FAKE_REMOVE_DIRTY;
	rmSync(root, { recursive: true, force: true });
});

describe("herdr worktree strategy", () => {
	const signal = () => new AbortController().signal;

	test("create drives herdr with the destination and a readable branch", async () => {
		const directory = join(root, "dst", "task-a");
		const created = await strategy().create({ sourceDirectory: repo, directory }, { signal: signal() });
		expect(created).toEqual({ directory });
		const call = calls().find((line) => line.startsWith("worktree create")) ?? "";
		expect(call).toContain(`--cwd ${repo}`);
		expect(call).toContain(`--path ${directory}`);
		expect(call).toContain("--branch worktree/task-a");
		expect(call).toContain("--label task-a");
		expect(call).toContain("--no-focus");
	});

	test("create maps OpenCode's starting ref to --base", async () => {
		const base = git(["rev-parse", "HEAD"]).trim();
		const directory = join(root, "dst", "task-b");
		await strategy().create({ sourceDirectory: repo, directory, branch: base }, { signal: signal() });
		const call = calls().filter((line) => line.startsWith("worktree create")).at(-1) ?? "";
		expect(call).toContain(`--base ${base}`);
	});

	test("create suffixes a branch name that is already taken", async () => {
		git(["branch", "worktree/task-c"]);
		const directory = join(root, "dst", "task-c");
		await strategy().create({ sourceDirectory: repo, directory }, { signal: signal() });
		const call = calls().filter((line) => line.startsWith("worktree create")).at(-1) ?? "";
		expect(call).toContain("--branch worktree/task-c-2");
	});

	test("list maps the repository root and linked worktrees", async () => {
		const listed = await strategy().list(repo, { signal: signal() });
		expect(listed).toEqual([
			{ directory: repo, type: "root" },
			{ directory: worktree, type: "worktree" },
		]);
	});

	test("remove asks for force when herdr reports a dirty checkout", async () => {
		process.env.FAKE_REMOVE_DIRTY = "1";
		const error = await strategy()
			.remove({ directory: worktree, force: false }, { signal: signal() })
			.then(() => undefined, (failure: unknown) => failure);
		delete process.env.FAKE_REMOVE_DIRTY;
		expect((error as { forceRequired?: boolean } | undefined)?.forceRequired).toBe(true);
	});

	test("remove reopens a closed herdr workspace before deleting", async () => {
		process.env.FAKE_LIST_NO_WORKSPACE = "1";
		await strategy().remove({ directory: worktree, force: false }, { signal: signal() });
		delete process.env.FAKE_LIST_NO_WORKSPACE;
		expect(calls().some((line) => line.startsWith("worktree open"))).toBe(true);
		expect(calls().some((line) => line.startsWith("worktree remove --workspace wR"))).toBe(true);
	});

	test("remove falls back to git when herdr does not know the checkout", async () => {
		const directory = join(root, "fallback");
		git(["worktree", "add", "-q", "-b", "fallback", directory]);
		expect(existsSync(directory)).toBe(true);
		await strategy().remove({ directory, force: true }, { signal: signal() });
		expect(existsSync(directory)).toBe(false);
		expect(git(["branch", "--list", "fallback"]).trim()).toBe("");
	});

	test("remove keeps a branch whose commits are not merged", async () => {
		const directory = join(root, "unmerged");
		git(["worktree", "add", "-q", "-b", "unmerged", directory]);
		writeFileSync(join(directory, "new.txt"), "work\n");
		git(["add", "."], directory);
		git(["commit", "-qm", "unmerged work"], directory);
		await strategy().remove({ directory, force: true }, { signal: signal() });
		expect(existsSync(directory)).toBe(false);
		expect(git(["branch", "--list", "unmerged"]).trim()).not.toBe("");
	});

	test("remove deletes a branch merged into main while the root checkout is elsewhere", async () => {
		git(["checkout", "-q", "-b", "side"]);
		const directory = join(root, "merged-elsewhere");
		git(["worktree", "add", "-q", "-b", "merged-elsewhere", directory]);
		writeFileSync(join(directory, "pr.txt"), "pr\n");
		git(["add", "."], directory);
		git(["commit", "-qm", "pr work"], directory);
		git(["checkout", "-q", "main"]);
		git(["merge", "-q", "--no-ff", "-m", "merge pr", "merged-elsewhere"]);
		git(["checkout", "-q", "side"]);
		try {
			await strategy().remove({ directory, force: true }, { signal: signal() });
			expect(existsSync(directory)).toBe(false);
			expect(git(["branch", "--list", "merged-elsewhere"]).trim()).toBe("");
		} finally {
			git(["checkout", "-q", "main"]);
		}
	});
});
