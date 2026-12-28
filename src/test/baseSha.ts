import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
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
      ...(process.env.TEST_SCAN_PROGRESS && {progress:JSON.parse(process.env.TEST_SCAN_PROGRESS)}),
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
  return spawnSync(process.execPath, ["--require", preload, resolve("dist/bin/index.js"), "pentest", ...waitArgs, ...args], {
    cwd: directory,
    env: { PATH: process.env.PATH, PENSAR_API_KEY: "test-key", GITHUB_REPOSITORY_ID: "123", ...env },
    encoding: "utf8",
  });
}

function request(args: string[], env: Record<string, string> = {}) {
  const result = cli(args, env);
  assert.equal(result.status, 0, result.stderr);
  const line = result.stdout.split("\n").find((value) => value.startsWith("DISPATCH:"));
  assert.ok(line, result.stdout);
  return JSON.parse(line.slice("DISPATCH:".length));
}

async function check() {
  try {
    assert.deepEqual(request(["--base", base, "--commit", head]), {
      repoId: 123, scanLevel: "full", commitSha: head, baseSha: base, testType: "custom",
    });
    assert.equal(request([], { PENSAR_BASE_SHA: base, GITHUB_SHA: head }).baseSha, base);
    const projectRange = request(["--project", "workspace", "--base", base, "--commit", head]);
    assert.equal(projectRange.projectId, "workspace");
    assert.equal(projectRange.repoId, 123);
    assert.ok(!("repoId" in request(["--project", "workspace"])));
    const overridden = request(["--base", otherBase, "--commit", head], {
      PENSAR_BASE_SHA: "invalid-env-base", GITHUB_SHA: base,
    });
    assert.equal(overridden.baseSha, otherBase);
    assert.equal(overridden.commitSha, head);
    assert.equal(request(["--commit", "legacy-short-sha"]).commitSha, "legacy-short-sha");
    assert.ok(!("baseSha" in request([])));

    for (const [args, env, error] of [
      [["--base", base], {}, /commitSha.*required/],
      [["--base", "bad", "--commit", head], {}, /baseSha.*full 40-character commit SHA/],
      [["--base", "a".repeat(64), "--commit", head], {}, /baseSha.*full 40-character commit SHA/],
      [["--base", base, "--commit", "short"], {}, /commitSha.*required/],
      [[], { PENSAR_BASE_SHA: "", GITHUB_SHA: head }, /baseSha.*full 40-character commit SHA/],
      [[], { PENSAR_BASE_SHA: base }, /commitSha.*required/],
    ] as [string[], Record<string, string>, RegExp][]) {
      const result = cli(args, env);
      assert.equal(result.status, 1);
      assert.match(result.stderr, error);
      assert.ok(!result.stdout.includes("DISPATCH:"), "invalid ranges must not reach the network");
    }

    const prUrl = "https://github.com/acme/app/pull/12";
    assert.equal(request(["--pull-request", "12"]).pullRequest, 12);
    assert.equal(request(["--pull-request", prUrl]).pullRequest, prUrl);
    assert.equal(request([], { PENSAR_PULL_REQUEST: prUrl }).pullRequest, prUrl);
    assert.equal(
      request(["--pull-request", "7"], { PENSAR_PULL_REQUEST: prUrl }).pullRequest,
      7
    );
    assert.ok(!("pullRequest" in request([])));
    // A numeric PR resolves server-side against the repository, so it travels with repoId.
    assert.equal(request(["--project", "workspace", "--pull-request", "12"]).repoId, 123);
    for (const bad of ["0", "pr-12", "ftp://github.com/acme/app/pull/12"]) {
      const result = cli(["--pull-request", bad]);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /pull request URL or number/);
      assert.ok(!result.stdout.includes("DISPATCH:"), "an invalid pull request must not reach the network");
    }

    // The pull request's GitHub check concludes with the CLI's threshold.
    assert.equal(request(["--pull-request", "12"]).errorSeverityThreshold, "critical");
    assert.equal(
      request(["--pull-request", "12", "--severity", "high"]).errorSeverityThreshold,
      "high"
    );
    assert.equal(
      request(["--pull-request", "12"], { PENSAR_ERROR_SEVERITY_THRESHOLD: "medium" })
        .errorSeverityThreshold,
      "medium"
    );
    assert.equal(
      request(["--pull-request", "12", "--severity", "LOW"], {
        PENSAR_ERROR_SEVERITY_THRESHOLD: "medium",
      }).errorSeverityThreshold,
      "low"
    );
    // Without a pull request the body stays what older Consoles accept.
    assert.ok(!("errorSeverityThreshold" in request(["--severity", "high"])));

    await assert.rejects(dispatchScan({ apiKey: "test", repoId: 123, baseSha: base }), /commitSha.*required/);
    await assert.rejects(dispatchScan({ apiKey: "test", repoId: 123, baseSha: "bad", commitSha: head }), /baseSha.*full 40-character commit SHA/);
    // A pentest the workspace's buffer holds back is skipped, not failed,
    // and there is no scan to wait for.
    for (const wait of [false, true]) {
      const buffered = cli([], { TEST_DISPATCH_BUFFERED: "1" }, wait);
      assert.equal(buffered.status, 0, buffered.stderr);
      assert.match(buffered.stdout, /Pentest skipped: Scan skipped: commit threshold not yet reached/);
      assert.ok(!buffered.stdout.includes("dispatched"), buffered.stdout);
    }

    const blocking = cli(["--severity", "high"], { TEST_SCAN_RESULT: "with-counts" }, true);
    assert.equal(blocking.status, 1, blocking.stderr);
    assert.match(blocking.stderr, /Pentest found 1 security issue\(s\) at severity "high" or higher/);
    assert.match(blocking.stderr, /Issue breakdown:\n {4}high: 1\n {4}low: 1/);

    for (const result of [
      cli([], { TEST_SCAN_RESULT: "with-counts" }, true),
      cli(["--severity", "high"], { TEST_SCAN_RESULT: "without-counts" }, true),
    ]) {
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /Found 2 issue\(s\), but none at severity/);
      assert.doesNotMatch(result.stderr, /Issue breakdown/);
    }

    for (const totalEndpoints of [4, 0, -1, undefined]) {
      const result = cli([], {
        TEST_SCAN_RESULT: "without-counts",
        ...(totalEndpoints !== undefined && {
          TEST_SCAN_PROGRESS: JSON.stringify({ completedEndpoints: 1, totalEndpoints }),
        }),
      }, true);
      assert.equal(result.status, 0, result.stderr);
      const expected = totalEndpoints === 4
        ? `${"█".repeat(8)}${"░".repeat(22)} 25% (1/4 endpoints)`
        : "status: completed...Pentest TEST-1 completed with 2 issues";
      assert.equal(result.stdout.split("\r")[1]?.split("\n")[0], `  TEST-1 ${expected}`);
    }

    const invalidProgress = cli([], {
      TEST_SCAN_RESULT: "without-counts",
      TEST_SCAN_PROGRESS: JSON.stringify({ completedEndpoints: 1 }),
    }, true);
    assert.equal(invalidProgress.status, 1, invalidProgress.stderr);
    assert.match(invalidProgress.stderr, /totalEndpoints/);

    console.log("Explicit commit range checks passed");
    console.log("CLI severity breakdown checks passed");
    console.log("Poll progress rendering checks passed");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

check().catch((error) => { console.error(error); process.exitCode = 1; });
