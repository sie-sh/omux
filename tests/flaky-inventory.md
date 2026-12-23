# Intermittently failing tests

Every intermittent failure is a defect. Classify it as exactly one of:

- **Test-side** — the test does not control a precondition, so it sometimes exercises the buggy path and sometimes does not.
- **Product-side** — the product is nondeterministic, so the same inputs sometimes produce the bug.

There is no third category. Environment conditions outside our control (headless Electron/CDP startup, GPU/compositing, runner speed) count as **test-side** unless the test asserts or skips on them explicitly.

## Rules

1. **No entry may terminate at "flaky."** That word means "unexplained" and hides real product bugs.
2. **Classification requires evidence**: a root cause, or a forced failure. Record observed values, not "it failed".
3. **Forcing failure comes before fixing.** A forced failure is the proof the mechanism is known; N green runs never prove determinism.
4. **A fix is proven by the forcing probe going green**, not by CI passing once.

## Inventory

| Test | Platform | Observed rate/evidence | Classification and status |
| --- | --- | --- | --- |
| _None recorded yet._ | | | |

Use this row template when an intermittent failure is observed:

```text
| `<test name>` | Linux/macOS/Windows | N/M runs; forcing probe/root cause evidence | **Open/Resolved — test-side/product-side.** Mechanism, forcing probe result, fix commit/status. |
```
