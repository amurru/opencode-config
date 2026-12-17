/**
 * Herdr worktree strategy for OpenCode.
 *
 * OpenCode ships a Git worktree strategy. This plugin registers a strategy
 * that drives `herdr worktree` instead, so every checkout OpenCode creates -
 * the `worktree_create` tool, the TUI's "new worktree" flow and subagent
 * isolation - also becomes a Herdr workspace with a pane in the caller's
 * current session. OpenCode still records each created directory in its own
 * inventory, so `worktree_list`, `worktree_remove` and `session.move` keep
 * working for the orchestrator that launched the subagents.
 *
 * The strategy activates automatically when a Herdr server answers. Force it
 * with plugin options:
 *
 *   "plugins": [
 *     {
 *       "package": "./plugins/herdr-worktrees",
 *       "options": { "enabled": true, "session": "default" }
 *     }
 *   ]
 */

import { Plugin, Worktree } from "@opencode/plugin";
import { spawn } from "node:child_process";
import { basename, dirname, resolve } from "node:path";

interface HerdrWorktreesOptions {
	/** Force the strategy on or off. Default: on when a Herdr server answers. */
	enabled?: boolean;
	/** Herdr binary. Default: `HERDR_BIN_PATH`, then `herdr` from PATH. */
	binary?: string;
	/** Named Herdr session to drive. Default: the CLI's inherited/default session. */
	session?: string;
	/** Open each new Herdr workspace in focus. Default: false. */
	focus?: boolean;
	/** Pass `--trust-repository` to Herdr worktree commands. Default: false. */
	trustRepository?: boolean;
}

interface HerdrContext {
	binary: string;
	session?: string;
	trustRepository: boolean;
}

interface HerdrErrorBody {
	code?: string;
	message?: string;
}

interface HerdrEnvelope<T> {
	result?: T;
	error?: HerdrErrorBody;
}

interface HerdrWorktree {
	path: string;
	branch: string | null;
	is_linked_worktree: boolean;
	is_prunable: boolean;
	open_workspace_id?: string | null;
}

interface HerdrWorktreeList {
	worktrees: HerdrWorktree[];
}

interface HerdrWorktreeWorkspace {
	workspace_id: string;
}

interface HerdrWorktreeOpened {
	already_open?: boolean;
	workspace: HerdrWorktreeWorkspace;
	worktree: HerdrWorktree;
}

interface HerdrWorktreeRemoved {
	path: string;
	workspace_id: string;
	forced: boolean;
}

/** A `herdr` CLI failure, optionally carrying the CLI's machine-readable code. */
export class HerdrError extends Error {
	readonly code?: string;

	constructor(message: string, code?: string) {
		super(message);
		this.name = "HerdrError";
		this.code = code;
	}
}

function abortReason(signal: AbortSignal): Error {
	const reason: unknown = signal.reason;
	return reason instanceof Error ? reason : new Error("Operation aborted");
}

function parseEnvelope<T>(text: string): HerdrEnvelope<T> | undefined {
	const trimmed = text.trim();
	if (!trimmed) return undefined;
	try {
		const value: unknown = JSON.parse(trimmed);
		return value && typeof value === "object" ? (value as HerdrEnvelope<T>) : undefined;
	} catch {
		return undefined;
	}
}

function cliError(binary: string, args: string[], stdout: string, stderr: string): HerdrError {
	const envelope = parseEnvelope<never>(stderr) ?? parseEnvelope<never>(stdout);
	if (envelope?.error) {
		return new HerdrError(
			envelope.error.message ?? `${binary} ${args.join(" ")} failed`,
			envelope.error.code,
		);
	}
	const detail = stderr.trim() || stdout.trim();
	return new HerdrError(`${binary} ${args.join(" ")} failed${detail ? `: ${detail}` : ""}`);
}

/** Runs one command and returns its stdout, rejecting on a non-zero exit. */
function run(binary: string, args: string[], signal: AbortSignal): Promise<string> {
	return new Promise((resolveOutput, reject) => {
		if (signal.aborted) {
			reject(abortReason(signal));
			return;
		}
		const child = spawn(binary, args, { stdio: ["ignore", "pipe", "pipe"] });
		let stdout = "";
		let stderr = "";
		const onAbort = () => child.kill("SIGTERM");
		signal.addEventListener("abort", onAbort, { once: true });
		const settle = (done: () => void) => {
			signal.removeEventListener("abort", onAbort);
			done();
		};
		child.stdout?.setEncoding("utf8");
		child.stderr?.setEncoding("utf8");
		child.stdout?.on("data", (chunk: string) => (stdout += chunk));
		child.stderr?.on("data", (chunk: string) => (stderr += chunk));
		child.on("error", (error) => {
			settle(() => reject(new HerdrError(`Unable to run ${binary}: ${error.message}`)));
		});
		child.on("close", (code) => {
			settle(() => {
				if (signal.aborted) {
					reject(abortReason(signal));
					return;
				}
				if (code === 0) {
					resolveOutput(stdout);
					return;
				}
				reject(cliError(binary, args, stdout, stderr));
			});
		});
	});
}

/**
 * Runs one Herdr API command and unwraps its `{ result }` envelope.
 * `trust` appends `--trust-repository` when the plugin was configured for it.
 */
async function call<T>(
	context: HerdrContext,
	args: string[],
	signal: AbortSignal,
	trust = false,
): Promise<T> {
	const full = [...(context.session ? ["--session", context.session] : []), ...args];
	if (trust && context.trustRepository) full.push("--trust-repository");
	const envelope = parseEnvelope<T>(await run(context.binary, full, signal));
	if (!envelope) throw new HerdrError(`Herdr returned unreadable output for: ${args.join(" ")}`);
	if (envelope.error) {
		throw new HerdrError(
			envelope.error.message ?? `Herdr command failed: ${args.join(" ")}`,
			envelope.error.code,
		);
	}
	if (envelope.result === undefined) {
		throw new HerdrError(`Herdr returned no result for: ${args.join(" ")}`);
	}
	return envelope.result;
}

/** Makes a worktree name usable as one Git branch component. */
function sanitizeBranchName(name: string): string {
	const cleaned = name
		.replace(/[\u0000-\u0020~^:?*[\\]+/g, "-")
		.replace(/\.\.+/g, ".")
		.replace(/@\{/g, "-")
		.replace(/^[-.]+/, "")
		.replace(/[-.]+$/, "")
		.replace(/\.lock$/i, "")
		.replace(/[-.]+$/, "");
	return cleaned || "worktree";
}

async function branchExists(
	sourceDirectory: string,
	branch: string,
	signal: AbortSignal,
): Promise<boolean> {
	try {
		await run("git", ["-C", sourceDirectory, "show-ref", "--verify", "--quiet", `refs/heads/${branch}`], signal);
		return true;
	} catch (error) {
		if (signal.aborted) throw abortReason(signal);
		return false;
	}
}

/** Branches outlive their worktrees, so suffix a number until the name is free. */
async function freeBranchName(
	sourceDirectory: string,
	name: string,
	signal: AbortSignal,
): Promise<string> {
	for (let index = 1; index <= 100; index++) {
		const candidate = index === 1 ? name : `${name}-${index}`;
		if (!(await branchExists(sourceDirectory, candidate, signal))) return candidate;
	}
	throw new HerdrError(`Unable to find a free branch name for ${name}`);
}

async function removeWithGit(directory: string, force: boolean, signal: AbortSignal): Promise<void> {
	const args = ["-C", directory, "worktree", "remove", ...(force ? ["--force"] : []), directory];
	try {
		await run("git", args, signal);
	} catch (error) {
		if (error instanceof HerdrError && /modified or untracked files|use --force/.test(error.message)) {
			throw new Worktree.OperationError({
				message: `Worktree ${directory} has modified or untracked files`,
				forceRequired: true,
			});
		}
		throw error;
	}
}

interface Checkout {
	root: string;
	branch: string;
}

/** Records the checkout's branch before its directory is removed. */
async function inspectCheckout(directory: string, signal: AbortSignal): Promise<Checkout | undefined> {
	try {
		const branch = (await run("git", ["-C", directory, "branch", "--show-current"], signal)).trim();
		if (!branch) return undefined;
		const common = (await run("git", ["-C", directory, "rev-parse", "--git-common-dir"], signal)).trim();
		if (!common) return undefined;
		return { root: dirname(resolve(directory, common)), branch };
	} catch {
		return undefined;
	}
}

/**
 * Refs that may contain the worktree's branch: the root checkout's HEAD, the
 * usual trunk names, and their remote-tracking counterparts. Integration can
 * happen locally or through a merged pull request, so the root checkout alone
 * is not a reliable target.
 */
async function integrationTargets(root: string, branch: string, signal: AbortSignal): Promise<string[]> {
	const targets = ["main", "master", "origin/HEAD", "origin/main", "origin/master"];
	try {
		const current = (await run("git", ["-C", root, "symbolic-ref", "--short", "HEAD"], signal)).trim();
		if (current) targets.unshift(current);
	} catch (error) {
		if (signal.aborted) throw abortReason(signal);
	}
	return [...new Set(targets)].filter((target) => target !== branch);
}

/**
 * Deletes the worktree's branch only when its commits are already reachable
 * from one of the integration targets. Unmerged branches keep their commits,
 * so removing a worktree can never lose work.
 */
async function deleteMergedBranch(checkout: Checkout, signal: AbortSignal): Promise<void> {
	try {
		for (const target of await integrationTargets(checkout.root, checkout.branch, signal)) {
			try {
				await run("git", ["-C", checkout.root, "merge-base", "--is-ancestor", checkout.branch, target], signal);
			} catch (error) {
				if (signal.aborted) throw abortReason(signal);
				continue;
			}
			try {
				await run("git", ["-C", checkout.root, "branch", "-d", checkout.branch], signal);
			} catch (error) {
				if (signal.aborted) throw abortReason(signal);
				// The commits are verified reachable from `target`, so a forced
				// delete is safe even when HEAD is on an unrelated branch.
				await run("git", ["-C", checkout.root, "branch", "-D", checkout.branch], signal);
			}
			return;
		}
	} catch {
		// Best effort: an unmerged, detached or already-deleted branch must not
		// fail the worktree removal itself.
	}
}

/** Builds the strategy object registered through `ctx.worktree.transform`. */
export function createHerdrWorktreeStrategy(options: HerdrContext & Pick<HerdrWorktreesOptions, "focus">) {
	const context: HerdrContext = {
		binary: options.binary,
		session: options.session,
		trustRepository: options.trustRepository,
	};
	const focusArgs = options.focus ? ["--focus"] : ["--no-focus"];

	return {
		id: "herdr",
		async create(
			input: { sourceDirectory: string; directory: string; branch?: string },
			{ signal }: { signal: AbortSignal },
		) {
			const name = basename(input.directory);
			// Name the branch after the worktree instead of letting Herdr pick a
			// random one. Branches outlive worktrees, so collisions get a suffix.
			const branch = await freeBranchName(
				input.sourceDirectory,
				`worktree/${sanitizeBranchName(name)}`,
				signal,
			);
			const args = [
				"worktree",
				"create",
				"--cwd",
				input.sourceDirectory,
				"--path",
				input.directory,
				"--branch",
				branch,
				"--label",
				name,
				...focusArgs,
			];
			// OpenCode's `branch` is the starting ref, not a new branch name.
			if (input.branch) args.push("--base", input.branch);
			const created = await call<HerdrWorktreeOpened>(context, args, signal, true);
			return { directory: created.worktree?.path ?? input.directory };
		},
		async remove(
			input: { directory: string; force: boolean },
			{ signal }: { signal: AbortSignal },
		) {
			const directory = resolve(input.directory);
			const checkout = await inspectCheckout(directory, signal);
			let workspaceID: string | undefined;
			try {
				const list = await call<HerdrWorktreeList>(
					context,
					["worktree", "list", "--cwd", directory],
					signal,
					true,
				);
				const entry = list.worktrees.find((worktree) => resolve(worktree.path) === directory);
				workspaceID = entry?.open_workspace_id ?? undefined;
				// A closed Herdr workspace leaves the checkout on disk; reopen it so
				// Herdr, not Git, performs the removal.
				if (!workspaceID && entry) {
					const opened = await call<HerdrWorktreeOpened>(
						context,
						["worktree", "open", "--cwd", directory, "--path", directory, ...focusArgs],
						signal,
						true,
					);
					workspaceID = opened.workspace.workspace_id;
				}
			} catch (error) {
				if (signal.aborted) throw abortReason(signal);
				// Herdr is unreachable or no longer knows this checkout: fall back
				// to Git so OpenCode's removal contract still holds.
				if (!(error instanceof HerdrError)) throw error;
			}
			if (!workspaceID) {
				await removeWithGit(directory, input.force, signal);
				if (checkout) await deleteMergedBranch(checkout, signal);
				return;
			}
			try {
				await call<HerdrWorktreeRemoved>(
					context,
					["worktree", "remove", "--workspace", workspaceID, ...(input.force ? ["--force"] : [])],
					signal,
					true,
				);
			} catch (error) {
				if (error instanceof HerdrError && error.code === "dirty_worktree_requires_force") {
					throw new Worktree.OperationError({
						message: `Worktree ${directory} has modified or untracked files`,
						forceRequired: true,
					});
				}
				throw error;
			}
			if (checkout) await deleteMergedBranch(checkout, signal);
		},
		async list(sourceDirectory: string, { signal }: { signal: AbortSignal }) {
			const result = await call<HerdrWorktreeList>(
				context,
				["worktree", "list", "--cwd", sourceDirectory],
				signal,
				true,
			);
			return result.worktrees.map((worktree) => ({
				directory: worktree.path,
				type: worktree.is_linked_worktree ? ("worktree" as const) : ("root" as const),
			}));
		},
	};
}

const available = new Set<string>();

/** True when the Herdr CLI can reach a server for this binary/session pair. */
async function herdrAvailable(binary: string, session?: string): Promise<boolean> {
	const key = `${binary}\0${session ?? ""}`;
	if (available.has(key)) return true;
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(new Error("Herdr did not answer")), 5_000);
	timer.unref?.();
	try {
		await call({ binary, session, trustRepository: false }, ["workspace", "list"], controller.signal);
		available.add(key);
		return true;
	} catch {
		return false;
	} finally {
		clearTimeout(timer);
	}
}

function readOptions(options: Readonly<Record<string, unknown>>): HerdrWorktreesOptions {
	const string = (value: unknown) => (typeof value === "string" && value ? value : undefined);
	return {
		enabled: typeof options.enabled === "boolean" ? options.enabled : undefined,
		binary: string(options.binary),
		session: string(options.session),
		focus: options.focus === true,
		trustRepository: options.trustRepository === true,
	};
}

export default Plugin.define({
	id: "herdr.worktrees",
	async setup(ctx) {
		const options = readOptions(ctx.options);
		if (options.enabled === false) return;
		const binary = options.binary ?? process.env.HERDR_BIN_PATH ?? "herdr";
		if (options.enabled !== true && !(await herdrAvailable(binary, options.session))) return;
		const strategy = createHerdrWorktreeStrategy({
			binary,
			session: options.session,
			trustRepository: options.trustRepository ?? false,
			focus: options.focus,
		});
		await ctx.worktree.transform((editor) => editor.add(strategy));
	},
});
