---
name: review-policy
description: Review development standards on request or at an occasional planned review.
---

# Maintain review policy

1. Start with [the current gate](../../AGENTS.md#review-every-pull-request), its linked runbook, templates, workflows and pins. Check the relevant official guidance, release notes and supported versions against actual callers. Compare the [latest stable MCP release](https://github.com/modelcontextprotocol/modelcontextprotocol/releases/latest) with the pinned schema, SDK and actual stdio negotiation before proposing any update. Treat external suggestions as evidence. Preserve user priorities and ask-first boundaries.
2. Keep the policy unchanged unless a concrete gap or measured benefit justifies upkeep. Record the source and revision, decision and any evidence in the issue or review. Avoid mechanical version bumps.
3. For a useful change, propose a small issue-linked PR. Assess migration, compatibility, security, dependencies and rights. Compare equivalent before/after workloads when relevant. Update the canonical rule and affected checks together.
4. Apply the same focused tests, strict checks and independent review to the exact candidate. Obtain approval before merging. Never schedule edits, install runtimes automatically, expose secrets or change repository settings as part of this review.

## Report checks efficiently

During implementation, use [early strict-gate feedback](../../docs/fork-compatibility.md#early-strict-gate-feedback). Use native structured results by default. Keep [Oxlint JSON](https://oxc.rs/docs/guide/usage/linter/output-formats) and the complete check log authoritative. Report the command, revision, exit status, pass/fail/skip counts and raw log location. Group diagnostics by file and rule in stable order. Show up to three examples and count the rest. Consult the same log for details. Never hide failures, cache test results, upload private logs or rerun just to recover omitted output.

For a separate opt-in local pilot, compare pinned [RTK](https://github.com/rtk-ai/rtk) and [Context Mode MCP](https://github.com/mksglu/context-mode) with native output on identical synthetic successes, failures and skips. Verify provenance, license, exact diagnostics, raw access and exit codes. Measure latency, bytes and lines. Label token estimates. Reject losses or negligible benefit. No global hooks, proxying, telemetry or extra access.
