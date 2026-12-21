#!/usr/bin/env node

import { program } from "commander";
import { CI, type Environment, type SeverityLevel, type TestType } from "../lib/ci";

program
  .name("pensar")
  .description("Pensar CI - Security scanning for your CI/CD pipeline")
  .version(require("../../package.json").version);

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
  .option("-u, --url <url>", "Deploy preview URL to pentest against")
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

      if (options.url) {
        try {
          new URL(options.url);
        } catch {
          console.error(`Invalid URL: "${options.url}"`);
          process.exit(1);
        }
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

      const result = await CI.runScan({
        projectId: options.project,
        repoId: options.repoId ? parseInt(options.repoId, 10) : undefined,
        branch: options.branch,
        scanLevel,
        wait: options.wait,
        environment: options.environment as Environment | undefined,
        errorSeverityThreshold: severityThreshold,
        commitSha: options.commit,
        baseSha: options.base,
        targetUrl: options.url,
        testType,
        pullRequest: options.pullRequest,
      });

      if (result.status === "completed" || result.status === "incomplete") {
        if (result.status === "incomplete" || result.failureCode) {
          const reason = [result.failureCode, result.errorMessage]
            .filter(Boolean)
            .join(": ");
          console.warn(
            `\n⚠️ Pentest ended incomplete${reason ? ` (${reason})` : ""}. Partial findings are still evaluated.`
          );
        }
        // Check for issues at or above the severity threshold
        const { issueCountsBySeverity } = result;
        if (issueCountsBySeverity) {
          const issuesAtThreshold = CI.getIssueCountAtOrAboveThreshold(
            issueCountsBySeverity,
            severityThreshold
          );
          if (issuesAtThreshold > 0) {
            console.error(
              `\n❌ Pentest found ${issuesAtThreshold} security issue(s) at severity "${severityThreshold}" or higher`
            );
            console.error("  Issue breakdown:");
            for (const level of CI.SEVERITY_LEVELS) {
              const count = issueCountsBySeverity[level];
              if (count > 0) {
                console.error(`    ${level}: ${count}`);
              }
            }
            process.exit(1);
          }
        }
        if (result.issuesCount > 0) {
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
      if (status.failureCode) {
        console.log(`  Failure Code: ${status.failureCode}`);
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
