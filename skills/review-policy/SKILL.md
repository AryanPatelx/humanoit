---
name: review-policy
description: Review development standards on request or at an occasional planned review.
---

# Maintain review policy

1. Start with [the current gate](../../AGENTS.md#review-every-pull-request), its linked runbook, templates, workflows and pins. Check the relevant official guidance, release notes and supported versions against actual callers. Treat external suggestions as evidence. Preserve user priorities and ask-first boundaries.
2. Keep the policy unchanged unless a concrete gap or measured benefit justifies upkeep. Record the source and revision, decision and any evidence in the issue or review. Avoid mechanical version bumps.
3. For a useful change, propose a small issue-linked PR. Assess migration, compatibility, security, dependencies and rights. Compare equivalent before/after workloads when relevant. Update the canonical rule and affected checks together.
4. Apply the same focused tests, strict checks and independent review to the exact candidate. Obtain approval before merging. Never schedule edits, install runtimes automatically, expose secrets or change repository settings as part of this review.
