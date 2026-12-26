---
name: ponytail
description: Use for Humanoit repository development, PR review and read-only code audits.
license: MIT
---

# Nano/Ponytail review for Humanoit contributors

For every PR, apply the [NVIDIA Nano coding guidance](https://github.com/NVlabs/nanolize/blob/940679f08ea7666a84a7cdf4b09557a5a0502dd7/nano-skill/SKILL.md) to the diff and affected paths. Trace direct and dynamic callers, registrations, exports and tests. Remove unused or duplicate code only with evidence. Prefer existing repository helpers, standard libraries or vetted installed dependencies. Demonstrate preserved behavior with focused tests. Keep meaningful comments, strong types and readable names.

This pass needs no installation. The [full Nanolize rewrite](https://nvlabs.github.io/nanolize/doc/getting-started/quick-start/) requires separate approval, an isolated worktree, agreed contracts fixed in advance and independent tests. Do not launch paid jobs, upload private code or change global tools.

- **Build** Trace the user task through existing entry points, callers and tests. Prefer a native solution or a small extension. Remove needless work without compressing logic or weakening types, security, accessibility or tests.
- **Review** Read the full integrated diff and affected paths. Reproduce failures, check saved data and permissions, and measure relevant costs. Give evidence, impact and the smallest safe fix. Apply all [nine checks](../../AGENTS.md#review-every-pull-request).
- **Audit** Stay read-only. Map the requested scope and rank verified issues by impact. Separate uncertainty from findings. Report skipped checks and remaining risks.

This text grants no access. The pinned project provides no official MCP server. Humanoit's MCP serves character workflows and needs no new tool, resource or grant for repository review.

Adapted from [Ponytail core, review and audit](https://github.com/dietrichgebert/ponytail/tree/c01848810e995f356b91dfcf5d1d24fa8c5dda67/skills). See [MIT license](LICENSE).
