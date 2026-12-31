---
updated: 2026-12-30
---

# Research index

Research findings, source studies, and benchmark results that inform Omux's design. Current
product behavior lives under [`docs/product/`](../product/); module architecture lives under
[`docs/architecture/`](../architecture/); historical rewrite planning lives under
[`docs/sprint/26.12.22 refactor2/`](<../sprint/26.12.22 refactor2/>).

## Current findings

| Topic | Report | Notes |
| --- | --- | --- |
| Testing philosophy | [Testing philosophy](testing-philosophy.md) | Portable thesis and operating principles from testing literature |
| Obsidian host API usage | [Obsidian API support](obsidian-api-support.md) | Public vs undocumented APIs used by `src/host/`; runtime guards and known limits |
| Workspace switch animations | [Workspace switch animations](workspace-switch-animations.md) | Read-only source study of Obsidian tab/stacked-tab animations, WAAPI, smooth scroll, transitions, and candidate approaches |
| Workspace switch strategies | [Workspace switch strategies](workspace-switch-strategies.md) | Harness comparison of transition suppression, instant stacked scroll, header WAAPI finishing, and full-layout rebuild control; outcome drove `src/host/switch-motion.ts` |
| Sidebar switch strategies | [Sidebar switch strategies and sidedock animation findings](sidebar-switch-strategies.md) | Occurrence leaf reuse, changed-side no-op, conditional resize/save, minimal reconcile guards, high-volume/injected-failure stress, and desktop sidedock WAAPI suppression |
| Sidebar compatibility targets | [Obsidian sidebar plugin compatibility targets](sidebar-plugin-targets.md) | Tiered plugin list chosen from web/repo survey; prioritizes complex sidebar, split, focus, and layout plugins |
| Sidebar plugin source study | [Obsidian sidebar-plugin source study](sidebar-plugin-source-study.md) | Static source review of 26 third-party plugins; pre-rewrite Omux comparisons are historical, third-party patterns remain useful |
| Notebook Navigator internals | [Notebook Navigator: internal state, mount cost, and restore/reveal behavior](notebook-navigator-internal-state.md) | Third-party sidebar plugin state, expensive remount path, focus/reveal behavior, and restoration constraints |
| Vim Motions devops | [Vim Motions devops, testing, and agent-tooling reference](vim-motions-devops.md) | Reference comparison for test gates, E2E harnesses, negative controls, flake policy, docs, CI, and agent workflow |

## Comparable plugin source studies

The reports under [`docs/research/similar-plugins/`](similar-plugins/README.md) compare ten
workspace, sidebar, and navigation plugins. Their checkouts live outside the repo under ignored
`ref/` and are not required to build Omux.

## Harnesses and implementation records

- Workspace strategy harness (CLI, fixtures, metrics, artifact schema): [`tests/bench/workspace-switch/README.md`](../../tests/bench/workspace-switch/README.md)
- Sidebar strategy/stress harness: [`tests/bench/sidebar-switch/`](../../tests/bench/sidebar-switch/) (see findings above)
- Main E2E/fault/stress commands and verification rules: [Development and testing](../architecture/development.md)
- Implemented switch performance decisions: [Performance record](<../sprint/26.12.22 refactor2/rewrite/performance.md>)
- Rewrite specification and rationale (historical implementation record): [`docs/sprint/26.12.22 refactor2/rewrite/`](<../sprint/26.12.22 refactor2/rewrite/README.md>)

## Research capture rules

- Land findings in `docs/research/` (or `docs/research/similar-plugins/` for comparable plugin source
  reports) before a research task is complete. Do not leave conclusions only in chat, subagent
  transcripts, or ignored `artifacts/` files.
- Record the question, sources/versions, fixture/method commands (or harness link), evidence with
  numbers, decision/outcome, and limitations. Harness mechanics and CLI docs stay with the harness;
  findings stay here.
- Mark pre-rewrite studies as historical and link current host/product docs when implementation has
  moved. Research subagents should write or hand back findings in this form for the owner to land.
