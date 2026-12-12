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

function isHttpUrl(value: string): boolean {
  try {
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

function listEnvVar(name: string): string[] {
  return (process.env[name] ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

/** Preview origins to test, from PENSAR_TARGET_URL (comma-separated). */
export function getTargetUrlsEnvVar(): string[] {
  return listEnvVar("PENSAR_TARGET_URL");
}

/** Hosts a preview run may reach but not attack, from PENSAR_ALLOW_HOSTS (comma-separated). */
export function getAllowHostsEnvVar(): string[] {
  return listEnvVar("PENSAR_ALLOW_HOSTS");
}

export function getIgnoreAllowlistEnvVar(): boolean {
  const value = process.env.PENSAR_IGNORE_ALLOWLIST?.toLowerCase();
  return value === "true" || value === "1";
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
const TargetScopeSummaryObject = z.object({
  targets: z.array(z.string()),
  auxiliaryHosts: z.array(z.string()),
  excludedHosts: z.array(z.string()),
  warnings: z.array(z.string()),
});

/** The network scope the Console resolved for a run. */
export type TargetScopeSummary = z.infer<typeof TargetScopeSummaryObject>;

const DispatchScanResponseObject = z.object({
  scanId: z.string(),
  label: z.string(),
  status: z.string(),
  error: z.string().optional(),
  scope: TargetScopeSummaryObject.optional(),
});

const DryRunResponseObject = z.object({
  dryRun: z.literal(true),
  scope: TargetScopeSummaryObject,
});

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
  status: z.enum(["queued", "running", "completed", "failed", "paused"]),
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
  /** The preview origin; the run attacks only this and `additionalTargetUrls`. */
  targetUrl?: string;
  additionalTargetUrls?: string[];
  /** With `targetUrl`: hosts the run may reach but never attack. */
  allowHosts?: string[];
  /** With `targetUrl`: drop the workspace domain allowlist for this run. */
  ignoreAllowlist?: boolean;
  testType?: TestType;
  pullRequest?: string | number;
  errorSeverityThreshold?: SeverityLevel;
}

function targetScope(params: DispatchScanParams) {
  const scope = {
    ...(params.additionalTargetUrls?.length && {
      additionalTargetUrls: params.additionalTargetUrls,
    }),
    ...(params.allowHosts?.length && { additionalHosts: params.allowHosts }),
    ...(params.ignoreAllowlist && { includeAllowlist: false }),
  };
  if (Object.keys(scope).length === 0) return undefined;
  if (!params.targetUrl) {
    throw new Error("--allow-host and --ignore-allowlist require --url");
  }
  return scope;
}

async function postDispatch(
  params: DispatchScanParams,
  dryRun: boolean
): Promise<unknown> {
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

  const scope = targetScope(params);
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
      // Sent only when used: older Consoles reject unknown dispatch fields.
      ...(scope && { targetScope: scope }),
      ...(dryRun && { dryRun: true }),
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

  return json;
}

export async function dispatchScan(
  params: DispatchScanParams
): Promise<{ scanId: string; label: string; scope?: TargetScopeSummary }> {
  const result = DispatchScanResponseObject.parse(
    await postDispatch(params, false)
  );
  return {
    scanId: result.scanId,
    label: result.label,
    ...(result.scope && { scope: result.scope }),
  };
}

/** Validate a dispatch and return its resolved scope without launching it. */
export async function resolveScanScope(
  params: DispatchScanParams
): Promise<TargetScopeSummary> {
  return DryRunResponseObject.parse(await postDispatch(params, true)).scope;
}

export function printScope(scope: TargetScopeSummary): void {
  const list = (hosts: string[]) => hosts.join(", ") || "(none)";
  console.log("Network scope:");
  console.log(`  Targets:   ${list(scope.targets)}`);
  console.log(
    `  Reachable: ${list(scope.auxiliaryHosts)} (plus credential login hosts; never attacked)`
  );
  console.log(`  Excluded:  ${list(scope.excludedHosts)}`);
  for (const warning of scope.warnings) console.warn(`Warning: ${warning}`);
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
  total: number,
  barWidth = 30
): void {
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
      throw new Error(`Pentest failed: ${status.errorMessage}`);
    }

    if (status.status === "completed") {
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
  /** Preview origins; the first is `targetUrl`, the rest are added targets. */
  targetUrls?: string[];
  allowHosts?: string[];
  ignoreAllowlist?: boolean;
  testType?: TestType;
  pullRequest?: string;
}

function resolveRunDispatch(params: RunScanParams): {
  dispatch: DispatchScanParams;
  identifier: string;
} {
  const apiKey = params.apiKey ?? getApiKeyEnvVar();
  const projectId = params.projectId ?? getProjectIdEnvVar();
  const repoId = params.repoId ?? getRepoIdEnvVar();
  const environment = params.environment ?? getEnvironmentEnvVar();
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

  const targetUrls = params.targetUrls?.length
    ? params.targetUrls
    : getTargetUrlsEnvVar();
  for (const url of targetUrls) {
    if (!isHttpUrl(url)) {
      throw new Error(`Invalid URL: "${url}" (expected an http(s) URL)`);
    }
  }
  const allowHosts = params.allowHosts?.length
    ? params.allowHosts
    : getAllowHostsEnvVar();

  const identifier = projectId ? `project ${projectId}` : `repo ${repoId}`;
  const dispatch: DispatchScanParams = {
    apiKey,
    projectId,
    repoId,
    branch: params.branch,
    scanLevel: params.scanLevel,
    environment,
    commitSha,
    baseSha,
    targetUrl: targetUrls[0],
    additionalTargetUrls: targetUrls.slice(1),
    allowHosts,
    ignoreAllowlist: params.ignoreAllowlist || getIgnoreAllowlistEnvVar(),
    testType,
    pullRequest,
    errorSeverityThreshold:
      params.errorSeverityThreshold ?? getErrorSeverityThresholdEnvVar(),
  };

  return { dispatch, identifier };
}

/** Resolve and print a run's network scope without launching it (CLI `--dry-run`). */
export async function dryRunScan(
  params: RunScanParams = {}
): Promise<TargetScopeSummary> {
  const { dispatch, identifier } = resolveRunDispatch(params);
  console.log(`Resolving pentest scope for ${identifier} (dry run)...`);
  const scope = await resolveScanScope(dispatch);
  printScope(scope);
  return scope;
}

export async function runScan(params: RunScanParams = {}): Promise<ScanStatus> {
  const { dispatch, identifier } = resolveRunDispatch(params);
  const { apiKey, environment } = dispatch;
  const wait = params.wait ?? true;

  console.log(`Dispatching pentest for ${identifier}...`);

  const { scanId, label, scope } = await dispatchScan(dispatch);

  console.log(`Pentest ${label} dispatched (ID: ${scanId})`);
  if (scope) printScope(scope);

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
    `Pentest ${label} completed with ${finalStatus.issuesCount} issues`
  );

  return finalStatus;
}

export * as CI from "./ci";
