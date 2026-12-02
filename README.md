# @pensar/ci

Automated security pentesting for your CI/CD pipeline.

## Installation

```bash
npm install @pensar/ci
```

## Usage

```bash
# Run a security pentest (custom test — the AI derives objectives from the diff)
pensar pentest --project <project-id>

# Run the AI endpoint-selection test instead of a custom test
pensar pentest --project <project-id> --test-type endpoint-selection

# Run a quick pentest (highest-risk endpoints only, ~15 mins)
pensar pentest --project <project-id> --quick

# Check pentest status
pensar status <scan-id>
```

### Test types

`--test-type` controls how the pentest is scoped against the code changes since
the last scan:

- **`custom`** (default): the agent reads the git diff, derives pentest
  objectives from what changed, and runs an application-scoped custom test —
  the same kind of test as the "Custom Test" option in the console
  `/pentests/new` page, but with objectives generated automatically from the
  diff.
- **`endpoint-selection`**: the agent picks the endpoints affected by the diff
  and runs a per-endpoint test against them.

### Options

| Option              | Description                                                                 |
| ------------------- | --------------------------------------------------------------------------- |
| `-p, --project`     | Project ID (or set `PENSAR_PROJECT_ID`)                                     |
| `-b, --branch`      | Branch to pentest                                                           |
| `-l, --level`       | Pentest level: `priority` or `full` (default: `full`)                       |
| `-t, --test-type`   | Test scoping: `custom` (default) or `endpoint-selection` (or set `PENSAR_TEST_TYPE`) |
| `--quick`           | Shorthand for `--level priority`. Tests highest-risk endpoints only (~15 mins) |
| `-e, --environment` | Target environment: `dev`, `staging`, or `production`                       |
| `-c, --commit`      | Commit SHA (auto-detected from CI env vars, or set `PENSAR_COMMIT_SHA`)     |
| `--base`            | Previous deploy commit SHA; tests only the changes from it to `--commit` (or set `PENSAR_BASE_SHA`) |
| `-u, --url`         | Preview or staging URL to pentest; the run only attacks this origin. Repeat to add origins (or set `PENSAR_TARGET_URL`, comma-separated) |
| `--allow-host`      | With `--url`: a host the run may reach but never attack, such as a staging identity provider; it must be a verified domain or sit under one. Repeatable (or set `PENSAR_ALLOW_HOSTS`, comma-separated) |
| `--ignore-allowlist`| With `--url`: drop the workspace domain allowlist for this run (or set `PENSAR_IGNORE_ALLOWLIST=true`) |
| `--dry-run`         | Print the run's resolved network scope and exit without launching |
| `--pull-request`    | GitHub pull request URL or number; findings are reported on that pull request, and its GitHub check uses `--severity` (or set `PENSAR_PULL_REQUEST`) |
| `-s, --severity`    | Minimum severity threshold to error on (or set `PENSAR_ERROR_SEVERITY_THRESHOLD`) |
| `--no-wait`         | Don't wait for pentest to complete                                          |

### Scope a run to a preview URL

With `--url`, the run only attacks that origin. It never targets your
applications' own domains in Attack Surface. Each `--url` must be a verified
domain in your workspace, or sit under one. Topology-scoped workspaces take a
single `--url`.

The run can still reach some hosts without attacking them: credential login
hosts (a hosted identity provider stays where it is), the workspace domain
allowlist, and each `--allow-host` (a verified domain, or under one). If the allowlist includes your production
host, the CLI warns; pass `--ignore-allowlist` to drop the allowlist for the
run. The CLI prints the resolved scope when the run is dispatched, and
`--dry-run` prints it without launching.

```bash
pensar pentest --url "$PREVIEW_URL" --allow-host idp.staging.acme.example --ignore-allowlist --dry-run
```

## Environment Variables

| Variable                         | Description                                            |
| -------------------------------- | ------------------------------------------------------ |
| `PENSAR_API_KEY`                 | Your Pensar API key                                    |
| `PENSAR_PROJECT_ID`              | Your Pensar project ID                                 |
| `PENSAR_ENVIRONMENT`             | Target environment (`dev`, `staging`, or `production`) |
| `PENSAR_COMMIT_SHA`              | Commit SHA override (auto-detected from `GITHUB_SHA`, `CI_COMMIT_SHA`, `BITBUCKET_COMMIT`) |
| `PENSAR_TEST_TYPE`              | Test scoping: `custom` (default) or `endpoint-selection`                |
| `PENSAR_BASE_SHA`               | Previous deploy commit SHA to compare `--commit` against (full 40-character SHA) |
| `PENSAR_PULL_REQUEST`           | GitHub pull request URL or number to report findings on |
| `PENSAR_TARGET_URL`             | Preview or staging URLs to pentest, comma-separated (same as `--url`) |
| `PENSAR_ALLOW_HOSTS`            | Hosts a `--url` run may reach but never attack, comma-separated |
| `PENSAR_IGNORE_ALLOWLIST`       | `true` drops the workspace domain allowlist for a `--url` run |
| `PENSAR_ERROR_SEVERITY_THRESHOLD`| Minimum severity to trigger a non-zero exit (`critical`, `high`, `medium`, `low`, `info`) |

## CI/CD Integration

See [`examples/`](./examples) for ready-to-use workflows:

- **GitHub Actions** — pentest on PR, push, or after deploy
- **GitLab CI** — merge request and pipeline triggers

## License

MIT
