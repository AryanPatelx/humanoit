<!-- Confirm the target repository and base branch. This fork reviews changes against main. Upstream uses dev for submissions. -->

## What changed and why?

<!-- Link the issue if there is one. For visible changes, include a screenshot you can share. -->

## How did you test it?

<!-- List commands, browser checks and any checks you skipped. Note required local packages. -->

## Assets and compatibility

<!-- Mention changes to saved projects, exports or dependencies. Link sources and licenses for new third-party material. Keep private files and restricted assets out of this PR. Remove this section if it doesn't apply. -->

## Review gate

Record **GO / NO-GO** with evidence for each item. Explain any N/A. Give the overall decision and rationale after independent review.

1. **Value** — Which user task improves? Compare doing nothing, benefit, code size, dependencies and upkeep.
2. **Criteria** — Map each acceptance criterion to results. Where can this design be reused today without speculative machinery?
3. **Reuse** — Record the required Nanolize/Ponytail audit, affected callers and evidence for removals. What exists, why is the change necessary and what can be simplified safely?
4. **Isolation** — List each upstream edit, why needed, its stable interface and how to remove or rebase it. Note optional flags and fallback. Show native UI reuse, accessibility and browser evidence. Justify any separate window or new UI framework.
5. **Proof** — Give focused positive, malformed input, error and regression results, skips and limitations. Are public contracts, units, invariants and failure paths documented where needed?
6. **Fit** — Show adjacent code, the language standard and a maintained example. Record lint, format, type and build results, inherited issues and the exact scope, reason and reviewer approval for any legacy exception.
7. **Cost** — Compare relevant timings, memory or complexity with the original path. Report applicable playbook items, measured results and skip reasons. Explain any parallel implementation.
8. **Integrity** — Audit the final diff, controls and entry points. Give a short example of tracing the change and reproducing tests without chat context. Link each user inline comment to its verified resolution. Record settings as old → new → reason and approval, or give evidence of no drift. Check saved data, permissions, undo and export. Record base, head, combined tree and independent reviewer. Repeat tests and review if either parent moves. Verify the fetched merge tree matches.
9. **Strong typing** — Are input, return and error contracts precise? Show strict boundary validation and typed contract tests. Verify no new `any`, unchecked casts, moved debt or suppressions.

See [compatibility checks](../docs/fork-compatibility.md).
