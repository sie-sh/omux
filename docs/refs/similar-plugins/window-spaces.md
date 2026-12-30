---
updated: 2026-12-30
---

# Window Spaces (`window-spaces`)

- Repo: https://github.com/edwardsayer/obsidian-window-spaces (author `edwardsayer` / Edward Hsieh); approx 3.1k downloads (community stats, Dec 2026).
- Ref: `ref/obsidian-window-spaces` @ `c2e1651` (`main`), manifest v1.6.5, desktop-only, min Obsidian 1.13.0.
- Omux overlap: multi-window workspace competitor, but scoped to detached popout windows; not a main-area workspace or sidebar-preset switcher.
## What it does
- Saves per-popout "Spaces": layout tree, open views, window geometry, and injected sidebars/activity bars (`ref/obsidian-window-spaces/manifest.json:2-7`; `ref/obsidian-window-spaces/src/manager.ts:2555-2665`).
- Focuses an already-open Space instead of duplicating the window (`ref/obsidian-window-spaces/src/manager.ts:2791-2804`).
- Injects native-like activity bars/sidebars into popouts and routes views per window (`ref/obsidian-window-spaces/src/popout/activityBar.ts:399-408`; `ref/obsidian-window-spaces/src/shared/workspaceInterceptor.ts:467-491`).
- Adds Sticky mode with per-Space sticky state (`ref/obsidian-window-spaces/src/sticky/stickyStore.ts:225-287`).
## Save / restore mechanism
- Captures from `workspace.getLayout()` plus per-leaf `getViewState()`, then persists `settings.spaces` through `saveData`; refuses to run outside a popout (`ref/obsidian-window-spaces/src/manager.ts:2561-2665`, `ref/obsidian-window-spaces/src/main.ts:376-381`, `ref/obsidian-window-spaces/src/manager.ts:2578`).
- Already-open Space: focus only (`ref/obsidian-window-spaces/src/manager.ts:2791-2804`). Target-only reconcile reuses live leaves when the tree shape matches and applies only changed view states (`ref/obsidian-window-spaces/src/manager.ts:285-308`, `4607-4611`, `4709-4714`).
- Shape mismatch/new popout: detaches extra leaves, resets anchor to `empty`, then recreates through `createLeafBySplit`/`createLeafInParent`; nested trees use internal `deserializeLayout()` (`ref/obsidian-window-spaces/src/manager.ts:370-396`, `1800-1874`). Fallback `workspace.changeLayout()` rebuilds all floating windows (`ref/obsidian-window-spaces/src/manager.ts:2975-2985`).
- Preserves view state/mode, active leaf/current tab, stacked flag, pinned flags, split dimensions, and sidebar hidden/width state (`ref/obsidian-window-spaces/src/manager.ts:2609-2661`, `405-450`, `3822-3856`, `4077-4113`; `ref/obsidian-window-spaces/src/shared/popoutLayout.ts:1291-1328`).
- Does not capture leaf back/forward history or editor cursor/scroll; only tab-header `scrollLeft` is synced (`ref/obsidian-window-spaces/src/types.ts:119-134`; `ref/obsidian-window-spaces/src/manager.ts:499-510`). Missing files become `empty` leaves (`ref/obsidian-window-spaces/src/manager.ts:4739-4744`).
## Animation suppression
- No global `no-transition`/WAAPI override; CSS transitions remain (`ref/obsidian-window-spaces/styles.css:1842`). It pre-applies stacked state before insertion, strips header width/transition/opacity, re-clears after 250 ms, sets split dimensions before filling tabs, and applies hidden sidebars before render (`ref/obsidian-window-spaces/src/manager.ts:4015-4035`, `3840-3856`, `4051-4067`, `3946-3964`, `327-330`; `ref/obsidian-window-spaces/src/popout/activityBar.ts:399-408`).
## Switch speed and async / race handling
- A single global `activeRestorePromise` coalesces every concurrent restore and returns the first promise even for a different Space (`ref/obsidian-window-spaces/src/manager.ts:2749-2750`); distinct clicks can be dropped [INFERENCE].
- New popouts poll for mount 40x50 ms, sleep 150 ms, then await each leaf `setViewState()` sequentially (`ref/obsidian-window-spaces/src/manager.ts:2900-2903`, `3034`, `4607-4750`).
- Auto-save uses a 150 ms snapshot debounce and 5 s save debounce triggered by `layout-change`/`active-leaf-change`, guarded by `isRestoringLayout` and last-valid/empty-file snapshots (`ref/obsidian-window-spaces/src/manager.ts:2027-2067`, `2088-2125`; `ref/obsidian-window-spaces/src/main.ts:829-849`).
## Sidebar handling
- Sidebars are per-Space columns plus explicit hidden columns/pane groups and width snapshots; widths clamp to min 150/default 260 and a `ResizeObserver` updates them (`ref/obsidian-window-spaces/src/shared/popoutLayout.ts:1291-1328`; `ref/obsidian-window-spaces/src/popout/activityBar.ts:1668-1705`).
- Restore establishes sidebar hints/classes before rendering hidden state (`ref/obsidian-window-spaces/src/popout/activityBar.ts:399-408`; `ref/obsidian-window-spaces/src/manager.ts:327-330`).
- Multi-instance sidebar/core views are allowed by monkey-patching `getLeaf`/`ensureSideLeaf` while keeping global `getLeavesOfType` (`ref/obsidian-window-spaces/src/shared/workspaceInterceptor.ts:467-491`). No separate sidebar-preset model [INFERENCE].
## Extras Omux does not have
- Popout window geometry/off-screen compensation (`ref/obsidian-window-spaces/src/manager.ts:34-53`, `2882-2917`), Sticky desktop mode (`ref/obsidian-window-spaces/src/sticky/stickyStore.ts:225-287`), per-Space auto-save (`src/manager.ts:2027-2067`), injected popout activity bars (`src/popout/activityBar.ts:399-408`), and a cross-plugin shared layout registry (`src/shared/popoutLayoutRegistry.ts:5-7`).
## Gaps vs Omux
- No main-area workspace save/switch (`ref/obsidian-window-spaces/src/manager.ts:2578`), no pane back/forward history, no editor cursor/scroll capture, no separate sidebar presets, no workspace move-tab, desktop-only (`ref/obsidian-window-spaces/manifest.json:9`).
- No verified/atomic switch or rollback: validation checks only truthy fields and failures throw after mutation (`ref/obsidian-window-spaces/src/manager.ts:5320-5331`, `3135-3180`).
## Notable implementation details and weaknesses
- Strong: target-only leaf rebuild, internal `deserializeLayout` for nested trees, dimensions applied before tab fill, geometry passed into `openPopoutLeaf()` to avoid two-stage jumps (`ref/obsidian-window-spaces/src/manager.ts:2882-2897`, `1840-1874`, `3946-3964`).
- Weak: global restore promise drops distinct requests, fallback `changeLayout` recreates all popouts, missing-file paths are lost on next save, and behavior depends on internal APIs/polling/timers (`ref/obsidian-window-spaces/src/manager.ts:2749`, `2981`, `4739-4744`, `2900-2903`).
## Size breakdown
- Measured file lengths: `src/**/*.ts` approx 22.3k; `tests/**/*.ts` approx 11.5k plus 0.3k integration; `styles.css` 2.6k; docs/config/scripts approx 2k; `package-lock.json` 5.3k generated. No `main.js` in checkout.
- Largest source files: `manager.ts` 5.3k; Sticky mode approx 4.5k (`stickySpace.ts` 3.5k); `activityBar.ts` 3.0k; shared popout engine 2.5k; modals 2.2k; i18n 1.5k.
- Necessary complexity: Obsidian popouts lack native sidebars and `changeLayout` is destructive, so target-only restore, geometry/DPI, and routing are real work (`src/manager.ts:260-295`, `src/popout/activityBar.ts:439-483`). Bloat: reimplemented sidebar/window framework plus Sticky desktop mode, 1.5k for 3 locales, 11.5k tests, 2.6k CSS.
## Omux comparison
- Scope: Window Spaces manages detached popout windows; Omux manages main-area workspaces, independent sidebar presets, and mobile.
- Restore: Window Spaces reuses leaves only on shape match and otherwise detaches/recreates, with a destructive `changeLayout` fallback; Omux reconciles live leaves in place and preserves the target on failed switches.
- State: Window Spaces keeps view/tab/stacked/dimension/sidebar-hidden state; Omux also targets scroll/cursor and pane history.
- Sidebars: Window Spaces embeds sidebars in each Space and injects activity bars; Omux stores reusable sidebar presets with duplicates, order, width, and collapse state.
- Safety: Window Spaces validates only truthy layout fields and has no rollback; Omux verifies switches before committing.
- Extras: Window Spaces wins on popout geometry, Sticky mode, popout routing, and auto-save; Omux wins on picker/HUD, move-tab-between-workspaces, mobile, and global-search routing.
