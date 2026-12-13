/**
 * Atuin plugin for opencode.
 *
 * Tracks bash commands executed by opencode in Atuin history with author
 * `opencode`.
 *
 * Install with:
 *   atuin hook install opencode
 *
 * Then restart opencode.
 */

import { Plugin } from "@opencode/plugin";
import { spawn } from "node:child_process";

const ATUIN_AUTHOR = "opencode";
const ATUIN_TIMEOUT_MS = 10_000;

// opencode's shell tool keeps the id `bash` for compatibility, even though its
// module is named `shell`.
const BASH_TOOL = "bash";

// A command that did not exit on its own reports a null exit code, so
// substitute the conventional code for each of the two ways that happens.
const EXIT_ABORTED = 130;
const EXIT_TIMED_OUT = 124;

// A denied command reaches neither `shell.create.before` nor
// `tool.execute.after`, so its proposal is never claimed and would sit in the
// queue for the life of the session. Bound the queues to cap that. Evicting the
// oldest can in principle drop a command still waiting at its permission
// prompt, which just goes unrecorded, but only a handful of calls are ever
// genuinely in flight at once.
const MAX_PROPOSED = 128;

interface Proposal {
	intent?: string;
}

interface Entry {
	historyId: string;
	cwd: string;
}

interface AtuinResult {
	code: number | null;
	stdout: string;
}

interface ToolResult {
	output?: unknown;
	metadata?: unknown;
}

interface ToolFailure {
	message?: unknown;
	metadata?: unknown;
}

/**
 * Run Atuin, resolving rather than rejecting on every failure.
 *
 * Spawned without a shell: a recorded command is arbitrary text that has to
 * reach Atuin as a single argv entry unmangled, which rules out the Bun shell
 * that the V1 plugin API provided and that this plugin could otherwise import.
 */
function atuin(args: string[], cwd: string): Promise<AtuinResult> {
	return new Promise((resolve) => {
		let child: ReturnType<typeof spawn>;
		try {
			child = spawn("atuin", args, { cwd, stdio: ["ignore", "pipe", "ignore"] });
		} catch {
			resolve({ code: null, stdout: "" });
			return;
		}

		let stdout = "";
		let settled = false;
		const timer = setTimeout(() => child.kill("SIGKILL"), ATUIN_TIMEOUT_MS);

		const settle = (result: AtuinResult) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve(result);
		};

		child.stdout?.setEncoding("utf8");
		child.stdout?.on("data", (chunk: string) => {
			stdout += chunk;
		});
		child.on("error", () => settle({ code: null, stdout: "" }));
		child.on("close", (code) => settle({ code, stdout }));
	});
}

async function startHistory(
	cwd: string,
	command: string,
	proposal: Proposal,
): Promise<string | undefined> {
	const args = [
		"history",
		"start",
		"--author",
		ATUIN_AUTHOR,
		"--author-kind",
		"agent",
	];
	if (proposal.intent) args.push("--intent", proposal.intent);
	args.push("--", command);

	const result = await atuin(args, cwd);
	if (result.code !== 0) return undefined;

	const historyId = result.stdout.trim();
	return historyId.length > 0 ? historyId : undefined;
}

// The tool reports an abort or a timeout in its message rather than as an exit
// code, so string matching is the only way to tell the two apart.
function exitCodeFrom(result: ToolResult, failure?: ToolFailure): number {
	const exit = (result.metadata as { exit?: unknown } | undefined)?.exit;
	if (typeof exit === "number") return exit;

	const fallback = (failure?.metadata as { exit?: unknown } | undefined)?.exit;
	if (typeof fallback === "number") return fallback;

	const text = typeof result.output === "string" ? result.output : "";
	if (text.includes("User aborted the command")) return EXIT_ABORTED;
	if (/exceeding timeout \d+ ms/.test(text)) return EXIT_TIMED_OUT;
	if (typeof failure?.message === "string" && failure.message.includes("User aborted the command")) {
		return EXIT_ABORTED;
	}
	return 1;
}

// A rejected hook aborts opencode's tool call and discards the command's
// output. A missing history entry is always the better failure.
async function swallowFailures(work: () => void | Promise<void>): Promise<void> {
	try {
		await work();
	} catch {
		// Deliberately ignored.
	}
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
	let queue = map.get(key);
	if (!queue) {
		queue = [];
		map.set(key, queue);
	}
	queue.push(value);
}

function take<K, V>(map: Map<K, V[]>, key: K): V | undefined {
	const queue = map.get(key);
	if (!queue || queue.length === 0) return undefined;
	const value = queue.shift();
	if (queue.length === 0) map.delete(key);
	return value;
}

function total(map: Map<string, unknown[]>) {
	let count = 0;
	for (const queue of map.values()) count += queue.length;
	return count;
}

function commandFrom(input: unknown): string | undefined {
	const { command } = (input ?? {}) as { command?: unknown };
	return typeof command === "string" && command.length > 0 ? command : undefined;
}

/**
 * V2's `shell.create.before` event carries the resolved working directory but
 * no tool call id, unlike the V1 `shell.env` hook this plugin was written
 * against. Proposals and started entries are therefore queued per command
 * string and claimed first-in-first-out. Identical commands running at the same
 * instant can be paired out of order, which only mislabels an entry's intent.
 */
export default Plugin.define({
	id: "atuin",
	async setup(ctx) {
		const directory = ctx.location.directory;

		// Commands opencode has proposed but is not yet cleared to run, queued
		// by command text.
		const proposed = new Map<string, Proposal[]>();
		// Atuin history IDs for commands that did start, queued by command text.
		const running = new Map<string, Entry[]>();

		function propose(command: string, input: unknown) {
			const { description } = (input ?? {}) as { description?: unknown };
			push(proposed, command, {
				intent:
					typeof description === "string" && description.length > 0
						? description
						: undefined,
			});
			// Evict the oldest proposals anywhere until the bound holds again.
			while (total(proposed) > MAX_PROPOSED) {
				const oldest = proposed.keys().next().value;
				if (oldest === undefined) break;
				take(proposed, oldest);
			}
		}

		async function start(command: string, cwd: string) {
			const proposal = take(proposed, command);
			if (!proposal) return;

			const historyId = await startHistory(cwd, command, proposal);
			if (historyId) push(running, command, { historyId, cwd });
		}

		async function finish(command: string, result: ToolResult, failure?: ToolFailure) {
			const entry = take(running, command);
			if (!entry) return;

			await atuin(
				[
					"history",
					"end",
					entry.historyId,
					"--exit",
					String(exitCodeFrom(result, failure)),
				],
				entry.cwd,
			);
		}

		// Fires before the permission prompt, so only remember the command
		// here. Starting an entry would record commands the user denied.
		await ctx.tool.hook("execute.before", (event) => {
			if (event.tool !== BASH_TOOL) return;
			const command = commandFrom(event.input);
			if (!command) return;
			propose(command, event.input);
		});

		// Runs after the permission prompt and before the command does, and is
		// the only hook given the resolved working directory. It also fires for
		// user-run shells and PTY sessions opencode did not run; those are
		// skipped because they have no proposal to claim.
		await ctx.shell.hook("create.before", (event) => {
			return swallowFailures(() => start(event.command, event.cwd || directory));
		});

		// Fires for failures too, so an aborted command closes its entry
		// instead of leaving it open.
		await ctx.tool.hook("execute.after", (event) => {
			if (event.tool !== BASH_TOOL) return;
			const command = commandFrom(event.input);
			if (!command) return;
			return swallowFailures(() =>
				event.status === "completed"
					? finish(command, (event.result ?? {}) as ToolResult)
					: finish(command, {} as ToolResult, event.error as ToolFailure),
			);
		});
	},
});
