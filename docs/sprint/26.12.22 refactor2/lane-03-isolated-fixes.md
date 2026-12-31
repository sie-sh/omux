---
updated: 2026-12-30
---

# Lane 03 — Isolated fixes (CycleQueue + focus guard service)

- Branch: `omos/isolated-fixes`
- Worktree: `.agent/worktrees/isolated-fixes`
- Base: main commit recorded in the dispatch message (includes this spec and AGENTS.md)
- Owned files: `src/core/cycle-queue.ts`, new `src/host/focus-guard.ts`, `tests/unit/cycle-queue.test.ts`, new `tests/unit/focus-guard.test.ts`
- Forbidden: every other file (especially `src/host/interop.ts`, `src/host/obsidian-host.ts`, `src/main.ts`, managers, docs, benchmark/fixture files)

## Read first

1. `src/core/cycle-queue.ts` and `tests/unit/cycle-queue.test.ts`.
2. `src/host/interop.ts` (`isExplicitFocus`, `installFocusGuard`, `cancelFocusGuard`, suppression semantics) as reference for the extracted service; do not edit it.
3. `docs/architecture/interop.md` and `docs/architecture/development.md` (fallback).

## Part A — CycleQueue correctness

Current bug: initial `cycle()` sets `cycling = true` and invokes `onPlanned` before entering `try/finally`. If a callback throws, `cycling` stays true forever; subsequent cycles never run the switch until plugin reload. Ensure all transitions set/clear internal flags safely while preserving existing coalescing/coalesce-to-latest behavior and failure handling.

Required:
- Keep public API and current order/coalescing tests passing; `runStep` return false/throw behavior still calls `onFailed` and stops queued steps as before.
- Any exception from `onPlanned` or `onFailed` must not leave `cycling`, `plannedTarget`, or `pending` stuck. Decide and document whether the caller's promise rejects; resetting state in `finally` is mandatory.
- Cover:
  1. initial `onPlanned` throws -> caller rejects (or explicit documented behavior), subsequent `cycle()` still runs.
  2. queued `onPlanned` throws while a cycle is in flight -> outer cycle still performs documented latest-target behavior and finishes; future cycles work.
  3. `onFailed` throws -> flags reset, next cycle works.
  4. existing coalescing and latest-pending tests remain green.
- Avoid swallowing callback errors silently unless you add a clear comment/contract and tests; no logging import needed.

## Part B — FocusGuardService extraction

Implement a standalone, unit-testable service in new `src/host/focus-guard.ts` (no `obsidian` import; structural interfaces only) that preserves the intended behavior of `WorkspaceInterop.installFocusGuard`:

```ts
export interface FocusGuardDocument {
  addEventListener(type: string, listener: (evt: unknown) => void, capture?: boolean): void;
  removeEventListener(type: string, listener: (evt: unknown) => void, capture?: boolean): void;
}
export interface FocusGuardWorkspace {
  leftSplit: unknown;
  rightSplit: unknown;
  setActiveLeaf: (...args: unknown[]) => unknown;
}
export interface FocusGuardLeaf {
  containerEl?: { ownerDocument?: FocusGuardDocument | null } | null;
  getRoot?: () => unknown;
}
export interface FocusGuardOptions {
  timeoutMs?: number; // default 800
  document?: FocusGuardDocument;
}
export class FocusGuardService {
  constructor(workspace: FocusGuardWorkspace, options?: FocusGuardOptions);
  install(mainLeaf: FocusGuardLeaf): void; // replaces any existing guard first
  cancel(): void;
  isActive(): boolean;
}
```

Behavior:
- `install` resolves document from `options.document ?? mainLeaf.containerEl?.ownerDocument`; if missing or `workspace.setActiveLeaf` is not a function, safely no-op (inactive).
- Wrap `workspace.setActiveLeaf`. When the target leaf’s root is `workspace.leftSplit` or `workspace.rightSplit` and focus is **not explicit**, suppress the call. Explicit focus means first arg object has `focus: true`, or first arg boolean with second arg `true` (preserve existing semantics).
- On explicit focus: cancel the guard, then call original.
- Guard cancels on document `pointerdown` and `keydown` capture listeners, and on timeout (`timeoutMs`), and when `cancel()`/a new `install()` is called.
- Cleanup clears timer, removes both listeners, and restores `workspace.setActiveLeaf` **only if it is still the wrapper installed by this guard**. Must be idempotent and safe if methods are missing/throw; never leave listeners/timer behind.
- Preserve `this` and arguments when calling original; return original’s result.
- No global side effects at import or construction. Tests must run in Bun without DOM using fake workspace/document.

## Tests required

- Extend `tests/unit/cycle-queue.test.ts` with the callback-throw and state-reset cases above.
- New `tests/unit/focus-guard.test.ts` with fake workspace/document/leaf and short timeouts:
  - suppresses sidebar `setActiveLeaf` while active; main leaf passes through;
  - explicit focus cancels guard and forwards;
  - pointerdown/keydown cancel; timeout cancels; idempotent cancel; install replaces old guard;
  - restores only its own wrapper (if `setActiveLeaf` changed externally, do not overwrite);
  - fallback document from leaf ownerDocument; no-op without document/setActiveLeaf;
  - preserves args/this and return value; no listeners/timers remain after cancel.
- No real timers longer than ~50ms in tests.

## Quality directives

- No new dependencies; no Obsidian runtime import; no changes to `interop.ts`.
- Keep the service plain and minimal; do not add singleton global state or hooks for features not specified.
- Avoid duplicated wrapper-identity logic; one cleanup path.

## Commands

```sh
bun run verify:fast
bun test tests/unit/cycle-queue.test.ts tests/unit/focus-guard.test.ts
git diff --stat main...HEAD
```

## Good work conditions

You know you did good work when:

- `bun run verify:fast` passes with all existing plus new tests.
- CycleQueue callback exceptions cannot wedge future cycles; tests prove rejection/reset/next-run behavior.
- FocusGuardService has complete install/cancel/cleanup semantics, restores only its own wrapper, and leaves no listeners/timers; all listed tests pass without DOM/Obsidian.
- Only the four owned paths changed; one focused commit on `omos/isolated-fixes`; report includes exported API and integration notes for replacing `interop.installFocusGuard`.
