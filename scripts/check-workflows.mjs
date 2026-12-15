#!/usr/bin/env node
// Runs actionlint on every GitHub Actions workflow in the repo: the ones under
// .github/workflows and the examples users copy from examples/github-actions.
// Both .yml and .yaml count, as they do for GitHub. CI's actionlint job runs
// this; actionlint (and shellcheck, for `run:` scripts) must be on the PATH.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

const dirs = [".github/workflows", "examples/github-actions"];
const files = dirs.flatMap((dir) =>
  readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.ya?ml$/.test(entry.name))
    .map((entry) => join(dir, entry.name))
    .sort(),
);

const result = spawnSync("actionlint", files, { stdio: "inherit" });
if (result.error) {
  console.error(`check-workflows: could not run actionlint: ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
