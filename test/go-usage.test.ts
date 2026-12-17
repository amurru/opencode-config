import { describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = join(import.meta.dir, "..", "scripts", "check-go-usage.sh");

function runWithResponse(response: string | null) {
	const binDir = mkdtempSync(join(tmpdir(), "go-usage-test-"));
	const fakeOpencode = join(binDir, "opencode");
	const fakeScript =
		response === null
			? "#!/usr/bin/env bash\nexit 1\n"
			: '#!/usr/bin/env bash\nprintf "%s" "$FAKE_USAGE_RESPONSE"\n';
	writeFileSync(fakeOpencode, fakeScript);
	chmodSync(fakeOpencode, 0o755);

	const result = spawnSync(SCRIPT, [], {
		encoding: "utf8",
		env: {
			...process.env,
			PATH: `${binDir}:${process.env.PATH ?? ""}`,
			FAKE_USAGE_RESPONSE: response ?? "",
		},
	});
	rmSync(binDir, { recursive: true, force: true });
	return result;
}

function limits(rolling: number, weekly: number, monthly: number, limited = false, signedIn = true) {
	return JSON.stringify({
		location: { directory: "/tmp" },
		data: signedIn
			? {
					workspace: { name: "Test" },
					go: {
						rolling: { percent: rolling, limited, resetsAt: 1797517787000 },
						weekly: { percent: weekly, limited: false, resetsAt: 1797811200000 },
						monthly: { percent: monthly, limited: false, resetsAt: 1799078752000 },
					},
				}
			: null,
	});
}

describe("check-go-usage.sh", () => {
	test("reports OK, WARN, DEGRADE, and UNKNOWN from internal usage limits", () => {
		expect(runWithResponse(limits(5, 10, 20)).stdout).toContain("STATUS: OK");
		expect(runWithResponse(limits(85, 10, 20)).stdout).toContain("STATUS: WARN");
		expect(runWithResponse(limits(95, 10, 20)).stdout).toContain("STATUS: DEGRADE");
		expect(runWithResponse(limits(5, 5, 5, true)).stdout).toContain("STATUS: DEGRADE");
		expect(runWithResponse(limits(0, 0, 0, false, false)).stdout).toContain("STATUS: UNKNOWN");
		expect(runWithResponse(null).stdout).toContain("STATUS: UNKNOWN");
	});

	test("does not require or print credentials", () => {
		const result = runWithResponse(limits(6, 14, 46));
		expect(result.stdout).toContain("WORKSPACE: Test");
		expect(result.stdout).toContain("ROLLING: 6%");
		expect(result.stdout).not.toContain("Authorization");
		expect(result.stdout).not.toContain("Bearer");
	});
});
