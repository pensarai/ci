import { z } from "zod";
import dotenv from "dotenv";
dotenv.config();

// Environment type for targeting different Pensar API instances
export type Environment = "dev" | "staging" | "production" | null;

// Severity levels in order from most to least severe
export const SEVERITY_LEVELS = ['critical', 'high', 'medium', 'low', 'info'] as const;
export type SeverityLevel = (typeof SEVERITY_LEVELS)[number];

// How a CI pentest is scoped against the code changes.
// - `custom` (default): the agent reads the git diff, derives pentest
//   objectives from what changed, and runs an application-scoped custom test.
// - `endpoint-selection`: the agent picks the endpoints affected by the diff
//   and runs a per-endpoint test against them.
export const TEST_TYPES = ['custom', 'endpoint-selection'] as const;
export type TestType = (typeof TEST_TYPES)[number];
export const DEFAULT_TEST_TYPE: TestType = 'custom';

// Environment helpers
export function getApiKeyEnvVar(): string {
  if (!process.env.PENSAR_API_KEY)
    throw new Error("PENSAR_API_KEY not configured");

  return process.env.PENSAR_API_KEY;
}

export function getProjectIdEnvVar(): string | undefined {
  return process.env.PENSAR_PROJECT_ID;
}

export function getRepoIdEnvVar(): number | undefined {
  const val = process.env.GITHUB_REPOSITORY_ID;
  if (!val) return undefined;
  const parsed = parseInt(val, 10);
  if (isNaN(parsed)) return undefined;
  return parsed;
}

export function getEnvironmentEnvVar(): Environment {
  return (process.env.PENSAR_ENVIRONMENT as Environment) ?? null;
}

export function getCommitShaEnvVar(): string | undefined {
  return (
    process.env.GITHUB_SHA ??
    process.env.CI_COMMIT_SHA ??
    process.env.BITBUCKET_COMMIT ??
    process.env.PENSAR_COMMIT_SHA ??
    undefined
  );
}

export function getTestTypeEnvVar(): TestType | undefined {
  const value = process.env.PENSAR_TEST_TYPE;
  if (!value) return undefined;

  const normalized = value.toLowerCase() as TestType;
  if (!TEST_TYPES.includes(normalized)) {
    console.warn(
      `Invalid test type "${value}". Valid values: ${TEST_TYPES.join(', ')}. Falling back to "${DEFAULT_TEST_TYPE}".`
    );
    return undefined;
  }

  return normalized;
}

// URL.canParse needs Node 18.17; engines allows any Node 18.
function isUrl(value: string): boolean {
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

// A pull request is a positive PR number or an http(s) pull request URL.
export function parsePullRequest(value: string): string | number {
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed) && Number(trimmed) > 0) return Number(trimmed);
  if (/^https?:\/\//i.test(trimmed) && isUrl(trimmed)) return trimmed;
  throw new Error(
    `pullRequest (--pull-request or PENSAR_PULL_REQUEST) must be a pull request URL or number, got "${value}"`
  );
}

export function getErrorSeverityThresholdEnvVar(): SeverityLevel {
  const value = process.env.PENSAR_ERROR_SEVERITY_THRESHOLD;
  if (!value) return 'critical'; // Default to critical
  
  const normalized = value.toLowerCase() as SeverityLevel;
  if (!SEVERITY_LEVELS.includes(normalized)) {
    console.warn(
      `Invalid severity threshold "${value}". Valid values: ${SEVERITY_LEVELS.join(', ')}. Defaulting to "critical".`
    );
    return 'critical';
  }
  
  return normalized;
}

export function getApiUrl(environment: Environment): string {
  switch (environment) {
    case "dev":
      console.warn("Using dev environment");
      return "https://josh-pensar-api.pensar.dev";
    case "staging":
      console.warn("Using staging environment");
      return "https://staging-api.pensar.dev";
    case "production":
    default:
      return "https://api.pensar.dev";
  }
}

// API Response schemas
const DispatchScanResponseObject = z.object({
  scanId: z.string(),
  label: z.string(),
  status: z.string(),
  error: z.string().optional(),
});

// Console answers 202 with no scan when the workspace's continuous pentest
// buffer holds the commit back (too few commits since the last pentest, or
// the same commit). Nothing ran, so this is not a failure.
const BufferedScanResponseObject = z.object({
  status: z.literal("buffered"),
  reason: z.string(),
  message: z.string(),
  commitsSinceLastScan: z.number().optional(),
  threshold: z.number().optional(),
});

export type BufferedScan = z.infer<typeof BufferedScanResponseObject>;

export type DispatchScanResult =
  | { status: "dispatched"; scanId: string; label: string }
  | BufferedScan;

const IssueCountsBySeverityObject = z.object({
  critical: z.number().default(0),
  high: z.number().default(0),
  medium: z.number().default(0),
  low: z.number().default(0),
  info: z.number().default(0),
});

export type IssueCountsBySeverity = z.infer<typeof IssueCountsBySeverityObject>;

const ScanProgressObject = z.object({
  completedEndpoints: z.number(),
  totalEndpoints: z.number(),
});

const ScanStatusResponseObject = z.object({
  scanId: z.string(),
  label: z.string(),
  status: z.enum([
    "queued",
    "running",
    "completed",
    "incomplete",
    "failed",
    "paused",
  ]),
  failureCode: z.string().nullable().optional(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  errorMessage: z.string().nullable(),
  issuesCount: z.number(),
  issueCountsBySeverity: IssueCountsBySeverityObject.optional(),
  reportReady: z.boolean(),
  error: z.string().optional(),
  progress: ScanProgressObject.optional(),
});

export type ScanStatus = z.infer<typeof ScanStatusResponseObject>;

// Helper function to count issues at or above a severity threshold
export function getIssueCountAtOrAboveThreshold(
  issueCountsBySeverity: IssueCountsBySeverity | undefined,
  threshold: SeverityLevel
): number {
  if (!issueCountsBySeverity) {
    return 0;
  }
  
  const thresholdIndex = SEVERITY_LEVELS.indexOf(threshold);
  let count = 0;
  
  for (let i = 0; i <= thresholdIndex; i++) {
    const severity = SEVERITY_LEVELS[i];
    count += issueCountsBySeverity[severity];
  }
  
  return count;
}

// API Client
export interface DispatchScanParams {
  apiKey: string;
  projectId?: string;
  repoId?: number;
  branch?: string;
  scanLevel?: "priority" | "full";
  environment?: Environment;
  commitSha?: string;
  baseSha?: string;
  targetUrl?: string;
  testType?: TestType;
  pullRequest?: string | number;
  errorSeverityThreshold?: SeverityLevel;
}

export async function dispatchScan(
  params: DispatchScanParams
): Promise<DispatchScanResult> {
  if (!params.projectId && !params.repoId) {
    throw new Error(
      "Either projectId or repoId must be provided. Set PENSAR_PROJECT_ID or run in a GitHub Actions environment (GITHUB_REPOSITORY_ID)."
    );
  }

  if (params.baseSha !== undefined) {
    const fullCommitSha = /^[0-9a-f]{40}$/i;
    if (!fullCommitSha.test(params.baseSha)) {
      throw new Error("baseSha (--base or PENSAR_BASE_SHA) must be a full 40-character commit SHA");
    }
    if (!params.commitSha || !fullCommitSha.test(params.commitSha)) {
      throw new Error("A full commitSha (--commit or a commit environment variable) is required with baseSha");
    }
  }

  const apiUrl = getApiUrl(params.environment ?? null);

  const resp = await fetch(`${apiUrl}/ci/dispatch`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": params.apiKey,
    },
    body: JSON.stringify({
      ...(params.projectId
        ? { projectId: params.projectId }
        : { repoId: params.repoId }),
      branch: params.branch,
      scanLevel: params.scanLevel,
      commitSha: params.commitSha,
      ...(params.baseSha !== undefined && {
        baseSha: params.baseSha,
        ...(params.repoId !== undefined && { repoId: params.repoId }),
      }),
      ...(params.testType && { testType: params.testType }),
      ...(params.targetUrl && { targetUrl: params.targetUrl }),
      // The threshold lets the pull request's GitHub check reach the same
      // verdict as this CLI's exit code. It travels only with a pull request:
      // Consoles without pull-request reviews reject unknown dispatch fields.
      ...(params.pullRequest !== undefined && {
        pullRequest: params.pullRequest,
        ...(params.repoId !== undefined && { repoId: params.repoId }),
        ...(params.errorSeverityThreshold && {
          errorSeverityThreshold: params.errorSeverityThreshold,
        }),
      }),
    }),
  });

  const json = (await resp.json()) as { error?: string };

  if (!resp.ok) {
    throw new Error(
      `Error dispatching pentest: ${json.error || resp.statusText}`
    );
  }

  if (resp.status === 202) {
    return BufferedScanResponseObject.parse(json);
  }

  const result = DispatchScanResponseObject.parse(json);
  return { status: "dispatched", scanId: result.scanId, label: result.label };
}

export interface GetScanStatusParams {
  apiKey: string;
  scanId: string;
  environment?: Environment;
}

export async function getScanStatus(
  params: GetScanStatusParams
): Promise<ScanStatus> {
  const apiUrl = getApiUrl(params.environment ?? null);

  const resp = await fetch(`${apiUrl}/ci/status/${params.scanId}`, {
    method: "GET",
    headers: {
      "x-api-key": params.apiKey,
    },
  });

  const json = (await resp.json()) as { error?: string };

  if (!resp.ok) {
    throw new Error(
      `Error getting pentest status: ${json.error || resp.statusText}`
    );
  }

  return ScanStatusResponseObject.parse(json);
}

export interface PollScanStatusParams {
  apiKey: string;
  scanId: string;
  environment?: Environment;
  pollIntervalMs?: number;
  onStatusUpdate?: (status: ScanStatus) => void;
}

function renderProgressBar(
  label: string,
  completed: number,
  total: number
): void {
  const barWidth = 30;
  const ratio = total > 0 ? completed / total : 0;
  const percent = Math.round(ratio * 100);
  const filled = Math.round(ratio * barWidth);
  const empty = barWidth - filled;
  const bar = "█".repeat(filled) + "░".repeat(empty);
  const line = `  ${label} ${bar} ${percent}% (${completed}/${total} endpoints)`;

  process.stdout.write(`\r${line}`);
}

export async function pollScanStatus(
  params: PollScanStatusParams
): Promise<ScanStatus> {
  const pollIntervalMs = params.pollIntervalMs ?? 5000;
  let progressShown = false;

  const sleep = (ms: number): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, ms));

  while (true) {
    const status = await getScanStatus({
      apiKey: params.apiKey,
      scanId: params.scanId,
      environment: params.environment,
    });

    params.onStatusUpdate?.(status);

    if (status.progress && status.progress.totalEndpoints > 0) {
      renderProgressBar(
        status.label,
        status.progress.completedEndpoints,
        status.progress.totalEndpoints
      );
      progressShown = true;
    } else if (!progressShown) {
      process.stdout.write(
        `\r  ${status.label} status: ${status.status}...`
      );
    }

    if (status.status === "failed") {
      if (progressShown) process.stdout.write("\n");
      const detail = [status.failureCode, status.errorMessage]
        .filter(Boolean)
        .join(": ");
      throw new Error(`Pentest failed${detail ? `: ${detail}` : ""}`);
    }

    if (
      (status.status === "incomplete" ||
        (status.status === "completed" && Boolean(status.failureCode))) &&
      status.failureCode !== "some-targets-incomplete"
    ) {
      if (progressShown) process.stdout.write("\n");
      const detail = [status.failureCode, status.errorMessage]
        .filter(Boolean)
        .join(": ");
      throw new Error(`Pentest ended incomplete${detail ? `: ${detail}` : ""}`);
    }

    if (status.status === "completed" || status.status === "incomplete") {
      if (progressShown) process.stdout.write("\n");
      return status;
    }

    if (status.status === "paused") {
      if (progressShown) process.stdout.write("\n");
      throw new Error("Pentest was paused");
    }

    await sleep(pollIntervalMs);
  }
}

// High-level pentest runner
export interface RunScanParams {
  apiKey?: string;
  projectId?: string;
  repoId?: number;
  branch?: string;
  scanLevel?: "priority" | "full";
  environment?: Environment;
  wait?: boolean;
  pollIntervalMs?: number;
  errorSeverityThreshold?: SeverityLevel;
  commitSha?: string;
  baseSha?: string;
  targetUrl?: string;
  testType?: TestType;
  pullRequest?: string;
}

export async function runScan(
  params: RunScanParams = {}
): Promise<ScanStatus | BufferedScan> {
  const apiKey = params.apiKey ?? getApiKeyEnvVar();
  const projectId = params.projectId ?? getProjectIdEnvVar();
  const repoId = params.repoId ?? getRepoIdEnvVar();
  const environment = params.environment ?? getEnvironmentEnvVar();
  const wait = params.wait ?? true;
  const commitSha = params.commitSha ?? getCommitShaEnvVar();
  const baseSha = params.baseSha ?? process.env.PENSAR_BASE_SHA;
  const testType =
    params.testType ?? getTestTypeEnvVar() ?? DEFAULT_TEST_TYPE;
  const rawPullRequest = params.pullRequest ?? process.env.PENSAR_PULL_REQUEST;
  const pullRequest =
    rawPullRequest !== undefined ? parsePullRequest(rawPullRequest) : undefined;

  if (!projectId && !repoId) {
    throw new Error(
      "No project identifier found. Either set PENSAR_PROJECT_ID, pass --project, or run in a GitHub Actions environment (GITHUB_REPOSITORY_ID is auto-detected)."
    );
  }

  const identifier = projectId ? `project ${projectId}` : `repo ${repoId}`;
  console.log(`Dispatching pentest for ${identifier}...`);

  const dispatched = await dispatchScan({
    apiKey,
    projectId,
    repoId,
    branch: params.branch,
    scanLevel: params.scanLevel,
    environment,
    commitSha,
    baseSha,
    targetUrl: params.targetUrl,
    testType,
    pullRequest,
    errorSeverityThreshold:
      params.errorSeverityThreshold ?? getErrorSeverityThresholdEnvVar(),
  });

  if (dispatched.status === "buffered") {
    console.log(`Pentest skipped: ${dispatched.message}`);
    return dispatched;
  }

  const { scanId, label } = dispatched;
  console.log(`Pentest ${label} dispatched (ID: ${scanId})`);

  if (!wait) {
    return {
      scanId,
      label,
      status: "queued",
      startedAt: null,
      completedAt: null,
      errorMessage: null,
      issuesCount: 0,
      reportReady: false,
    };
  }

  console.log("Waiting for pentest to complete...");

  const finalStatus = await pollScanStatus({
    apiKey,
    scanId,
    environment,
    pollIntervalMs: params.pollIntervalMs,
  });

  console.log(
    `Pentest ${label} ${finalStatus.status} with ${finalStatus.issuesCount} issues`
  );

  return finalStatus;
}

export * as CI from "./ci";
