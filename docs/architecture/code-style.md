---
updated: 2026-12-30
---

# Code style and legibility

This is the legibility standard for Omux source: make a large function reviewable top-down without turning it into line-by-line narration. Structure first; comments carry contracts, order, invariants, and failure boundaries.

## Function contracts

Every non-trivial function gets a short header comment, and any function over roughly 40 lines must have one. Keep it to 2–4 lines covering:

- what the function does to each state it touches;
- preconditions, ordering constraints, or invariants;
- failure behavior: what may be left partially changed and who restores it.

Apply methods and state-changing manager methods must explicitly name their **commit point** (when persisted/visible state changes) and their **rollback point** (where the pre-apply snapshot is restored). Errors that can change visible or persisted state must be propagated or reported, never silently swallowed.

```ts
/**
 * Reconciles the live main tree to the saved workspace layout and activates its active leaf.
 * Reuses/matches leaves before reconciling containers; nothing is persisted or committed here.
 * On error the live tree may be partial: callers restore the pre-apply snapshot.
 */
```

Do not restate the signature, narrate each line, or explain obvious mechanics. A useful contract tells a reviewer what must remain true after the call and where failure leaves them.

## Numbered phase comments

In a long orchestration function, mark the meaningful phases with short numbered comments. Use the shared vocabulary: **capture**, **plan/reconcile**, **apply**, **restore cache/history**, **activate/focus**, **verify**, **commit**, **persist/mirror**, **settle/rollback**.

```ts
// 1. Match desired leaves by stable identity first; reuse remaining sidebar leaves by view-type occurrence.
// 2. Reconcile tabs/splits and create only views with no live match.
// 3. Restore pane cache/history, activate the target leaf, then verify live state.
// Commit point: active record/store fields change only after verification.
```

Each phase comment should let a reviewer check the block below it against one invariant or decision. Mark the commit point and rollback boundary where they occur. Do not add a phase comment to a one-line obvious block.

## Splitting and commenting rules

- If a function needs more than about six phase comments, split it at those boundaries into named helpers and keep the entry function as ordered orchestration. Put the phase description in the entry function once; do not repeat it in every helper.
- Comment **why**, order, identity rules, non-obvious Obsidian quirks, and risks. Do not comment what an obvious statement already says.
- Prefer self-documenting names and small pure helpers. Never keep a file or helper whose only purpose is to shorten a function by one line.
- No commented-out code, `TODO` placeholders, or session-history notes (“refactored from…”, “previously…”). Comments describe the code as it exists.
- Keep one name for one concept across code and docs: `leaf`, `tabs`, `split`, `bindings`, `pane cache`, `capture`, `verify`, `commit`, `rollback`.

## Review surfaces

Apply the standard first where hand review is hardest:

- workspace and sidebar switch/load/select/delete/move paths;
- host capture/apply and reconcile functions;
- picker suggestion rendering and item-choice dispatch;
- persistence, backup, and mirror-write failure paths.

For each of these, a reviewer should be able to locate in order: input/snapshot, decision/plan, mutation, verification, commit/persist, and failure recovery. If they cannot identify the commit and rollback points quickly, the function is not done.

## Enforcement in lanes and reviews

- Lane specs and dispatches point to this document; delegated agents apply it to files they create or modify.
- Review rejects: narration comments, missing contracts on long functions, unnamed commit/rollback points in async apply/manager methods, and functions that exceed the phase limit without named helpers.
- Tests, settings, and UI code follow the same rules at the scale of the function; comments still explain only non-obvious intent or invariants.
