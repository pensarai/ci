# AGENTS.md

**This is the root instruction file for every coding agent working in this repo.** `CLAUDE.md` is a symlink to it, so every agent loads the same rules. Rules for one area or one kind of change live in `docs/agents/`, listed under [Topic files](#topic-files). Add a rule once, in the file for its topic; never copy it into a second file.

What the repo does and how to run it are in [`README.md`](README.md).

## Repo contract

The facts shared skills and agents read to work in this repo.

| Key        | Value                                                                                                                                                                                                                                                                            |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Trunk      | `main`, the default branch                                                                                                                                                                                                                                                       |
| Bootstrap  | `npm ci` (Node 18 or later)                                                                                                                                                                                                                                                      |
| Validation | As in CI: `npm run build`, `npm run check`, `npm run check:dependency-pins`, `node --test scripts/check-dependency-pins.test.mjs`, `bun test scripts/osv.test.ts scripts/osv-gate.test.ts scripts/security-findings.test.ts`, `npm run check:osv-config`, `node dist/bin/index.js --help`; also `npm run check:workflows` (actionlint and shellcheck, [GitHub Actions](docs/agents/github-actions.md)), `zizmor --pedantic .` and, after `git fetch`, `npm run check:osv-gate`. The osv gate and the daily scan's scripts are console's TypeScript copies and need Bun 1.4.5 (the version CI pins); the rest of the repo uses npm and Node ([the osv gate](docs/agents/dependencies.md#vulnerable-dependencies--the-osv-gate)) |
| Format     | None: the repo has no formatter or format check                                                                                                                                                                                                                                  |
| Issues     | GitHub issues in `pensarai/ci`                                                                                                                                                                                                                                                   |
| Review     | [`REVIEW.md`](REVIEW.md): what reviewers and review agents check and how they report it                                                                                                                                                                                          |

## Non-negotiables

The rules that keep getting re-decided, and where the detail lives. Read the linked section before working in that area.

|                                                                                                                            |                                                                                              |
| -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| **Actions pinned to a SHA, images to a digest, jobs least-privilege**; `zizmor` enforces it                                | [GitHub Actions](docs/agents/github-actions.md#github-actions--pinned-to-a-commit-sha)       |
| **Dependencies are declared at an exact version**; `check:dependency-pins` enforces it                                     | [Dependencies](docs/agents/dependencies.md#dependencies--exact-versions)                     |
| **Upgrades come from Renovate**: no hand bumps in feature PRs, no bypassing the 7/14-day wait, a human merges every bot PR | [Upgrades — Renovate](docs/agents/dependencies.md#upgrades--renovate)                        |
| **No PR adds a critical, high or malware advisory**; exceptions need a reason                                              | [Vulnerable dependencies](docs/agents/dependencies.md#vulnerable-dependencies--the-osv-gate) |
| **An advisory in merged code fails the daily scan's run**; this repo is public, so findings never go in issues, PRs or logs | [Daily scan](docs/agents/dependencies.md#advisories-in-what-is-already-merged--the-daily-scan) |

## Topic files

Rules that apply to one area or one kind of change live in `docs/agents/<topic>.md`, one file per topic, and each file opens with a line saying when it applies. **Before you change an area, open its topic file and follow it.** Nothing loads these files for you, so this index is how you find them. The non-negotiables above stay in this file so they are always loaded; the topic file holds the detail. Look a change up by topic or by the paths it touches, and open every file that matches.

**By topic**

| Topic                                            | File                                                 |
| ------------------------------------------------ | ---------------------------------------------------- |
| GitHub Actions                                   | [`github-actions.md`](docs/agents/github-actions.md) |
| Dependencies, Renovate upgrades and the osv gate | [`dependencies.md`](docs/agents/dependencies.md)     |

**By path**

| Changing                                                                                                                                 | Open                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `.github/`                                                                                                                               | [`github-actions.md`](docs/agents/github-actions.md) |
| `package.json`, `package-lock.json`, `.npmrc`, `osv-scanner.toml`, `.github/renovate.json5`, a `# renovate:` comment or a pinned download | [`dependencies.md`](docs/agents/dependencies.md)     |

## Review guidelines

When you review a pull request in this repo, or are asked to, follow [`REVIEW.md`](REVIEW.md): what to report, the P1–P3 severities, how to review code behind a feature flag, and the comment format. It applies to every reviewer, Codex included.

## Layout

- `src/bin/index.ts`: the `pensar` CLI (commander). `src/lib/ci.ts`: the Pensar API client it calls. `src/lib/gitlab.ts`: maps GitLab CI variables to that client.
- `tsconfig.json`: `strict`, plus `noUnusedLocals` and `noUnusedParameters`, so `npm run build` fails on an unused import, local or parameter. The repo has no linter; the compiler is the unused-code check. Prefix a parameter a signature needs but the body does not read with `_`.
- `src/test/baseSha.ts`: what `npm run check` runs, against the built `dist/`, so build first.
- `scripts/`: the dependency pin check (`.mjs`, with a `node --test` file), the workflow lint wrapper (`check-workflows.mjs`, which runs actionlint on every `.yml` and `.yaml` workflow), and console's copies of the osv gate (`osv-gate.ts`, with the osv-scanner parsing it imports in `osv.ts`) and the daily scan's report (`security-findings.ts`), each with a `bun test` file beside it.
- `examples/`: CI workflows for users; shipped in the npm package, as is `README.md`.
- `.github/workflows/`: `ci.yml` (the checks on every PR, including `actionlint`, configured in `.github/actionlint.yaml`), `release.yml`, and the daily security scan: `security-daily.yml`, which calls `security-scan.yml` and `security-report.yml`.
- `.github/renovate.json5`: this repository's Renovate config ([`dependencies.md`](docs/agents/dependencies.md#upgrades--renovate)).
- `docs/agents/`: the topic files above.

## Releases

On every push to `main`, `release.yml` publishes to npm if the `package.json` version is not on npm yet, then creates the `v<version>` tag and GitHub release. A PR that bumps the version ships when it merges. One that leaves the version alone ships nothing, unless that version is still unpublished because an earlier release failed; then the next push to `main` publishes it.
