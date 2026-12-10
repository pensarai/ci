# REVIEW.md

How to review a pull request in this repo, for people and for review agents. Claude Code Review, Devin Review and CodeRabbit read this file directly. Codex reaches it through the [Review guidelines](AGENTS.md#review-guidelines) section of `AGENTS.md`.

This file says what to look for and how to report it. The rules themselves live in [`AGENTS.md`](AGENTS.md) and the topic files in [`docs/agents/`](docs/agents/). Hold the change to those rules, and link the rule in a finding instead of restating it here.

## What to report

- **Report only what the change introduces.** A defect in code the PR did not touch is out of scope. The exception is new code that makes an old defect reachable, depends on it, or ignores an existing contract. Then report it against the new line and name the old behavior it exposes.
- **Say how sure you are.** Mark a finding _verified_ when you traced both the defect and the path that triggers it. Mark it _theoretical_ when you did not.
- **Don't repeat the PR discussion.** Skip a finding already raised, fixed or declined in a thread, including resolved threads. Raise it again only with new evidence or when the fix does not cover it.
- **Skip what CI already enforces.** `tsc` (`npm run build`), `npm run check`, zizmor, the dependency pin check, the osv gate and `check:osv-config` all fail the build on their own. Spend the review on what no check can see: intent, secrets, failure paths, what ships to users and missing tests.
- **No praise and no summary of the diff.**

## Severity

| Level | Meaning                                                                                                                                                                                                   |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1    | Must fix before merge. The change breaks its own core guarantee, opens a security hole, exposes a secret (the npm publish credentials, a user's `PENSAR_API_KEY`), loses or corrupts data, or crashes on a normal path. |
| P2    | A real bug whose trigger is an edge case, a failure path or a race, or whose impact is limited.                                                                                                           |
| P3    | A broken repo convention, unclear UX, a missing test for a minor path, or a cleanup.                                                                                                                      |

A severity label doesn't change with how likely the code is to run today, and that includes code behind a feature flag.

## Code behind a feature flag

This repo has no feature-flag system today. These rules apply to any gate a PR adds to ship behavior off by default.

**Review flag-gated code to the same depth as code that ships on.** A PR that adds or changes behavior behind a default-off flag is the only review that code gets. Nobody reviews it again when the flag is turned on, so turning it on should need no further review.

- **Review the flag-on path as if it were live for every user.** Hold it to every check below. "It's behind a flag" never lowers a finding's severity or makes it a follow-up.
- **Check the flag-off path too.** With the flag off, behavior must match the trunk exactly, including what the CLI sends and prints. A flag that changes a shared code path changes it for everyone.
- **Check the gate itself.** The flag is read in one place, not re-checked in different shapes at each call site, and its default fits what it controls.
- **Tests cover the flag-on path.** A test suite that only runs the flag's default doesn't test the new behavior. Ask for tests that run with the flag on, and for one that shows the flag-off path is unchanged when the change touches shared code.
- **Flag "before enabling" debt.** A TODO, a "fine for now", a stub or a missing piece the code needs before the flag can go on is a finding. Ask the author to finish it in the PR or to name it in the PR body as a blocker for turning the flag on.
- **Review a flip as a launch.** A PR that changes a flag's default or removes the flag puts every PR that built the gated path in front of all users. Check that those PRs had tests for the flag-on path and that no "before enabling" blockers are still open. Say so in the review if you could not check.

## What to check

Open the topic file for each area the diff touches ([by topic and by path](AGENTS.md#topic-files)) and hold the change to it. The checks below are the ones no CI check catches.

**This repo is public**

- While a security finding is open, its advisory, package or path appears in no issue, PR, commit message or log. A PR that fixes or accepts it is the first place it is named ([daily scan](docs/agents/dependencies.md#advisories-in-what-is-already-merged--the-daily-scan)).
- The osv gate and the daily scan keep running redacted (`--redact`, `redact: true`).

**Workflows** ([GitHub Actions](docs/agents/github-actions.md#github-actions--pinned-to-a-commit-sha))

- A newly pinned action or tool release has been out for at least 7 days, and a new third-party action does something `gh` or a few lines of shell could not.
- Each write, `id-token` or non-`contents` permission carries a comment saying what needs it, and the job uses it.
- A new zizmor ignore or disabled audit says why the finding is safe. One added only to get the check green is a finding.
- A workflow where every event must run (release, publish) uses a `concurrency` group with `queue: max`.

**Dependencies** ([dependencies](docs/agents/dependencies.md))

- No hand-bumped version in a feature PR ([Renovate](docs/agents/dependencies.md#upgrades--renovate)). The `package-lock.json` diff changes only the named packages and what they pull in.
- A new dependency is justified: a few lines of our own code would not do, it is maintained and widely used, and any install script is accounted for. Every entry in `dependencies` ships to users of this published package.
- A Renovate config change does not shorten or bypass the release-age wait or turn on auto-merge, and a rule other repositories would need goes in the shared preset instead.
- A new pinned version or download has a `# renovate:` comment Renovate can match, and a hand-bumped checksum moves with its version.
- An `osv-scanner.toml` exception names its category, and its reason and dates are true; a `[[PackageOverrides]]` ignore is only for `offensive-tool` or `build-tool` ([osv gate](docs/agents/dependencies.md#vulnerable-dependencies--the-osv-gate)).
- `scripts/osv-gate.ts`, `scripts/osv.ts`, `scripts/security-findings.ts` and their tests stay console's copies, apart from `GATED_LOCKFILES`: a logic change lands in console first.

**Releases** ([releases](AGENTS.md#releases))

- A PR that changes `version` in `package.json` publishes to npm when it merges. `README.md` and `examples/` ship in the package too, so they describe the CLI as this PR leaves it.

## Reporting

One comment per finding, anchored on a line the PR changed:

```markdown
**P1 · verified: <the defect, as one claim>.** <Why it happens, naming the code.> <The trigger, in one sentence.>

Fix: <one line>.
```

When the diff is clean, say so in one line. Don't invent findings.
