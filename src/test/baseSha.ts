import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { dispatchScan } from "../lib/ci";

const base = "a".repeat(40);
const head = "b".repeat(40);
const otherBase = "c".repeat(40);
const directory = mkdtempSync(join(tmpdir(), "pensar-base-sha-"));
const preload = join(directory, "fetch.cjs");
writeFileSync(preload, `
global.fetch = async (url, init) => {
  if (url.endsWith('/ci/status/test-scan') && process.env.TEST_SCAN_RESULT) {
    return new Response(JSON.stringify({
      scanId:'test-scan', label:'TEST-1', status:'completed',
      startedAt:null, completedAt:null, errorMessage:null, issuesCount:2,
      reportReady:true,
      ...(process.env.TEST_SCAN_RESULT === 'with-counts' && {issueCountsBySeverity:{high:1, low:1}}),
    }), {status:200});
  }
  if (!url.endsWith('/ci/dispatch')) throw new Error('Unexpected URL');
  process.stdout.write('DISPATCH:' + init.body + '\\n');
  if (process.env.TEST_DISPATCH_BUFFERED) {
    return new Response(JSON.stringify({status:'buffered', reason:'below_threshold', commitsSinceLastScan:1, threshold:5, message:'Scan skipped: commit threshold not yet reached'}), {status:202});
  }
  return new Response(JSON.stringify({scanId:'test-scan', label:'TEST-1', status:'queued'}), {status:200});
};
`);

function cli(args: string[], env: Record<string, string> = {}, wait = false) {
  const waitArgs = wait ? [] : ["--no-wait"];
  return new Promise<{ status: number; stdout: string; stderr: string }>((finish, reject) => {
    execFile(process.execPath, ["--require", preload, resolve("dist/bin/index.js"), "pentest", ...waitArgs, ...args], {
      cwd: directory,
      env: { PATH: process.env.PATH, PENSAR_API_KEY: "test-key", GITHUB_REPOSITORY_ID: "123", ...env },
      encoding: "utf8",
    }, (error, stdout, stderr) => {
      if (!error) {
        finish({ status: 0, stdout, stderr });
      } else if (typeof error.code === "number") {
        finish({ status: error.code, stdout, stderr });
      } else {
        reject(error);
      }
    });
  });
}

async function request(args: string[], env: Record<string, string> = {}) {
  const result = await cli(args, env);
  assert.equal(result.status, 0, result.stderr);
  const line = result.stdout.split("\n").find((value) => value.startsWith("DISPATCH:"));
  assert.ok(line, result.stdout);
  return JSON.parse(line.slice("DISPATCH:".length));
}

async function runCases(cases: (() => Promise<void>)[]) {
  const results: PromiseSettledResult<void>[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < cases.length) {
      const index = next++;
      try {
        await cases[index]();
        results[index] = { status: "fulfilled", value: undefined };
      } catch (reason) {
        results[index] = { status: "rejected", reason };
      }
    }
  }));
  for (const result of results) {
    if (result.status === "rejected") throw result.reason;
  }
}

async function check() {
  try {
    const prUrl = "https://github.com/acme/app/pull/12";
    const cases: (() => Promise<void>)[] = [
      async () => assert.deepEqual(await request(["--base", base, "--commit", head]), {
        repoId: 123, scanLevel: "full", commitSha: head, baseSha: base, testType: "custom",
      }),
      async () => assert.equal((await request([], { PENSAR_BASE_SHA: base, GITHUB_SHA: head })).baseSha, base),
      async () => {
        const projectRange = await request(["--project", "workspace", "--base", base, "--commit", head]);
        assert.equal(projectRange.projectId, "workspace");
        assert.equal(projectRange.repoId, 123);
      },
      async () => assert.ok(!("repoId" in await request(["--project", "workspace"]))),
      async () => {
        const overridden = await request(["--base", otherBase, "--commit", head], {
          PENSAR_BASE_SHA: "invalid-env-base", GITHUB_SHA: base,
        });
        assert.equal(overridden.baseSha, otherBase);
        assert.equal(overridden.commitSha, head);
      },
      async () => assert.equal((await request(["--commit", "legacy-short-sha"])).commitSha, "legacy-short-sha"),
      async () => assert.ok(!("baseSha" in await request([]))),
      ...([
        [["--base", base], {}, /commitSha.*required/],
        [["--base", "bad", "--commit", head], {}, /baseSha.*full 40-character commit SHA/],
        [["--base", "a".repeat(64), "--commit", head], {}, /baseSha.*full 40-character commit SHA/],
        [["--base", base, "--commit", "short"], {}, /commitSha.*required/],
        [[], { PENSAR_BASE_SHA: "", GITHUB_SHA: head }, /baseSha.*full 40-character commit SHA/],
        [[], { PENSAR_BASE_SHA: base }, /commitSha.*required/],
      ] as [string[], Record<string, string>, RegExp][]).map(([args, env, error]) => async () => {
        const result = await cli(args, env);
        assert.equal(result.status, 1);
        assert.match(result.stderr, error);
        assert.ok(!result.stdout.includes("DISPATCH:"), "invalid ranges must not reach the network");
      }),
      async () => assert.equal((await request(["--pull-request", "12"])).pullRequest, 12),
      async () => assert.equal((await request(["--pull-request", prUrl])).pullRequest, prUrl),
      async () => assert.equal((await request([], { PENSAR_PULL_REQUEST: prUrl })).pullRequest, prUrl),
      async () => assert.equal(
        (await request(["--pull-request", "7"], { PENSAR_PULL_REQUEST: prUrl })).pullRequest,
        7
      ),
      async () => assert.ok(!("pullRequest" in await request([]))),
      // A numeric PR resolves server-side against the repository, so it travels with repoId.
      async () => assert.equal((await request(["--project", "workspace", "--pull-request", "12"])).repoId, 123),
      ...["0", "pr-12", "ftp://github.com/acme/app/pull/12"].map((bad) => async () => {
        const result = await cli(["--pull-request", bad]);
        assert.equal(result.status, 1);
        assert.match(result.stderr, /pull request URL or number/);
        assert.ok(!result.stdout.includes("DISPATCH:"), "an invalid pull request must not reach the network");
      }),

      // The pull request's GitHub check concludes with the CLI's threshold.
      async () => assert.equal((await request(["--pull-request", "12"])).errorSeverityThreshold, "critical"),
      async () => assert.equal(
        (await request(["--pull-request", "12", "--severity", "high"])).errorSeverityThreshold,
        "high"
      ),
      async () => assert.equal(
        (await request(["--pull-request", "12"], { PENSAR_ERROR_SEVERITY_THRESHOLD: "medium" })).errorSeverityThreshold,
        "medium"
      ),
      async () => assert.equal(
        (await request(["--pull-request", "12", "--severity", "LOW"], {
          PENSAR_ERROR_SEVERITY_THRESHOLD: "medium",
        })).errorSeverityThreshold,
        "low"
      ),
      // Without a pull request the body stays what older Consoles accept.
      async () => assert.ok(!("errorSeverityThreshold" in await request(["--severity", "high"]))),

      () => assert.rejects(dispatchScan({ apiKey: "test", repoId: 123, baseSha: base }), /commitSha.*required/),
      () => assert.rejects(dispatchScan({ apiKey: "test", repoId: 123, baseSha: "bad", commitSha: head }), /baseSha.*full 40-character commit SHA/),
      // A pentest the workspace's buffer holds back is skipped, not failed,
      // and there is no scan to wait for.
      ...[false, true].map((wait) => async () => {
        const buffered = await cli([], { TEST_DISPATCH_BUFFERED: "1" }, wait);
        assert.equal(buffered.status, 0, buffered.stderr);
        assert.match(buffered.stdout, /Pentest skipped: Scan skipped: commit threshold not yet reached/);
        assert.ok(!buffered.stdout.includes("dispatched"));
      }),

      async () => {
        const blocking = await cli(["--severity", "high"], { TEST_SCAN_RESULT: "with-counts" }, true);
        assert.equal(blocking.status, 1, blocking.stderr);
        assert.match(blocking.stderr, /Pentest found 1 security issue\(s\) at severity "high" or higher/);
        assert.match(blocking.stderr, /Issue breakdown:\n {4}high: 1\n {4}low: 1/);
      },
      ...([
        [[], "with-counts"],
        [["--severity", "high"], "without-counts"],
      ] as const).map(([args, resultType]) => async () => {
        const result = await cli([...args], { TEST_SCAN_RESULT: resultType }, true);
        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stdout, /Found 2 issue\(s\), but none at severity/);
        assert.doesNotMatch(result.stderr, /Issue breakdown:/);
      }),
    ];
    await runCases(cases);
    console.log("Explicit commit range checks passed");
    console.log("CLI severity breakdown checks passed");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

check().catch((error) => { console.error(error); process.exitCode = 1; });
