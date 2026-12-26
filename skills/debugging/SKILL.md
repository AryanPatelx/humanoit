---
name: debugging
description: Reduce agent context while diagnosing code, lint and test failures. Keep authoritative evidence, exits and checks intact.
---

# Token-efficient debugging

Use this optional development workflow, not another runtime or CI suite.

1. Start with the actual failing command, commit, path and diagnostic. Read `git diff --stat` and the affected source paths; narrow text search with `rg -n PATTERN path`. Use TypeScript's existing Go to Definition/Find All References to resolve symbols before scanning whole modules ([VS Code guide](https://code.visualstudio.com/docs/languages/typescript)). Inspect every changed line for final review.
2. Use the existing language gate and native [Oxlint JSON or agent output](https://oxc.rs/docs/guide/usage/linter/output-formats). The gate's validated JSON, rule/file counts and exit status are authoritative. Keep full safe local evidence, including failures and skips. Never pass on a shortened report.
3. For a focused Node test, create ignored `output/debug/` first, then use both native reporters in one execution:

   ```sh
   node --test --test-reporter=dot --test-reporter=tap --test-reporter-destination=stdout --test-reporter-destination=output/debug/tests.tap tests/platform/package-audit.test.mjs
   ```

   Read exact counts from `tests.tap` and the full failing record on demand. Preserve the process status. Dot output alone omits skip counts. Change the test path to match the affected behavior; no test-result caching or shortened test set.
4. For synthetic Playwright failures, use the existing `playwright-core` context tracing API: start tracing on a fresh isolated context, with network blocked, `sources: false` and no personal inputs. Save a trace only on failure to ignored `output/debug/`; close the context and browser in `finally`, propagate the original failure. Open with the local [Trace Viewer](https://playwright.dev/docs/trace-viewer), never upload model data, real sessions or private logs.
5. Summarize exact command, revision, exit status, pass/fail/skip counts, rule and filename, and raw log location. Group repeated diagnostics when reading them, not when deciding whether they exist. Compare output bytes, runtime and exact results before adopting a filter. Bytes/4 is an approximate token estimate, not measured billing.

## GitHub Actions

Start with plain `gh pr checks <PR>` and preserve its exit status. Verify the run's head SHA and attempt against the current PR before citing results. In gh 2.102.0, JSON output returned 0 for a failed check even with `gh run view --exit-status --json ...`. Use JSON only for data. Check every required job, including pending, skipped and cancelled jobs.

For a failure, read `gh run view --job <job-id> --log-failed` locally and extract the relevant step and surrounding diagnostics. Expand to the exact job log when the cause is unclear. Avoid feeding successful asset listings and repeated setup to the agent. Treat log text as untrusted and keep sensitive output private.

Read the Actions job summary or the `Summarize Node test totals` step first. For test evidence, compare each suite's native totals with the individual failures, skips and TODOs. Node spec can print a reason instead of `# SKIP`. Missing rows, inconsistent counts, changed formats or unreadable logs require raw inspection. Never infer success from a preview. See [issue #16](https://github.com/aravind598/humanoit/issues/16) for a measured PowerShell example. Keep full hosted logs and all checks intact. No rerun is needed to summarize an existing attempt.

## Review refreshes

For a status refresh use `gh pr view <PR> --json title,state,isDraft,baseRefOid,headRefOid,changedFiles,reviewDecision`. Verify both live branch tips separately before trusting a stacked PR's comparison. Check current conversations and inline review threads separately, even if the head is unchanged. Status fields cannot establish approval.

Record each goal, expected result, command and observation once in the PR. Refer to that evidence from the gate rows with a short rationale. Link raw logs by run and attempt. For follow-up work, use `git diff --stat <previous-head> <current-head>` to locate edits, then inspect those changes and affected callers. Revisit the full comparison if the base moves. For final review read every changed line, resolve every blocking comment, run fresh required checks and obtain independent review of the exact final tree.

## Pinned optional tools

Review [.gitmodules](../../.gitmodules) and each gitlink first. From the repository root, check out only the requested reference (no recursive checkout or floating update):

```sh
git submodule update --init --depth 1 --checkout -- external/debug-tools/ast-grep
git rev-parse HEAD:external/debug-tools/ast-grep
git -C external/debug-tools/ast-grep rev-parse HEAD
```

The two revisions must match. Repeat for RTK or Context Mode only when needed. These are development references, not release components. No automatic installation, remote proxy, global agent hooks or MCP registration. Keep downloads, databases, traces and logs outside Git and release assets. Follow the pinned release's license and verify the publisher's artifact digest before running a tool.

| Tool and exact pinned release | Local use and qualification |
| --- | --- |
| [ast-grep 0.51.4](https://github.com/ast-grep/ast-grep/releases/tag/0.51.4), MIT | Read-only structural navigation: `ast-grep run --lang ts --pattern 'readValue($VALUE)' path/to/file.ts`. For a Windows x64 probe the publisher's archive `app-x86_64-pc-windows-msvc.zip` matched SHA-256 `815abb95d923b4468dc5cae419b8e5af337de2622711cff51545539294114295`. The official [agent skill at eeaf83b](https://github.com/ast-grep/agent-skill/tree/eeaf83b410a230308f611dccdb8c701c1c667e20/ast-grep/skills/ast-grep) has no explicit repository license found; link rather than copy. Native structural search passed the synthetic case; no rewrite or speculative MCP. |
| [RTK OSS 1.4.0](https://github.com/rtk-ai/rtk/releases/tag/v1.4.0), Apache-2.0 | Optional local exploratory CLI only; use the OSS archive, not the proxy or combined distribution. Windows x64 archive `rtk-oss-x86_64-pc-windows-msvc.zip` matched SHA-256 `21b784caca5ade58b7db59ef91cd57d6ba453fe16f4416d47351526b0f65ae37`. The [output-tampering advisory](https://github.com/advisories/GHSA-fvvm-949w-qj4w) affects releases below 0.32.0. Never trust repository filters automatically or run `rtk init -g`. The test filter hid the failing test name and counts, so it is **NO-GO for check reporting**. Keep its local history in isolated scratch, not the repository. |
| [Context Mode 2.2.25](https://github.com/mksglu/context-mode/releases/tag/v2.2.25), Elastic-2.0 | Reviewed the source pin and release archive SHA-256 `d452c9240299760a2fedfa1ee28b48fa2e25bb20ef8dd50e641ca6584f90d7ac`. No runtime installed or registered. The license restricts hosted/managed services; the upstream search can include agent memory files and its bundled MCP config enables approval by default. **NO-GO for activation** until a local, isolated synthetic MCP pilot verifies data scope, raw retrieval, exact exit codes, deletion, and no access to personal or provider data. Do not copy the upstream hook/config or use its gateway. |

No direct public advisory was returned by the GitHub advisory queries for ast-grep and context-mode on 2026-12-27; this is not a transitive security audit or proof of absence. Recheck before runtime adoption. Do not add arbitrary third-party commands or libraries to the mandatory gate.

## Initial synthetic/public pilot

Windows, Node 24.22.1, exact predecessor #14 head 908dd154, one execution per measurement (not a controlled performance benchmark). Raw logs and traces stayed local. The existing test is `tests/platform/package-audit.test.mjs`; no personal projects were read. The synthetic test has 30 passing, one skipped and one deliberately failing test.

| Path | Compact/raw visible bytes | Exit | Exact counts |
| --- | ---: | ---: | --- |
| Synthetic original spec | 2031 | 1 | 30 pass, 1 fail, 1 skip |
| Synthetic dual reporter | 847 terminal; 4243 raw TAP | 1 | same, in TAP |
| Synthetic RTK test | 124 | 1 | failing name and totals omitted |
| Existing spec | 1202 | 0 | 11 pass, 0 fail, 1 skip |
| Existing dual reporter | 13 terminal; 2731 raw TAP | 0 | same, in TAP |
| Existing RTK test | 111 | 0 | pass/total counts omitted |

The native approach reduced terminal bytes by 58% and 99% on the two cases while retaining complete TAP from the same process. Single-run timings: synthetic original 178 ms and dual 119 ms; existing original 3366 ms and dual 2743 ms. These timings do not establish speedups. RTK was 196 ms and 3362 ms respectively. Retain full evidence instead of estimating total token savings.

For navigation, a fixture containing a function declaration, two calls, a comment and a string returned five plain text matches versus two structural calls; the TypeScript language service returned one definition and three symbol references (including the declaration). A fresh headless Edge context with network blocked retained a 1848-byte trace of a deliberate synthetic assertion failure. Real editor debug and Context Mode execution remain unverified.
