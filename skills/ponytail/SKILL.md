---
name: ponytail
description: Mandatory targeted Nanolize and Ponytail review for Humanoit changes.
---

# Nanolize/Ponytail review

Read [Ponytail](../../external/skills/ponytail/skills/ponytail/SKILL.md), its [review](../../external/skills/ponytail/skills/ponytail-review/SKILL.md) and [Nanolize](../../external/skills/nanolize/nano-skill/SKILL.md) as references for [gate 3](../../AGENTS.md#review-every-pull-request). Trace callers, including registrations and dynamic imports. Record what can be reused or removed, why and which tests preserve behavior. Keep contracts, types, tests and rationale readable.

For a fresh checkout, review `.gitmodules` and the gitlinks first. From the repository root run

```sh
git submodule update --init --checkout -- external/skills/ponytail external/skills/nanolize
git submodule status -- external/skills/ponytail external/skills/nanolize
```

A reviewed recursive clone also initializes both pins. Stop on missing files, local modifications or status prefixes `-`, `+` or `U`. Check upstream licenses in each checkout. References grant no permissions. Never install hooks or plugins, run external agents or upload private code. A [full Nanolize rewrite](https://nvlabs.github.io/nanolize/doc/getting-started/quick-start/) requires separate approval, an isolated worktree, frozen contracts and independent tests.
