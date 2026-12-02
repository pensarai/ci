# AGENTS.md

Instructions for coding agents working in this repo. `CLAUDE.md` is a symlink to this file, so add a rule here once.

What the repo does and how to run it are in [`README.md`](README.md).

## Repo contract

The facts shared skills and agents read to work in this repo.

| Key        | Value                                                                                                                                                                                                                               |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Trunk      | `main`, the default branch                                                                                                                                                                                                          |
| Bootstrap  | `npm ci` (Node 18 or later)                                                                                                                                                                                                         |
| Validation | As in CI: `npm run build`, `npm run check`, `npm run check:dependency-pins`, `node --test scripts/*.test.mjs`, `node dist/bin/index.js --help`; also `zizmor --pedantic .` and, after `git fetch`, `npm run check:osv-gate` (below) |
| Issues     | GitHub issues in `pensarai/ci`                                                                                                                                                                                                      |

## Layout

- `src/bin/index.ts`: the `pensar` CLI (commander). `src/lib/ci.ts`: the Pensar API client it calls. `src/lib/gitlab.ts`: maps GitLab CI variables to that client.
- `src/test/baseSha.ts`: what `npm run check` runs, against the built `dist/`, so build first.
- `scripts/`: the dependency pin check and the osv gate, each with a `node --test` file beside it.
- `examples/`: CI workflows for users; shipped in the npm package, as is `README.md`.
- `.github/workflows/`: `ci.yml` (the checks on every PR) and `release.yml`.
- `.github/renovate.json5`: this repository's Renovate config (below).

## Releases

On every push to `main`, `release.yml` publishes to npm if the `package.json` version is not on npm yet, then creates the `v<version>` tag and GitHub release. A PR that bumps the version ships when it merges. One that leaves the version alone ships nothing, unless that version is still unpublished because an earlier release failed; then the next push to `main` publishes it.

## GitHub Actions — pinned to a commit SHA

A tag such as `@v4` can be repointed by whoever controls the action's repository, and the next run then executes their code with this repository's npm publish credentials. So nothing a workflow runs is referenced by a movable name. The `zizmor` job in `.github/workflows/ci.yml` enforces this on every PR (config: `.github/zizmor.yml`).

- **Actions are pinned to a full commit SHA with the full version in a comment**: `uses: owner/repo@<40-character SHA> # v4.2.2`. This includes GitHub's own `actions/*`. The comment must be the release the SHA belongs to (`# v4` is rejected); upgrade tooling and the advisory check read the version from it.
- **Container images** (`container:`, `services.*.image`, `docker://`) carry a digest: `name:tag@sha256:<digest>`.
- **Find the SHA from the release tag**: `gh api repos/<owner>/<repo>/git/ref/tags/<tag> --jq .object`. When `.type` is `tag`, follow it with `gh api repos/<owner>/<repo>/git/tags/<sha> --jq .object.sha`. Pin a release that has been out for at least 7 days.
- **Reach for `gh` or a few lines of shell before adding a third-party action.** Every action is code that runs with the job's token.
- **Check locally** with `zizmor --pedantic .` (`brew install zizmor`). Set `GH_TOKEN` to include the checks that need the GitHub API.
- **Permissions start empty.** Every workflow sets `permissions: {}`, and each job lists only what it uses. Each write, `id-token` or non-`contents` grant carries a comment saying what needs it: `contents: write # creates the release and its tag`.
- **Expressions never go inside a script.** Pass `${{ … }}` values to `run:` steps through `env:` and quote them (`"$VERSION"`). Default variables like `$GITHUB_EVENT_NAME` and `$GITHUB_SHA` are already in the environment.
- **Checkouts set `persist-credentials: false`** unless a later step runs git against the remote. Prefer `gh api` or `gh release` for tags and releases, which need no saved credential.
- **CI workflows set a `concurrency` group** that cancels superseded PR runs. A workflow where every event must run (a release, a publish, an event handler) uses a shared group with `queue: max`, so runs go one at a time and none is dropped. Without `queue: max` a group keeps only one pending run and cancels the older one, so `cancel-in-progress: false` alone is not a queue.
- **Never disable an audit or add an ignore to get a check green.** Each ignore in `.github/zizmor.yml` or inline `# zizmor: ignore[...]` comment says why the finding is safe. A new one needs the same, and a review. Otherwise fix the finding, or ask.

## Dependencies — exact versions

`package-lock.json` pins what CI installs. `package.json` pins what we ask for: every version is exact, so a version only changes when a diff says so. A range such as `^1.2.3` lets `npm install <pkg>`, `npm update` or a regenerated lockfile pull a release nobody chose, and a compromised release arrives the same way. `node scripts/check-dependency-pins.mjs` enforces this in CI.

- **Versions are exact**: `"left-pad": "1.3.0"`, never `^`, `~`, `*`, `latest` or a tag. This covers `dependencies`, `devDependencies`, `optionalDependencies` and `overrides`. `npm install <pkg>` writes an exact version because `.npmrc` sets `save-exact=true`; do not remove that setting. If this repository gains npm workspaces, one workspace package depends on another by exact version too; npm has no `workspace:` protocol.
- **`peerDependencies` stay ranges.** They describe what a consumer may bring, not what we install.
- **This package is published.** Everyone who installs it gets its `dependencies` at exactly these versions, so keep them few, and ship a release when one of them needs a security fix.
- **To change a version**, edit it (or `npm install <pkg>@<version>`), run `npm install`, and read the `package-lock.json` diff: it should show that package and what it pulled in, nothing else.
- **Before adding a dependency**, check that a few lines of our own code would not do, that the package is maintained and widely used, and whether it runs an install script.
- **Run tools from the lockfile**: after `npm ci`, `npx <tool>` runs the installed, pinned version of a package we depend on. If the package is not installed, `npx` downloads whatever version is current, so install first or name the version (`npx <tool>@<version>`). Do not `npx` a package that is not in `package-lock.json`.

## Upgrades — Renovate

The Renovate bot opens a PR for every pin it can update: `package.json` and `package-lock.json` (including `overrides`, and lockfile maintenance for transitive dependencies), action SHAs and their version comments, `node-version` inputs, and the tool versions and checksums under a `# renovate:` comment in `.github/workflows/`. Its config is in two places, each with the reason for every rule beside it:

- **The shared preset, [`pensarai/renovate-config`](https://github.com/pensarai/renovate-config) (`default.json5`), is the policy for every Pensar repository**: the release-age wait, no auto-merge, exact pins and digests, security fixes, lockfile maintenance, the dependency dashboard, the shared groups, and the managers for `# renovate:` comments. **Change policy there, in a PR to that repository**: a change there changes upgrades in every repository as soon as it merges.
- **[`.github/renovate.json5`](.github/renovate.json5) is this repository's own.** It extends the preset as `github>pensarai/renovate-config:default.json5` (the `:default.json5` suffix is required) and adds only what is specific to this repository. A rule another repository would need goes in the preset, not here.

An upgrade is a reviewed change of its own, and every merged upgrade of a `dependencies` entry ships to users in the next release:

- **Do not hand-bump a version inside a feature PR.** If a feature needs a newer release, land the upgrade first in its own PR (Renovate's, or a hand-written one held to the same release-age wait), then build on it.
- **The release-age wait**: no branch or PR exists until a release is 7 days old, 14 for a major. Security fixes (`vulnerabilityAlerts`) skip the wait and open at once. Do not shorten or bypass the wait (`minimumReleaseAge`, `internalChecksFilter`, a package rule, or ticking a pending update on the dependency dashboard issue) without asking.
- **Nothing auto-merges.** A human reviews and merges every bot PR, security fixes included. Do not set `automerge` or merge a bot PR yourself.
- **Reviewing a bot PR**: read the release notes it links for breaking changes, and the `package-lock.json` diff (only the named packages and what they pull in). Check that CI, including `vulnerable-dependencies`, is green. A grouped PR is reviewed and merged whole; to hold one package back, say so on the PR or the dashboard rather than editing the bot's branch.
- **Not managed by Renovate, changed by hand**: the `node-version` matrix in `ci.yml` and `engines` in `package.json`, which state the Node versions this package supports (the preset disables `engines`), and the workflows in `examples/`, which are documentation for users.

**Adding a pinned version or download** that no built-in manager reads, put a `# renovate:` comment directly above it in a shape a preset manager matches, or Renovate never sees it, and keep the comment correct when you edit the lines under it:

- A tool in a workflow: `# renovate: datasource=github-release-attachments depName=<owner>/<repo>`, then `<TOOL>_VERSION:` and, for a download, `<TOOL>_SHA256:` on the next line, so the version and hash move together. The version is the exact release tag, `v` included, and the URL uses it as is. Not `github-releases`, whose digest is a commit, not the file's SHA-256.
- An action's `version:` input with no download: `# renovate: datasource=github-releases depName=<owner>/<repo>`, with `extractVersion=^v(?<version>.+)$` if the tag has a `v` the input does not. Not when the action installs only the versions it bundles, as `zizmorcore/zizmor-action` does: a bump past its bundle fails CI. Set such an input to `latest` with no comment, so the action's SHA pin, which Renovate updates, decides the version.

A pin that fits none of these gets a custom manager: in the shared preset if the shape could occur in any repository, in `.github/renovate.json5` if only this one has it. If no datasource can read it, it is bumped by hand: change the version and the checksum in one commit, take the hash from the vendor's published checksum where there is one, and confirm it by hashing the file yourself.

After changing `.github/renovate.json5` or a `# renovate:` comment, run `renovate-config-validator --strict --no-global .github/renovate.json5` from the `renovate/renovate` image, and check that a lookup dry run (`RENOVATE_PLATFORM=local`, `RENOVATE_DRY_RUN=lookup`) finds the pin. The dry run reads the preset from its `main`; to try a preset branch, add `#<branch>` to the `extends` entry in a scratch copy, never in a commit.

## Vulnerable dependencies — the osv gate

The `vulnerable-dependencies` CI job runs `scripts/osv-gate.mjs` on every PR. It scans `package-lock.json` and the merge base's copy together in one offline `osv-scanner` run, so both use the same exceptions and advisory database, and fails when the PR introduces a critical or high advisory (CVSS 7.0 and up) or any malware advisory, dev dependencies included. Dependabot alerts after a vulnerable version has merged; this gate checks every locked package, transitive ones included, before the PR can merge. Run it locally with `npm run check:osv-gate` (needs `osv-scanner` on your `PATH`).

- **Introduced means new to that package.** An advisory already on that package version at the base does not block, and neither does an affected version that replaces one the PR removed, so upgrading to a less vulnerable version passes. Adding a second affected version beside one already there blocks. Advisories already in the lockfile and the licenses of added packages appear in the job summary only. An introduced advisory with no score is a warning, unless it is malware, which always blocks.
- **The gate checks that `osv-scanner` read every package.** It reads the lockfile itself and fails when a registry package in the PR's copy is missing from the scanner's result, because a package the scanner never read is never checked for advisories. It counts each name and version once, and does not count workspace, link, file or Git entries, or Bun tarballs. A package that osv-scanner reports a `[[PackageOverrides]]` entry with `ignore = true` left out is excepted, so the scanner's own matching decides (a `group` filter matches nothing in a `bun.lock`, which has no dependency groups). A shortfall in the merge base's copy is a warning in the job summary only. A lockfile entry the gate cannot read also fails it: regenerate the lockfile with npm instead of editing it by hand.
- **A new lockfile is gated by adding it to the job.** Pass it with another `--lockfile` in `.github/workflows/ci.yml` and `package.json`. A lockfile the PR adds has no base, so every advisory in it counts as introduced.
- **Fix the dependency first**: upgrade, choose another package, or pin a patched transitive in `overrides`. A blocking advisory with no fixed version still blocks.
- **An exception is an `[[IgnoredVulns]]` entry in `osv-scanner.toml`** with the advisory `id` and a `reason` that says why it is safe here (not reachable, dev-only path, no fix and accepted). The gate fails on an entry without a reason, and on a `[[PackageOverrides]]` entry that sets `ignore` or `vulnerability.ignore` without one. `ignoreUntil` is optional. Write the file as those two tables with one-line `key = value` entries: the gate rejects top-level keys, inline tables, other tables, multi-line values and a key set twice in one entry (in any case) rather than guess what `osv-scanner` makes of them. Never add one just to get the check green; it is reviewed like any other change.
