import { CI } from "./ci";
import dotenv from "dotenv";
dotenv.config();

/**
 * Get GitLab CI environment variables and map them to Pensar config
 */
function getGitLabEnvVars() {
  const apiKey = CI.getApiKeyEnvVar();
  const projectId = CI.getProjectIdEnvVar();
  const environment = CI.getEnvironmentEnvVar();

  // GitLab CI provides the branch name in CI_COMMIT_REF_NAME
  const branch = process.env.CI_COMMIT_REF_NAME ?? undefined;

  // GitLab CI provides the commit SHA in CI_COMMIT_SHA
  const commitSha = process.env.CI_COMMIT_SHA ?? undefined;

  // Check if we should wait for completion
  const wait = process.env.PENSAR_WAIT !== "false";

  // Pentest level from env or default to full
  const scanLevel =
    (process.env.PENSAR_SCAN_LEVEL as "priority" | "full") ?? "full";

  // How to scope the pentest against the diff (defaults to custom in runScan).
  const testType = CI.getTestTypeEnvVar();

  return {
    apiKey,
    projectId,
    branch,
    environment,
    wait,
    scanLevel,
    commitSha,
    testType,
  };
}

/**
 * Run a Pensar pentest from GitLab CI
 */
export async function runScan(): Promise<void> {
  try {
    const {
      apiKey,
      projectId,
      branch,
      environment,
      wait,
      scanLevel,
      commitSha,
      testType,
    } = getGitLabEnvVars();

    console.log("Starting Pensar security pentest from GitLab CI...");

    const result = await CI.runScan({
      apiKey,
      projectId,
      branch,
      scanLevel,
      environment,
      wait,
      commitSha,
      testType,
    });

    if (result.status === "completed" || result.status === "incomplete") {
      if (result.status === "incomplete" || result.failureCode) {
        const reason = [result.failureCode, result.errorMessage]
          .filter(Boolean)
          .join(": ");
        console.warn(
          `\n⚠️ Pentest ended incomplete${reason ? ` (${reason})` : ""}.`
        );
      }
      if (result.issuesCount > 0) {
        console.error(
          `\n❌ Pentest found ${result.issuesCount} security issues`
        );
        process.exit(1);
      } else {
        console.log("\n✅ Pentest completed with no issues found");
      }
    }
  } catch (error) {
    console.error("Pentest failed:", error);
    process.exit(1);
  }
}

export * as Gitlab from "./gitlab";
