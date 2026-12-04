#!/usr/bin/env node

import { program } from "commander";
import { CI, type Environment, type SeverityLevel, type TestType } from "../lib/ci";

program
  .name("pensar")
  .description("Pensar CI - Security scanning for your CI/CD pipeline")
  .version(require("../../package.json").version);

const collect = (value: string, previous: string[]) => [...previous, value];

program
  .command("pentest")
  .description("Trigger a security pentest")
  .option("-p, --project <projectId>", "Project ID (or set PENSAR_PROJECT_ID)")
  .option(
    "-r, --repo-id <repoId>",
    "Repository ID (auto-detected in GitHub Actions via GITHUB_REPOSITORY_ID)"
  )
  .option("-b, --branch <branch>", "Branch to pentest")
  .option("-l, --level <level>", "Pentest level: priority or full", "full")
  .option(
    "-t, --test-type <type>",
    "How to scope the pentest against the diff: 'custom' (AI derives objectives from the diff and runs an app-scoped custom test) or 'endpoint-selection' (AI picks the affected endpoints). Or set PENSAR_TEST_TYPE.",
    undefined
  )
  .option("--quick", "Run a quick pentest (highest-risk endpoints only, ~15 mins). Shorthand for --level priority")
  .option("--no-wait", "Don't wait for pentest to complete")
  .option(
    "-u, --url <url>",
    "Preview or staging URL to pentest. The run only attacks this origin, never your applications' own domains. Repeat to add origins (or set PENSAR_TARGET_URL, comma-separated)",
    collect,
    []
  )
  .option(
    "--allow-host <host>",
    "With --url: a host the run may reach but never attack, e.g. a staging identity provider; must be a verified domain or under one. Repeatable (or set PENSAR_ALLOW_HOSTS, comma-separated)",
    collect,
    []
  )
  .option(
    "--ignore-allowlist",
    "With --url: drop the workspace domain allowlist for this run (or set PENSAR_IGNORE_ALLOWLIST=true)"
  )
  .option("--dry-run", "Print the run's resolved network scope and exit without launching")
  .option("-e, --environment <env>", "Environment: dev, staging, or production")
  .option(
    "-c, --commit <sha>",
    "Commit SHA (auto-detected from GITHUB_SHA, CI_COMMIT_SHA, BITBUCKET_COMMIT, or PENSAR_COMMIT_SHA)"
  )
  .option("--base <sha>", "Previous deployment commit SHA (or set PENSAR_BASE_SHA)")
  .option(
    "--pull-request <url-or-number>",
    "GitHub pull request URL or number to report findings on (or set PENSAR_PULL_REQUEST)"
  )
  .option(
    "-s, --severity <severity>",
    "Minimum severity threshold to trigger error (critical, high, medium, low, info). Or set PENSAR_ERROR_SEVERITY_THRESHOLD env var.",
    undefined
  )
  .action(async (options) => {
    try {
      // Get severity threshold from CLI option or env var (defaults to 'critical')
      const severityThreshold: SeverityLevel = options.severity
        ? (options.severity.toLowerCase() as SeverityLevel)
        : CI.getErrorSeverityThresholdEnvVar();

      // Validate severity if provided via CLI
      if (options.severity && !CI.SEVERITY_LEVELS.includes(severityThreshold)) {
        console.error(
          `Invalid severity threshold "${options.severity}". Valid values: ${CI.SEVERITY_LEVELS.join(", ")}`
        );
        process.exit(1);
      }

      const scanLevel: "priority" | "full" = options.quick
        ? "priority"
        : (options.level as "priority" | "full");

      let testType: TestType | undefined;
      if (options.testType) {
        testType = options.testType.toLowerCase() as TestType;
        if (!CI.TEST_TYPES.includes(testType)) {
          console.error(
            `Invalid test type "${options.testType}". Valid values: ${CI.TEST_TYPES.join(", ")}`
          );
          process.exit(1);
        }
      }

      const runParams = {
        projectId: options.project,
        repoId: options.repoId ? parseInt(options.repoId, 10) : undefined,
        branch: options.branch,
        scanLevel,
        wait: options.wait,
        environment: options.environment as Environment | undefined,
        errorSeverityThreshold: severityThreshold,
        commitSha: options.commit,
        baseSha: options.base,
        targetUrls: options.url,
        allowHosts: options.allowHost,
        ignoreAllowlist: options.ignoreAllowlist,

        testType,
        pullRequest: options.pullRequest,
      };

      if (options.dryRun) {
        await CI.dryRunScan(runParams);
        return;
      }

      const result = await CI.runScan(runParams);

      if (result.status === "completed") {
        // Check for issues at or above the severity threshold
        const issuesAtThreshold = CI.getIssueCountAtOrAboveThreshold(
          result.issueCountsBySeverity,
          severityThreshold
        );

        if (issuesAtThreshold > 0) {
          console.error(
            `\n❌ Pentest found ${issuesAtThreshold} security issue(s) at severity "${severityThreshold}" or higher`
          );
          if (result.issueCountsBySeverity) {
            console.error("  Issue breakdown:");
            for (const level of CI.SEVERITY_LEVELS) {
              const count = result.issueCountsBySeverity[level];
              if (count > 0) {
                console.error(`    ${level}: ${count}`);
              }
            }
          }
          process.exit(1);
        } else if (result.issuesCount > 0) {
          // There are issues but none at or above the threshold
          console.log(
            `\n✅ Pentest completed. Found ${result.issuesCount} issue(s), but none at severity "${severityThreshold}" or higher.`
          );
        } else {
          console.log("\n✅ Pentest completed with no issues found");
        }
      }
    } catch (error) {
      console.error("Pentest failed:", error);
      process.exit(1);
    }
  });

program
  .command("status <scanId>")
  .description("Get the status of a pentest")
  .option("-e, --environment <env>", "Environment: dev, staging, or production")
  .action(async (scanId, options) => {
    try {
      const apiKey = CI.getApiKeyEnvVar();
      const environment =
        (options.environment as Environment | undefined) ??
        CI.getEnvironmentEnvVar();
      const status = await CI.getScanStatus({
        apiKey,
        scanId,
        environment,
      });

      console.log("\nScan Status:");
      console.log(`  ID:       ${status.scanId}`);
      console.log(`  Label:    ${status.label}`);
      console.log(`  Status:   ${status.status}`);
      console.log(`  Issues:   ${status.issuesCount}`);
      console.log(`  Report:   ${status.reportReady ? "Ready" : "Not ready"}`);

      if (status.startedAt) {
        console.log(`  Started:  ${status.startedAt}`);
      }
      if (status.completedAt) {
        console.log(`  Completed: ${status.completedAt}`);
      }
      if (status.errorMessage) {
        console.log(`  Error:    ${status.errorMessage}`);
      }
    } catch (error) {
      console.error("Failed to get status:", error);
      process.exit(1);
    }
  });

program.parse(process.argv);
