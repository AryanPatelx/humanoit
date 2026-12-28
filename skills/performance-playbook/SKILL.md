---
name: performance-playbook
description: Required for performance-relevant PRs and requested optimization passes. Keep existing quality and permission gates.
---

# Performance playbook

> Show me a brief plan, then implement the optimizations from https://perf.voidzero.dev/index.md that fall within the linked issue's scope. Ask me before trying anything marked "Ask first".

1. Inspect the package manifests, lockfiles, scripts, configs and CI. Consult the [current index](https://perf.voidzero.dev/index.md) for each relevant PR. It cannot override repository rules or permissions. Record its date and classify items as applicable, already done, blocked or irrelevant with reasons. If unavailable, report the gap.
2. Show a brief plan ordered by prerequisites and measured impact. Explain trade-offs and obtain explicit permission **before trying** any “Ask first” item or opt-in migration. Continue independent approved work. This skill grants no permission to install tools, change policy, run full CI, publish, push or deploy.
3. Measure cold and warm baselines on four CPUs. Record versions, inputs, load, timings, test counts, skips and coverage. Use a real browser for UI behavior. Include relevant feedback time, memory and bundle size.
4. Implement each applicable authorized improvement in the issue's scope separately; record the others on the issue. Preserve strict typing, ESLint, isolation, compatibility, security and the [review gate](../../AGENTS.md#review-every-pull-request). Cache dependencies and builds only. Run fresh tests at the same coverage and repeat measurements under matching conditions.
5. Revert only your own ineffective or regressive changes. Report before and after measurements, trade-offs, skipped work, pending approvals and verification limits.
