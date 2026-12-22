# Development and testing

## Commands

```sh
bun run build        # bun run check + bundle main.ts -> main.js
bun run verify:fast  # check + build + bun test
bun run test:sidebar # isolated headless sidebar verifier
bun run verify       # fast checks + sidebar verifier + headless E2E
```

`bun run test:e2e` runs isolated headless Obsidian suites against a temporary vault. `bun run install:vault [vault]` copies the built plugin into `$VAULT/.obsidian/plugins/omux/` and enables it.

## Working constraints

- Drive and verify Obsidian through the Obsidian CLI; keep runs headless and isolated.
- Use a temporary `--user-data-dir`, `HOME`, and `XDG_RUNTIME_DIR`. Never touch the user's running Obsidian or vault.
- The mock harness is for fast non-UI checks; `dev:cdp` is test-only for keyboard events in E2E.
- Keep Obsidian-specific private access in host modules; do not add direct workspace-internal calls to managers or UI code.
- Add new tests under `tests/<area>/` rather than adding to an existing monolith.

## Test layout

```text
tests/
  support/       shared Obsidian launch, CLI, eval, reporting, and wait helpers
  unit/          mocked-Obsidian checks split by core concern
  sidebar/       isolated headless sidebar verifier and suites
  e2e/           isolated headless product-area suites
```

- `tests/unit/` loads the built `main.js` through a mocked `obsidian` module and checks pure helpers, schemas, planner behavior, command registration, keybinds, and `CycleQueue`.
- `tests/sidebar/` launches an isolated headless Obsidian vault with synthetic sidebar views and verifies model/DOM parity, state transitions, focus, fault injection, and rollback.
- `tests/e2e/` launches an isolated headless Obsidian vault and runs product-area suites: boot, workspaces, sidebar, picker, HUD, and mobile.
- `tests/support/` owns process launch, CLI access, temp vault/profile/runtime isolation, evaluation, and reporting.

## Why tests are layered

- **Static check** catches type and module-boundary errors.
- **Unit tests** cover pure logic without Obsidian's runtime: schema migration, comparison/capture policies, planning, keybinds, command registration, and queue semantics.
- **Sidebar verifier** covers live Obsidian layout mutation, DOM/header/container parity, focus, open-state autosave, native sidebar events, persistence rollback, and capability presence.
- **E2E suites** cover user-facing commands, status bar, picker modes, HUD geometry, global search routing, startup/first-install/corrupt-data recovery, restart/disable-enable, and mobile emulation.
- **Real-plugin compatibility** can be checked by copying a plugin set read-only into a temporary vault; the target list is in [Sidebar plugin compatibility targets](../research/sidebar-plugin-targets.md).

## Non-obvious invariants

- `getLayout()` is model serialization only. Tests must also inspect visible headers, leaf containers, order, active classes, visibility, open state, and focus.
- The sidebar verifier compares the live model against the target preset using the same explicit comparison policy as production, not string equality.
- Open state is checked after reconciliation because empty sidedocks can collapse as a side effect of layout mutation.
- Fault injection is part of the suite: apply failure, persistence failure, overlapping selects, and failed cycling must restore live/store state and retract the HUD.
- Mock tests consume the built `main.js`; run the build before unit tests.

## Limits

- `bun test` executes top-level assertion files; assertion failures exit nonzero, although Bun reports zero registered tests.
- Capability probing verifies API presence, not future Obsidian behavioral compatibility.
- Headless Electron can occasionally fail on CDP/GPU startup; rerun before treating as a product failure.
