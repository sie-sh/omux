---
updated: 2026-12-30
---

# Obsidian main-workspace switching: animations and visual churn

> **Source study (historical baseline).** Obsidian internals were inspected read-only against the
> installed `obsidian.asar!/app.js` 1.15.1 build and 1.16 declarations before the switch-motion
> implementation. Candidate methods were then measured in
> [Workspace switch strategies](workspace-switch-strategies.md); production behavior lives in
> `src/host/switch-motion.ts` and `docs/sprint/26.12.22 refactor2/rewrite/performance.md`. The harness
> contract and commands remain in `tests/bench/workspace-switch/README.md`.

Research for the isolated headless harness in `tests/bench/workspace-switch/`.

**Scope and method (read-only):**

- Installed renderer inspected from `/usr/lib/obsidian/obsidian.asar` (archive `package.json`: `obsidian-dev` version `1.15.1`). The renderer is `obsidian.asar!/app.js` and `obsidian.asar!/app.css`; `/usr/lib/obsidian/app.asar` is the small Electron entry and contains no workspace/tab animation code (searched). Offsets below are character offsets in the unpacked `app.js`/`app.css`; minified files are single-line, so also search for the quoted code anchors.
- Static API/typings evidence from `node_modules/obsidian/obsidian.d.ts` (1.16 declarations), `ref/obsidian-typings`, and `ref/obsidian-developer-docs`.
- Reference plugin patterns from `ref/motions` and `ref/notebook-navigator`.
- Local benchmark evidence from `artifacts/workspace-switch/workspace-switch-2026-12-22T23-45-06-334Z.json` (one baseline sample; illustrative only, generated before a later renderer edit).
- No live vault/profile was touched and no harness/source/test file was modified. Confidence is marked **High** (direct source evidence), **Medium** (source plus inference), or **Low** (unverified runtime behavior).

---

## 1. Tab animation mechanics on workspace switch

### 1.1 Where the relevant code lives

`WorkspaceTabs` is the (internally minified) class `rt` in `obsidian.asar!/app.js` (`var rt=class` at ~1377150). Its constructor (~1377150–1378600) creates:

- `.workspace-tabs` on `containerEl`;
- `.workspace-tab-header-container` (`tabHeaderContainerEl`);
- `.workspace-tab-header-container-inner` (`tabsInnerEl`);
- `.workspace-tab-container` (`tabsContainerEl`).

It attaches a `ResizeObserver(this.updateSlidingTabs.bind(this))` to `tabsContainerEl` and a scroll listener `onContainerScroll` to `tabsContainerEl`. `WorkspaceLeaf` is class `Lt` (`Lt=class extends` at ~1389354).

Key method anchors in `obsidian.asar!/app.js`:

| Method | Anchor offset | Evidence |
| --- | ---: | --- |
| `updateTabDisplay()` | ~1382866 | toggles active classes, leaf visibility, reorders tab DOM, animates header insertion/removal |
| `selectTabIndex(index)` | ~1382477 | sets `currentTab`, calls `updateTabDisplay`, smooth-scrolls if stacked |
| `setStacked(bool)` | ~1382105 | toggles `mod-stacked`, `updateTabDisplay`, `scrollIntoView`, `requestUpdateLayout` |
| `updateSlidingTabs()` | ~1386932 | writes inline geometry for stacked carousel |
| `onContainerScroll()` | ~1387594 | toggles `is-hidden` on stacked leaves |
| `scrollIntoView(index)` | ~1387978 | calls `scrollTo({behavior:"smooth"})` |
| `Workspace.setActiveLeaf` | ~2542199 | toggles `mod-active` classes; calls `selectTabIndex` |
| `Workspace.revealLeaf` | ~2547592 | calls `selectTab`, flashes header via `Hs` |
| `Workspace.changeLayout` | ~2528257 | `clearLayout()` + `setLayout()` (full rebuild) |

### 1.2 Active-tab / active-leaf transitions

There are **two independent active-state class systems** on tab headers and leaves (**High**):

1. **Tab-group-local selection** (`updateTabDisplay`, ~1382866):
   - For each child leaf: `header.toggleClass("is-active", index === currentTab)`.
   - Leaf containers: `containerEl.toggle(isStacked || isActive)` — `toggle(bool)` is Obsidian's DOM extension in `enhance.js` and sets/removes `style.display` (it does **not** toggle a class). This means switching the selected tab writes `style.display` / `data-display` on leaf containers.
   - Updates `tabHeaderEls`, then orders headers/containers.
2. **Workspace active leaf** (`Workspace.setActiveLeaf`, ~2542199):
   - Removes `mod-active` from old `activeLeaf.containerEl` and old `activeLeaf.tabHeaderEl`; removes `mod-active` from old `activeTabGroup.containerEl`.
   - Adds `mod-active` to the new leaf container, new `tabHeaderEl`, and new `activeTabGroup.containerEl`.
   - If the leaf's parent is a `WorkspaceTabs`, calls `selectTabIndex(index)`.

So after a switch, header DOM may carry both `.is-active` (tab group selection) and `.mod-active` (workspace active leaf). `domVisual` in the harness currently records both (`renderer.js:219-236`, flags `A`/`I`). `setActiveLeaf` itself does *not* call `scrollIntoView`; the scroll comes from `selectTabIndex` (only when `isStacked`).

CSS for active tab/leaf state is mostly instantaneous (no transition on `.workspace-tab-header` background/box-shadow; **High**, CSS rule search over `obsidian.asar!/app.css`):

- `.workspace-tab-header.is-active` sets `box-shadow`, color, background, `z-index:1`.
- `.workspace-leaf.is-hidden>*` in stacked mode uses `display:none`.
- `.workspace-tab-header-container-inner` has `transition:padding 75ms ease-in-out`, but the container padding does not change in the normal tab-switch path (only a few responsive rules/layout cases can affect it).
- `.is-flashing` (globally, `app.css` offset ~96150) has `transition:color .25s ease, background-color .25s ease` and `background-color: var(--highlight-background)!important`; color transition is the only tab-header transition besides the inner-container padding.

### 1.3 Header creation/removal and 200 ms WAAPI animations (major churn source)

`updateTabDisplay()` has a non-stacked branch that animates headers added to or removed from `tabsInnerEl` (**High**, source at ~1382866, code anchors `Re(v,new De({duration:200})...)` and `replaceWith(k)`).

- Only runs when `tabsInnerEl.isShown()` is true; if hidden, it uses `tabsInnerEl.setChildrenInPlace(s)` without animation.
- **Added headers** (`b.parentNode !== tabsInnerEl`): after insertion, each gets `flex:0 0 auto`, then `Re()` runs a Web Animations API animation:
  - `width: 0 -> currentWidth` (measured after insertion)
  - `opacity: 0 -> 1`
  - duration **200 ms**
  - completion callback restores `style.flex = ""`.
- **Removed headers**: the old element is replaced by `cloneNode(true)` immediately; the clone is animated:
  - `width: oldWidth -> 0`
  - `opacity: 1 -> 0`
  - duration **200 ms**
  - then clone is detached in the completion callback (`k.detach()`).
- **Moved existing headers within the same container** (order change due workspace leaf reorder): they are moved with `insertBefore`; they are *not* animated because they are not in the "new" list, but each move is a DOM remove+add mutation.

Animation helper details:

- `De` (animation descriptor) default duration `100ms`, default timing `ease-in-out` (`app.js` ~720087).
- `Re(el, descriptor, complete)` (`function Re` at ~720709) first cancels any previous animation tracked in a `WeakMap` (`Bi`, ~720573), then calls `el.animate(keyframes, {duration, easing, fill:"forwards"})` via `P7`. If WAAPI is unavailable, it applies the final styles immediately.
- **`Re` does not check `prefers-reduced-motion`** (**High**). The only reduced-motion check in the animation code is `rge()` (~716498), used by the spring animator `Nm` (used for mobile drawer/sliding-pane motion), not by `De`/`Re`.
- New headers are also pre-cancelled with `Bi(i.tabHeaderEl)` in `WorkspaceTabs.insertChild`; that cancels an in-flight width animation if a leaf/tab is re-inserted.

**Consequences for workspace switching:**

- Reusing all existing headers and only changing order => no 200 ms width/opacity header animation, but header DOM moves (and thus MutationObserver records) can still occur when `updateTabDisplay` reorders `tabsInnerEl`.
- Creating a leaf/tab => new header animates in for 200 ms.
- Removing a leaf/tab => old header is cloned and the clone is animated out for 200 ms; the original is removed immediately and the clone detaches ~200 ms later. This produces **late mutations after the method resolves** and can extend settle time.
- In stacked mode, `updateTabDisplay` uses `setChildrenInPlace` interleaving headers and containers; it does not run the non-stacked header width animation. However, when unstacking, headers move back to `tabsInnerEl` and are treated as new there, so **all headers receive the 200 ms expand/fade animation** (Medium-High: depends on `tabsInnerEl.isShown()` and whether `setChildrenInPlace` sees them as new; they were in `tabsContainerEl` while stacked, so yes).

### 1.4 Leaf open/close, header text updates, and `is-flashing`

`WorkspaceLeaf` (`Lt`, ~1389354):

- Constructor creates a `.workspace-tab-header.tappable` with `.workspace-tab-header-inner` children (icon, title, status container, close button). Header is created per leaf; it is not shared.
- `updateHeader()` (~1393800) updates icon/title text, `aria-label`, `data-type`, `mod-unknown`, `mod-external-file`, pinned/linked status elements; `loadFile`/`onRename`/`setPinned`/`setGroup` call it. Reusing a leaf and changing its file triggers text-node and attribute mutations (`aria-label`, `data-type`, etc.), even if the header element is reused.
- `detach()` removes the leaf via `super.detach()`, pushes undo history, closes the view, disconnects the leaf's `ResizeObserver`.
- `Workspace.revealLeaf(leaf)` (~2547592) calls `leaf.loadIfDeferred`, calls `tabs.selectTab(leaf)` if parent is tabs, and when the active tab changed or a collapsed root expanded, calls `Hs(tabHeaderEl)` (`function Hs` ~775680). `Hs` adds `is-flashing` and removes it after **750 ms**. That leaves a highlight background for 750 ms and adds/removes a class mutation late in the switch. It also triggers a CSS `color/background-color` transition (250 ms) unless `.no-transition` suppresses the transition property (the class/highlight remains).

Omux's main-workspace path does **not** call `revealLeaf`; it uses `activateLeaf` / `setActiveLeaf` (`src/host/obsidian-host.ts`, `src/host/reconcile/live.ts:102-113`). Keep it that way for the main switch if minimizing flashes. `revealAndActivateLeaf` (`src/host/obsidian-host.ts:281-288`) is a separate helper and does call `revealLeaf`.

### 1.5 CSS transitions that can affect switching or nearby chrome

From `obsidian.asar!/app.css` (rule scan for `transition`/`animation` near workspace/tab/leaf; **High** for listed declarations):

- `.workspace { transition: padding-left .1s ease-in; }` (sidebar/layout padding changes).
- `.workspace-leaf-resize-handle { transition: background-color .2s, border-color .2s, opacity .2s; }`.
- `.workspace-fake-target-overlay, .workspace-drop-overlay { transition: all .1s; }` (drag only).
- `.workspace-ribbon.mod-primary.is-collapsed { transition: background-color .25s 95ms; }`.
- `.workspace-drawer-inner { transition: width ease-out .15s; }` and drawer tab-options animations (mobile).
- `.workspace-tab-header-container-inner { transition: padding 75ms ease-in-out; }`.
- `.is-flashing { transition: color .25s ease, background-color .25s ease; }`.
- `@keyframes` list includes `slideIn` (workspace drawer tab options), `node-inserted` (`.node-insert-event`, 0.01s), loader/spinner animations; none are used by `.workspace-tab-header`/`.workspace-leaf` active switching.
- `.workspace-tabs:not(.mod-visible)` etc. are display rules, not motion.

CSS variable animation tokens exist on `body` (`--anim-duration-none:0`, `--anim-duration-superfast:70ms`, `fast:.14s`, `moderate:.3s`, `slow:.56s`, motion curves) but workspace tab/leaf code uses literal durations. JS sets `--animation-dur` on `tabsInnerEl` to `0s` then `250ms` in `updateTabDisplay` (~1384400), but `app.css` has no `var(--animation-dur)` usage (one occurrence of `animation-duration` is `.node-insert-event`), so this is effectively a legacy/no-op hook in 1.15.1 (Low-Medium: a theme could consume it).

### 1.6 Observed baseline churn (illustrative)

Latest artifact at `artifacts/workspace-switch/workspace-switch-2026-12-22T23-45-06-334Z.json` (baseline `workspaces.load`, 1 run) recorded:

- `methodMs 30.4`, `settleMs 55.2`, 6 rAF frames, 2 changed frames, `framesToFinal 2`.
- `mutations.records 228`: `addedElements 27`, `removedElements 27`, `attributeChanges 162` (`class 98`, `style 19`, `aria-label 12`, `data-type 6`, `aria-hidden 6`, `aria-disabled 18`, `data-property-count 3`), `byCategory` `leaf 146`, `tabHeader 50`, `tabs 32`.
- Leaves: `reused 6`, `created 0`, `removed 0`, `viewStateChanged 3`, `setViewStateCalls 3`.
- Headers: `reused 6`, `created 0`, `removed 0`, but `addedNodes 3` / `removedNodes 3` and `newDuringRun 0` => 3 headers were **moved/re-parented**, not recreated.
- Leaf containers: `reused 6`, created/removed 0, but `addedNodes 6` / `removedNodes 6`, `newDuringRun 0` => all 6 containers moved in DOM.
- Trace: 4 `getLayout`, 3 `setViewState` (parallel, done at 10.3/14.6/17.4 ms), 2 `setActiveLeaf` (same leaf at 21.4 and 23.4 ms), 1 `layout-change`, 1 `active-leaf-change`.

This matches the code: `syncChildDomOrder` re-appends every leaf container when tab order changes (`src/host/reconcile/dom.ts:20-27, 136-154`), causing 6 container moves even when only some order changed, and `updateTabDisplay` moves/reorders headers (3 header moves). The 3 changed leaves also trigger `updateHeader` attribute/text updates. Note the artifact predates the current renderer mtime; rerun after harness changes before using these numbers as a comparative baseline.

---

## 2. Stacked-tab behavior and carousel/sliding animations

### 2.1 DOM/CSS model (High)

`WorkspaceTabs.setStacked(true)` adds `mod-stacked` to `.workspace-tabs`, then `updateTabDisplay()` interleaves tab headers and leaf containers inside `tabsContainerEl` (code: in stacked mode it builds `l = [header, container, header, container, ...]` and calls `tabsContainerEl.setChildrenInPlace(l)`). In non-stacked mode headers live in `tabsInnerEl`.

CSS in `obsidian.asar!/app.css` (offsets ~138304–139xxx):

- `.workspace-tabs.mod-stacked .workspace-tab-container` has `overflow-x:auto; overflow-y:hidden; display:flex; flex-direction:row; position:relative;`.
- `.workspace-tabs.mod-stacked .workspace-tab-container > *` has `flex:0 0 auto; position:sticky;`.
- Stacked headers have `width: var(--tab-stacked-header-width)`, vertical writing mode, background primary, and a left shadow.
- Stacked leaf containers have `width: var(--tab-stacked-pane-width); contain:strict`.
- `.workspace-tabs.mod-stacked .workspace-tab-container .workspace-leaf.is-hidden > * { display:none; }`.

So the "carousel" is a horizontally scrollable flex row of sticky headers/leaves; horizontal motion is native `scrollLeft` on `.workspace-tab-container`, not a CSS `transform` transition.

### 2.2 Sliding geometry (`updateSlidingTabs`, High)

`updateSlidingTabs()` (~1386932), called from `updateTabDisplay()` and from the `ResizeObserver` on `tabsContainerEl`:

- If not stacked: it clears inline `style.left`, `style.right` on headers, and `style.left`, `style.minWidth`, `style.maxWidth` on containers for every child.
- If stacked: for each child in order, it computes header widths (`offsetWidth`), total header width `n`, container width `s = tabsContainerEl.clientWidth`, available leaf width `l = Math.max(300, s - n)`, per-leaf `minWidth` `c = l / children.length`; then writes:
  - `header.style.left = d + "px"`, `header.style.right = h + "px"`,
  - `container.style.left = d + "px"`, `container.style.minWidth = c + "px"`, `container.style.maxWidth = l + "px"`.
- It then calls `onContainerScroll()`.

Every `updateSlidingTabs` run generates inline style attribute mutations (potentially for every child) even when values are unchanged (whether a no-op style write triggers a MutationObserver record depends on browser serialization; empirically expect `style` attribute records during stacked layout).

### 2.3 Smooth scroll (`scrollIntoView`, High)

`scrollIntoView(index)` (~1387978) computes boundaries and calls:

```js
tabsContainerEl.scrollTo({ behavior: "smooth", left: h })
// or
tabsContainerEl.scrollTo({ behavior: "smooth", left: d })
```

It does **not** check `isStacked` in the function itself, does not check `prefers-reduced-motion`, and does not use `scrollLeft =`. It is called from:

- `selectTabIndex(e)` (~1382477): only when `this.isStacked` is true; called by `setActiveLeaf` whenever it activates a leaf in a tab group, and by Omux `reconcileTree` (`apply.ts:134-136`) and `revealLeaf` via `selectTab`.
- `setStacked(e)` (~1382105): unconditionally calls `scrollIntoView(this.currentTab)` when the value actually changes (including when toggling stack off, though scroll may clamp to zero if not scrollable in unstacked mode), then `workspace.requestUpdateLayout()`.
- Omux's own explicit `tabs.scrollIntoView?.(...)` when stacked (`src/host/reconcile/apply.ts:144-146`).

Smooth scrolling is a native animation (duration decided by the browser, not Obsidian); it does not use CSS `transition` and is not suppressed by `.no-transition`. It may continue for hundreds of ms after method resolution.

### 2.4 `is-hidden` toggles during scrolling (High)

`onContainerScroll()` (~1387594), attached to `tabsContainerEl`'s `scroll` event:

- Computes each child's header+container bounds relative to `scrollLeft` and `clientWidth`.
- For each **non-current** tab whose bounds are outside the viewport, toggles `is-hidden` on its container (`containerEl.toggleClass("is-hidden", f)`).

Because `scrollIntoView` uses smooth scrolling, a single selection can emit many scroll events, progressively toggling `is-hidden` across offscreen leaves while scroll position moves. CSS then sets `.workspace-leaf.is-hidden > * { display:none; }`, so pane content is hidden/restored repeatedly. This is a major carousel churn mechanism for stacked layouts: class mutations on `.workspace-leaf`, display changes for content, and possible view resize/reflow.

### 2.5 Active leaf in a stacked group (High)

`Workspace.setActiveLeaf` (`~2542199`) toggles `mod-active` on leaf/container/header and then calls `tabs.selectTabIndex(l)`. If the tab group is stacked and the index differs, `selectTabIndex`:

1. sets `currentTab`, calls `updateTabDisplay()` (which interleaves/reorders DOM, toggles `is-active`, updates sliding geometry, calls `onContainerScroll`),
2. removes `is-hidden` from the new current container,
3. calls `scrollIntoView(currentTab)` (smooth scroll),
4. calls `requestSaveLayout()` and `requestResize()`.

`setActiveLeaf` if the same leaf is already active only focuses and returns (early return), so duplicate activation is cheap (observed twice in baseline; second was same leaf).

### 2.6 What avoids triggering the carousel

Concrete ways a future harness method can avoid/normalize stacked-tab motion:

- Avoid calling `setStacked()` when `tabs.isStacked` already equals the desired value (Omux already checks; `apply.ts:140-145`).
- Before calling `setActiveLeaf`/`selectTabIndex` on a stacked group, set `tabs.currentTab` to the target index first (after updating children order) so `selectTabIndex`'s `if (this.currentTab !== e)` guard skips `updateTabDisplay` + `scrollIntoView`; then apply the needed active classes/visibility yourself, or call `updateTabDisplay()` once with scroll suppressed.
- Temporarily replace the `tabs.scrollIntoView` instance method (or `tabsContainerEl.scrollTo`) with a no-op / instant version during the switch, then set the final `tabsContainerEl.scrollLeft` directly (`behavior:"auto"` equivalent). Restore in `finally`. This targets `scrollIntoView` without globally patching all scrolling.
- Call `tabsContainerEl.scrollTo({left, behavior:"auto"})` or assign `scrollLeft`; avoid `behavior:"smooth"`.
- Avoid `revealLeaf` for main workspace activation (avoids `selectTab` + `Hs`/`is-flashing`).
- To avoid `onContainerScroll` temporarily hiding offscreen leaves while scrolling, either instant-scroll (fewer/one scroll event), or temporarily intercept the scroll listener/toggle, or set final `scrollLeft` and `is-hidden` classes consistently; verify target validation includes visibility.

---

## 3. Global transition-suppression mechanisms and their limits

### 3.1 `.app-container.no-transition` (the only global CSS hook found, High)

- Renderer CSS (`obsidian.asar!/app.css` offset ~96710): `.app-container.no-transition * { transition: none !important; }`.
- JS API on `App` (`obsidian.asar!/app.js` ~3353807/3353880):

```js
disableCssTransition() { this.dom.appContainerEl.addClass("no-transition"); }
enableCssTransition() { this.dom.appContainerEl.removeClass("no-transition"); }
```

- Typings: `App.disableCssTransition()` / `enableCssTransition()` are marked `@unofficial` in `obsidian-typings/src/obsidian/augmentations/App.d.ts:355,371`; not in public `obsidian.d.ts`.
- Obsidian itself uses the hook for full-screen transitions:
  - app initialization calls `disableCssTransition()` before layout setup and `setTimeout(() => this.enableCssTransition(), 500)` after startup finalization (`app.js` ~3336124 / ~3341752);
  - theme toggle: `disableCssTransition(); setTimeout(enable, 200)` around theme class swap;
  - sidedock resize drag: `disable` on pointerdown, `enable` on pointerup/cancel (~1371247/1371871);
  - mobile navigation restore: `disable`, `setTimeout(enable, 0)` (~2689592/2689640).
- Omux wraps workspace and sidebar apply in `beginNoTransitions()` / release (`src/host/transitions.ts:4-25`; `src/host/obsidian-host.ts:498-503, 792-797`), adding `.no-transition` to `.app-container` and releasing it 500 ms after the last nested release. `docs/rewrite/performance.md:6` and `docs/rewrite/spec.md:125,208` describe this as suppressing tab-row transitions.

**What it DOES suppress (High):**

- CSS `transition` declarations on all descendants of `.app-container` (including `.workspace-tab-header-container-inner` padding, resize handles, `.workspace` padding-left, ribbon background, `.is-flashing` color/background transition, etc.).
- Applied/removed after style change: transitions already in progress on descendants snap to their end state because the transition property is replaced with `none`.

**What it does NOT suppress (High unless noted):**

1. **CSS `animation` / `@keyframes`** — the rule only sets `transition: none !important`, not `animation: none`. (Workspace drawer `slideIn` etc. remain.)
2. **Web Animations API (`element.animate`)** — Obsidian's `Re()` helper uses WAAPI for the 200 ms tab-header width/opacity insertion/removal animations; unaffected. `Re` does not consult reduced motion either.
3. **Smooth scrolling** — `WorkspaceTabs.scrollIntoView` calls `tabsContainerEl.scrollTo({behavior:"smooth"})`; native scroll animation ignores CSS `transition` and reduced motion (Medium-High for Chromium behavior; High that no code checks the class).
4. **Layout/geometry, DOM insertion/removal/re-parenting, class toggles, inline `style.display`, text/attribute updates, `scrollIntoView` in lists/views** — nothing about these is a CSS transition.
5. **Popovers/modals appended outside `.app-container`** — selector is `.app-container.no-transition *` (descendants only); body-level overlays/menus are outside the subtree.
6. **Reduced-motion-based behavior** — not triggered by the class.

**Timing / coordination limits:**

- No reference counting in Obsidian's `disableCssTransition`/`enableCssTransition`: any caller's `enableCssTransition()` removes the class unconditionally, even if another caller still wants it. Obsidian's startup timer (`enable` after 500 ms), theme toggle timer (200 ms), sidedock pointerup, and mobile nav restore can remove a plugin's suppression early if they fire mid-switch. Conversely, Omux's `beginNoTransitions` release removes the class after its own 500 ms even if Obsidian had it applied (e.g., startup), though startup is usually done by harness measurement time.
- Omux keeps the class for 500 ms after the last workspace apply (`src/host/transitions.ts:19-24`). Any method work scheduled later than that loses suppression. The class addition/removal itself mutates `.app-container` (outside `ws.containerEl`, so current harness mutation observer rooted at `ws.containerEl` likely does not count those mutations; verify root choice if you want to track it).
- If a method never releases or nests incorrectly, the class stays applied; harness reset may carry it into next sample (plugin reset vs page reload). Test methods should restore in `finally`.

### 3.2 `prefers-reduced-motion` (High on code paths, Medium on browser smooth-scroll behavior)

- Renderer has `rge()` (`app.js` ~716498) checking `window.matchMedia("(prefers-reduced-motion: reduce)").matches`.
- It is used by the spring animator `Nm.animateTo` (~716xxx) to `jump()` instead of animate (mobile drawer sliding etc.), by startup mobile-close sleep (`prefers-reduced-motion` skips 200 ms sleep; `app.js` ~3341270), and by some CSS media queries (e.g., loader spinner `animation:none` in `@media(prefers-reduced-motion:reduce)`).
- It is **not** used by `De`/`Re` (tab header width/opacity), by `WorkspaceTabs.scrollIntoView` (`behavior:"smooth"`), or by CSS transitions globally. `app.css` does not have a global reduced-motion rule disabling workspace transitions.
- Therefore emulating reduced motion (if ever added to the harness) will not eliminate the main tab header WAAPI animations or the stacked smooth scroll; prefer explicitly patching/suppressing those paths or scoping test methods.

### 3.3 Other hooks/flags

- `tabsInnerEl.style.setProperty("--animation-dur","0s")` before layout changes and `"250ms"` after in `updateTabDisplay` (~1384400): no consumer in 1.15.1 `app.css`; likely legacy/theme hook only. Do not rely on it.
- `.is-flashing` is a class + 750 ms timeout, not a transition suppression; `.no-transition` only makes its color/background change instant.
- `app.asar/main.js` has no animation/transition hooks.

---

## 4. Reference implementations and minimal-churn patterns

No reference plugin in `ref/` implements a full named-workspace switch; the reference sources still show concrete leaf-switching patterns:

1. **Obsidian core `workspaces` plugin (`obsidian.asar!/app.js` ~3247800–3251500):**
   - Saves `app.workspace.getLayout()`.
   - `loadWorkspace(name)` simply sets `activeWorkspace`, awaits `app.workspace.changeLayout(this.workspaces[name])`, then `saveData()`.
   - It does **not** suppress transitions, reuse leaves, or handle stacked tabs specially.
   - Since `Workspace.changeLayout` (~2528257) calls `clearLayout()` (detaches root/left/right/floating container elements, unloads components, opens all leaves null) and then `setLayout()` (deserializes all leaves/tabs, creates new DOM, loads visible deferred views, selects active leaf), this is a high-churn control method for the harness, not a minimal-churn example (**High**).

2. **`motions` plugin (`ref/motions`):**
   - `src/workspace/global-defaults.ts:84-102`: finds an existing leaf showing the target file by iterating all leaves; if found, calls `app.workspace.setActiveLeaf(targetLeaf, {focus:true})`; only otherwise creates/reuses via `getLeaf(false)` and `openFile`. This avoids unnecessary leaf creation/setViewState.
   - `src/workspace/navigate.ts:174-180`: thin wrapper around `setActiveLeaf`.
   - `src/workspace/global-defaults.ts:220-222`: for editor scroll uses `container.scrollTo({top, behavior:"auto"})`, explicitly avoiding smooth scrolling. (Useful precedent for stacked scroll handling.)
   - No custom stacked-tab or transition-class code.

3. **`notebook-navigator` plugin (`ref/notebook-navigator`):**
   - `src/services/workspace/WorkspaceCoordinator.ts:46-108`: reuses existing leaf if found; `workspace.revealLeaf(existingLeaf)` and/or `setActiveLeaf(existingLeaf, {focus:...})`; only creates a leaf when none exists; comments that when splitting it chooses a new separate leaf so file views stay intact.
   - `src/hooks/useFileOpener.ts:148-170`: if leaf already displays the file, calls `await revealLeaf(leaf)` then `setActiveLeaf(leaf, {focus: active})`; otherwise `leaf.openFile(...)`. (`revealLeaf` will trigger `selectTab` + `is-flashing` if the target tab differs; plugin does not suppress it.)
   - `src/services/workspace/FolderNoteSidebarService.ts:160-170`: reveal existing leaf, then `setActiveLeaf(previousActiveLeaf, {focus:false})` to restore focus; has an explicit sidebar-open suppression timer (`SIDEBAR_OPEN_SUPPRESSION_MS = 1000`, lines 25-32) but not a transition suppression.
   - Repeated `workspace.requestSaveLayout()` calls after mutations (`useListActions.ts` multiple lines).

4. **Developer docs (`ref/obsidian-developer-docs/en/Plugins/Guides/Defer views.md:6-85`):**
   - Deferred views since 1.7.2; `revealLeaf` loads/reveals; `loadIfDeferred` should be used sparingly because it removes the defer optimization. This supports using `setActiveLeaf`/`loadIfDeferred` rather than `revealLeaf` when reveal semantics aren't required.

5. **Public vs unofficial API surface:**
   - Public `obsidian.d.ts` exposes `Workspace.changeLayout`, `getLayout`, `setActiveLeaf`, `revealLeaf`, `requestSaveLayout`, `WorkspaceLeaf.detach`, `setViewState`, `loadIfDeferred`; `WorkspaceTabs` itself has only `parent` publicly (`node_modules/obsidian/obsidian.d.ts:10789-11560`).
   - All stacked-tab/carousel state and methods (`currentTab`, `isStacked`, `tabsContainerEl`, `tabsInnerEl`, `updateSlidingTabs`, `onContainerScroll`, `scrollIntoView`, `selectTabIndex`, `setStacked`, `updateTabDisplay`, etc.) are **unofficial** (`ref/obsidian-typings/src/obsidian/augmentations/WorkspaceTabs.d.ts:15-174`). `App.disableCssTransition`/`enableCssTransition` are unofficial `App.d.ts:355,371`.
   - `Workspace.d.ts` internal hooks (`activeTabGroup`, `lastTabGroupStacked`, `layoutItemQueue`, `requestActiveLeafEvents`, `requestResize`, `requestUpdateLayout`, `onLayoutChange`, `updateLayout`) are also undocumented (`Workspace.d.ts:77,151,158,1420,1588,1602,1609,1753`); use runtime guards and plan for version drift.

---

## 5. Candidate approaches the harness should test later

Each entry lists expected effect, risks, and metrics that would prove it. All are candidates for `tests/bench/workspace-switch/methods/<name>.mjs`; they do not require production-code changes to evaluate.

### A. Public `Workspace.changeLayout` (control / worst case)

- **Method idea:** `await api.workspace.changeLayout(targetLayout)` where `targetLayout` is the serialized Obsidian workspace shape for workspace B (convert `api.targetItem` / the persisted native mirror as needed), or invoke the core workspaces plugin's `loadWorkspace` equivalent. The method can inspect `app.internalPlugins.plugins.workspaces` if present, but only a layout-shaped object is accepted by `changeLayout`.
- **Expected:** Full DOM rebuild. `clearLayout()` detaches `.workspace` split containers and unloads components; `setLayout()` recreates every leaf and header, all headers animate in (`Re` 200 ms) when `tabsInnerEl` is shown, and all views load. High `leaves.created`, `headers.created`, `mutations`, changed frames, settle ms.
- **Risks:** Destroys plugin pane state, observers, undo history, and references; not viable for production Omux, only a harness control. May hit deferred/view errors; clearLayout calls `iterateAllLeaves` and `open(null)`.
- **Proving metrics:** `leaves.reused` near 0 / `created` = target leaf count; `headers.created` = all; `frames.changedCount` and `settleMs` high; `waapiCount` / `activeAnimationMs` show header animations; `mutations.records` high; target validation may still pass if views load.

### B. Current Omux `workspaces.load` (baseline, viewType reuse)

- **Method:** `api.plugin.workspaces.load(api.target)` (`methods/baseline.mjs`).
- **Expected:** 6 reused leaves, 0 created, 3 `setViewState` calls (changed file views), 6 leaf-container DOM moves via `syncChildDomOrder`, 3 header moves via `updateTabDisplay`, header text/aria/data updates, 1 `layout-change`, 1 `active-leaf-change`; no header creation/removal animation if all headers reused, no `is-flashing` (no `revealLeaf` on main path). `.no-transition` class held ~500 ms after apply, suppressing CSS transitions only.
- **Risks:** Baseline itself has avoidable churn: re-appending all leaf containers, multiple `updateTabDisplay` runs (`selectTab`, `setStacked`, `recomputeChildrenDimensions`), possible stacked smooth scroll (`tabs.scrollIntoView` at `apply.ts:145` plus `selectTabIndex` inside `setActiveLeaf`), and `setViewState` in parallel can create view/layout churn.
- **Proving metrics:** `leaves.reused/created`, `viewStateChanged`, `leafContainers.addedNodes/removedNodes` (expect 6 claims to be tested for reduction), `headers.addedNodes/removedNodes/newDuringRun`, `mutations.byAttribute.style/class`, `frames.changedCount`, `settleMs`, `trace` ordering.

### C. Minimal-move reconciliation (avoid redundant DOM reorders)

- **Method idea:** Reconcile in place but touch only leaves/containers whose DOM position actually differs (`insertBefore` only moved nodes instead of `syncChildDomOrder` appending every leaf); do not call `updateTabDisplay`/`recomputeChildrenDimensions` more than once; coalesce `selectTab`/`setStacked`/`selectTabIndex` and only call when state actually changes. Example: modify tab children array and move only out-of-order nodes; update headers minimally; call one `updateTabDisplay` or leave headers in desired order; avoid re-appending already-positioned leaf containers.
- **Expected:** Same final structure/active/DOM parity, fewer added/removed DOM nodes and attribute writes; fewer `layout-change`/resize callbacks; lower settle time and changed frames. Leaf container `addedNodes/removedNodes` can drop from 6 to only moved positions (0 if order already matches; fixture B differs in order likely some moves). Header moves drop similarly. No 200 ms header animations if all headers reused; no `is-flashing`.
- **Risks:** Directly splicing `tabs.children` and DOM without calling `tabs.insertChild`/`removeChild` bypasses Obsidian's `insertChild` header insertion, `unlockTabWidths`, and `removeChild` active-tab bookkeeping; must maintain `parent` pointers, `activeTabGroup`, `currentTab`, `tabHeaderEls`, and `requestResize`. If you call `updateTabDisplay` once after manual order, it validates/reorders anyway (but minimal `insertBefore`); if you skip it, hidden leaf `style.display`/`is-active` classes may be stale. Multi-split fixtures need more care.
- **Proving metrics:** `leafContainers.addedNodes/removedNodes`, `headers.addedNodes/removedNodes`, `mutations.byAttribute.style/class`, `frames.changedCount`, `settleMs`, `validation.targetMatch`, `domMatch`; no `waapi` animation starts; `is-flashing` count 0.

### D. Direct state/DOM writes (bypass `WorkspaceTabs` DOM rewrite)

- **Method idea:** Set `tabs.children` order, `tabs.currentTab`, `leaf.parent` pointers, DOM order (`tabsInnerEl` headers / `tabsContainerEl` leaves) directly; toggle active classes (`mod-active`, `is-active`, leaf `mod-active`/`style.display`) and `ws.activeLeaf`/`activeTabGroup`; update `tabHeaderEls`; call minimal resize/save hooks; bypass `updateTabDisplay`, `selectTabIndex`, `setStacked`, `recomputeChildrenDimensions` (or call only the necessary pieces). Optionally use `updateSlidingTabs` only for stacked target.
- **Expected:** Zero header width/opacity animations, zero smooth scroll, zero style churn from `updateSlidingTabs` if unstacked; only intended class/display mutations. Lowest DOM churn and settle time. Final target/state validation can pass if invariants are faithfully reproduced.
- **Risks:** High: private invariants (`activeTabGroup`, `activeLeafEvents`, `layout-change`, `requestSaveLayout` debouncer, `requestResize`, `leaf.loadIfDeferred`, view resize, leaf history/activeTime, tab group ResizeObserver) may break; `WorkspaceTabs.hasLockedTabWidths`/`touchUnlockTabWidths`; plugins listening to `layout-change`/`active-leaf-change` may miss state; `updateHeader`/view state; future Obsidian versions. Needs strong final validation and `finally` restoration of any monkey patches. Test only as an upper-bound method or scoped micro-optimization.
- **Proving metrics:** `mutations.records` minimal; `waapiCount` 0; `smoothScrollCalls` 0; `isFlashing` 0; `headers/leafContainers` reused all, added/removed 0; `validation` passes (structure, active, activeTabSelected, domMatch, focusOk); no errors/warnings; `trace` still emits expected `active-leaf-change` if test cares.

### E. Transition suppression variants

- **Variants to compare:**
  1. current `beginNoTransitions` 500 ms (baseline);
  2. explicit `app.disableCssTransition()` in `try/finally` with immediate `enableCssTransition()` after method mutation (shorter hold; risks release before CSS transition naturally ends, but transition is none while applied; after enabling, transition may animate from old computed to new? Because properties already applied while transition none, enabling after changes generally does not start retroactive transitions; verify);
  3. `.no-transition` + temporary style override for animations (`animation: none !important`) — limited to CSS animations, does not affect WAAPI/smooth scroll; restoring style in `finally`;
  4. no suppression control (to measure what `.no-transition` actually buys).
- **Expected:** `.no-transition` reduces CSS transition churn (is-flashing color transition, resize handles, workspace padding) but has **no effect** on WAAPI header animations or stacked smooth scroll; timing differences only in transition-related computed style/frame changes; native `is-flashing` highlight and class removal at 750 ms remain.
- **Risks:** Obsidian's own `enableCssTransition` calls can clear the class early (startup/theme/sidedock); no refcount; class must be restored; popovers outside `.app-container` unaffected; `no-transition` on `appContainerEl` may interfere with unrelated UI; style element injection must be removed and can violate strict CSP if not allowed (Electron app allows inline style in app sheet? test).
- **Proving metrics:** computed-style `transitionProperty` on header container/leaf etc.; mutations by attribute; `isFlashing` add/remove timestamps; `app-container.no-transition` add/remove timestamps and whether removed before settle; `frames.changedCount`; CSS transition event count vs WAAPI count.

### F. Stacked-tab handling variants

- **Method idea (for a stacked target or stacked->unstacked fixture):**
  1. baseline `setStacked`/`selectTab`/`scrollIntoView`;
  2. override `tabs.scrollIntoView = () => {}` (instance or prototype) during switch; set `tabsContainerEl.scrollLeft = targetLeft` (behavior instant) after layout; remove override in `finally`;
  3. set `tabs.currentTab = desired` **before** calling `setActiveLeaf`, avoiding `selectTabIndex`'s re-selection/smooth scroll; update target `is-hidden`/`is-active`/display manually or with one `updateTabDisplay` while `scrollIntoView` is noop;
  4. avoid `setStacked` toggling when target stacked state equals current; for stacked target, call `setStacked(true)` only if needed and suppress its internal `scrollIntoView` before calling; test `setStacked` on a populated group vs empty/created group;
  5. direct DOM/stack handling (`mod-stacked`, interleaved header/container children, inline geometry) as a more aggressive variant.
- **Expected:** No `scrollIntoView` smooth calls; `scrollLeft` changes in <= a few instant steps, no progressive scroll frames; fewer `is-hidden` class toggles; fewer style attribute writes if skipping multiple `updateSlidingTabs`; zero or minimal WAAPI animations (note unstacking triggers 200 ms header expand/fade in non-stacked `updateTabDisplay`; avoiding that requires direct DOM or keeping headers in place until after? test).
- **Risks:** Breaking sticky offsets/sliding geometry if `updateSlidingTabs` is skipped or size changed (ResizeObserver recomputes later, potentially causing delayed style mutations); wrong active tab/scroll position; `onContainerScroll` hiding wrong non-current containers; `isStacked` state persisted via serialize (`e.stacked`); `hasLockedTabWidths`.
- **Proving metrics:** `smoothScrollCalls` (count & distance), `scrollLeft` per-frame deltas, `scrollFramesChanged`, `isHiddenToggles` per container, `styleWritesByProp` (`left/right/minWidth/maxWidth`), `activeAnimationMs`/`waapiCount`, `frames.changedCount`, `settleMs`, final `scrollLeft`/active visible state, validation.

### G. Avoid `revealLeaf` / `is-flashing`

- **Method idea:** Ensure main workspace switch uses `setActiveLeaf` + `loadIfDeferred` (not `revealLeaf`); compare a method that uses `revealLeaf` on the active leaf to quantify `is-flashing` cost.
- **Expected:** No `is-flashing` class add/remove, no 750 ms delayed class mutation, no 250 ms color/background transition; lower settle time/changed frames.
- **Risks:** `revealLeaf` also expands a collapsed root/opens mobile drawer and selects the tab; replacing it requires handling those cases if target is in a collapsed side/main root or mobile drawer. In desktop main root, `setActiveLeaf` already selects tab via `selectTabIndex`; in sidebar previously collapsed, expansion must be explicit if needed.
- **Proving metrics:** `isFlashingAdded/Removed` = 0, `isFlashingMs`, `frames.framesToFinal`, `settleMs`, `mutations` after 200/750 ms, target focus/active checks.

### H. Ordering/timing strategies

- **Method ideas:**
  - Update structure/order (and stacked state) **before** activating the target leaf; call `setActiveLeaf` exactly once at the end. This prevents `setActiveLeaf` from triggering a `selectTabIndex`/`updateTabDisplay`/scroll against an intermediate order.
  - Reuse leaves by stable ID / signature before touching DOM; avoid `setViewState` when `type|file` already matches; for changed files, batch parallel `setViewState` (baseline does) and don't call `loadIfDeferred` for already-loaded active leaf twice (`applyWorkspace` wait + activate).
  - Call `requestResize` / `requestUpdateLayout` at most once at the end; avoid `setStacked` auto-calling `requestUpdateLayout` in addition to later `requestResize`.
  - If a switch only changes active tab/order (no file/view changes), consider a "visual only" fast path that skips `setViewState`/`updateHeader` entirely (files unchanged) and updates classes/currentTab/DOM in one batch.
  - Test deferred loading vs eager loading for inactive leaves (current default `loadDeferred=true`), and whether loading after settle affects metrics.
- **Expected:** Fewer layout recomputations, fewer active/visual events, lower `methodMs`/`settleMs`, fewer mutation records; no change in correctness if final validation passes.
- **Risks:** Missing `layout-change`/`active-leaf-change` notifications that other plugins depend on; focus/cursor restore ordering; view resize not applied; race with async view loads (`setViewState` pending after return) causing later mutations/frames; deferred active leaf not loaded at validation. Ordering changes may alter `activeLeafEvents` timing.
- **Proving metrics:** `trace` event order and counts, `phases` (`firstMutationMs`, `lastVisualChangeMs`, `activeLeafChanges`, `layoutChanges`, `setViewStateCalls`, `createLeafCalls`), `timing.methodMs/settleMs`, `frames.framesAtResolve/framesAfterResolve`, late mutations after settle, `validation` fields.

### I. Header/pane reuse and header animation avoidance

- **Method ideas:** For fixture workspaces with same tab count but reordered leaves, keep header DOM order matching leaf order with minimal moves. For added/removed tabs, either accept 200 ms animation or temporarily detach/clean up old header before `updateTabDisplay` so clone-animation is skipped; or prevent `updateTabDisplay`'s non-stacked animation by making `tabsInnerEl.isShown()` false? **Do not** fake visibility in production, but as an experiment patch `tabs.tabsInnerEl` or intercept `Re`/`Element.animate` during apply to finish animations instantly (set `playbackRate`/`finish()` or replace widths/opacity directly) — measure how much of settle/changed frames is due to the 200 ms animation vs view loading.
- **Risks:** `Re` completion callbacks detach clones or restore flex; tampering with animations can leave detached/extra nodes or incorrect flex; `Bi` WeakMap state; direct header removal could desync `leaf.tabHeaderEl`; leaving old headers after updateTabDisplay produces stale DOM.
- **Do not ship animation interception.** `Re(el, descriptor, complete)` calls `el.animate(...)` first and stores the animation plus completion callback in the `Bi` WeakMap afterward. Synchronously calling `finish()`/`cancel()` on that returned animation before `Re` returns bypasses the `onfinish` handler that restores `style.flex` and strips the fill-forwards width, leaving tab headers permanently pinned at measured pixel widths. Omux's switch guard previously did this; the production guard no longer wraps tab-header `animate`, and any benchmark that suppresses WAAPI must be treated as an experiment, not an optimization to port.
- **Proving metrics:** `waapiCount`, `waapiDurationMs`, `activeAnimationMs`, `frames.framesToFinal`/`settleMs`, `headers.addedNodes/removedNodes/newDuringRun`, delayed detach events; final DOM parity (`domMatch`).

---

## 6. Recommended harness metrics and instrumentation

Current renderer already captures useful churn: per-frame signature (live tree + header/leaf DOM order, flags, rects, visibility), MutationObserver totals/byAttribute/byCategory, leaf/header/container identity, event trace, timing/phases (`tests/bench/workspace-switch/renderer.js:167-247, 376-500, 1008-1080, 1200-1280`). Current gaps for animation research are: no per-animation/WAAPI/CSS-transition tracking, no smooth-scroll detection, no stacked `scrollLeft`/inline-style geometry in signature, no specific class transition tracking (`is-flashing`, `is-hidden`, `mod-stacked`), and no explicit "settled while animations are still active" check.

### 6.1 DOM selectors and elements to instrument

Restrict to main root (`ws.rootSplit.containerEl` / `.workspace-split.mod-root`), and optionally separately observe `.app-container` for suppression state:

| Target | Selector / lookup | What to observe |
| --- | --- | --- |
| App container | `.app-container` | `classList` (`no-transition` add/remove timestamp), computed transition state |
| Main root | `.workspace-split.mod-root` | subtree mutation observer, size/rect |
| Tab group | `.workspace-tabs` (via `leaf.parent.containerEl`; classes `mod-stacked`, `mod-active`, `mod-top`, `mod-visible`) | `isStacked`, `currentTab`, class changes, `tabHeaderEls` order |
| Header container | `.workspace-tab-header-container`, `.workspace-tab-header-container-inner` | child order/moves, padding transition, `clientWidth` |
| Tab header | `.workspace-tab-header` (`is-active`, `mod-active`, `is-flashing`, `is-highlighted`, `mod-unknown`, `mod-external-file`, `data-type`) | class list, text/aria-label, inline `style` (`width`, `opacity`, `flex`, `left`, `right`, `display`), rect, WAAPI animations |
| Tab container | `.workspace-tab-container` (stacked carousel scroll container) | `scrollLeft`, `scrollWidth`, `clientWidth`, `style`, `getAnimations()`, scroll events |
| Leaf container | `.workspace-leaf` (`mod-active`, `is-hidden`, `is-highlighted`) | class list, `style.display`/`data-display`, inline `left/minWidth/maxWidth`, rect, visibility |
| Leaf content | `.workspace-leaf-content`, `.view-content`, `.view-header` | DOM child node mutations, geometry changes, `data-type` |
| Tab group / leaf parse | live `WorkspaceTabs` / `WorkspaceLeaf` fields | `isStacked`, `currentTab`, `hasLockedTabWidths`, `children` order, `tabHeaderEls`, `activeLeaf`, `activeTabGroup`, `layoutItemQueue.length`, `layoutReady` |

### 6.2 Per-frame metrics to add

Capture at each rAF (or on demand at settle) in main root:

- **Geometry:** `getBoundingClientRect()` for each header and leaf (already in `domVisual`), plus `offsetWidth/offsetHeight`, `clientWidth`, `scrollWidth/scrollHeight`, and `scrollLeft` for `.workspace-tab-container` and `.workspace-tab-header-container-inner`. Record deltas per frame (max header rect delta, max leaf rect delta, max scrollLeft delta).
- **Inline styles:** fingerprint `style.left/right/minWidth/maxWidth/width/flex/opacity/display/transform/overflow` on headers and leaf containers; count changes by property. This catches `updateTabDisplay` width/opacity animations and `updateSlidingTabs` writes even when rects are identical.
- **Classes:** include `is-flashing`, `is-hidden`, `mod-stacked` (and existing `mod-active`, `is-active`) in the frame flags/hash; count add/remove events per class using MutationObserver `attributeOldValue: true` on class.
- **Animations:** per frame call `el.getAnimations({subtree:true})` on main root (or `document.getAnimations()` filtered to main root) and record:
  - total active animations, max concurrent;
  - per animation: `constructor.name`/`effect.getTiming().duration`, `playState`, target class/selector, keyframe property names (`effect.getKeyframes()`);
  - distinguish CSS transitions (`CSSTransition`), CSS animations (`CSSAnimation`), WAAPI (`Animation` with `element.animate`), smooth scroll (`ScrollTimeline` not used here; scroll has no WAAPI animation, so detect via scroll calls/scrollLeft deltas).
- **Visibility:** current `isElementVisible` in renderer is good for leaf display; also include computed `display`/`opacity`/`transform` values where practical.
- **Focus:** existing `focusInfo` is enough; add whether active element is inside active header if focus moves to tab header (not typical).

### 6.3 Event/API spies to add

Keep existing spies (`setActiveLeaf`, `revealLeaf`, `createLeafInParent`, `getLayout`, leaf `setViewState`/`detach`) and add optional, restored-in-finally spies limited to the observation window:

- **Tab group methods** (look up constructor/instance from live `tabs`; guard absence):
  - `scrollIntoView(index)` — record start/duration, `tabsContainerEl.scrollLeft` before/after, `isStacked`; tag calls with `behavior:"smooth"`.
  - `setStacked(stacked)` — record before/after `isStacked`, `currentTab`, call timing.
  - `selectTab(tab)` / `selectTabIndex(index)` — record index and whether it changed `currentTab`.
  - `updateTabDisplay()` / `recomputeChildrenDimensions()` / `updateSlidingTabs()` / `onContainerScroll()` — count calls and duration; `updateSlidingTabs` call count is a direct proxy for inline style churn.
- **Workspace methods:** `onLayoutChange`, `updateLayout`, `requestResize`, `requestUpdateLayout`, `changeLayout`, `disableCssTransition`/`enableCssTransition`, `saveLayout`/`requestSaveLayout` (already maybe not patched; add counts, no need to await).
- **Leaf methods:** `updateHeader`, `loadIfDeferred`, `open`, `setViewState` (exists), `detach` (exists).
- **Scroll/WAAPI primitives** (scope carefully; restore in `finally`; note this affects timing):
  - `tabsContainerEl.scrollTo` / `Element.prototype.scrollTo` — record calls with `behavior`, `left`, `top`, and whether target is within main root.
  - `Element.prototype.scrollIntoView` — record calls with options.
  - `Element.prototype.animate` (or `HTMLElement.prototype.animate`) — record call target selector/class, duration, easing, properties, and returned animation `finished`/`cancel`; this catches `Re`'s 200 ms header animations and allows counting them even if they finish before a frame query.
  - `window.setTimeout` should not be globally patched (noisy), but record known delayed effects via class mutation timestamps (`is-flashing` +750 ms, clone detach +200 ms). If desired, patch `Hs`-equivalent impossible; use observer timestamps and `isFlashing`.
- **CSS events:** optional `transitionrun`/`transitionstart`/`transitionend`/`transitioncancel` and `animationstart`/`animationend` listeners on main root in capture phase; count by target/property. These do not fire for WAAPI element.animate, so pair with `Element.animate` spy.
- **Workspace events:** existing `layout-change` and `active-leaf-change`; consider `resize` and `file-open` for context.

### 6.4 Settle / stability criteria improvements

Current settle: 2 stable rAF signatures + 40 ms since last main mutation (`tests/bench/workspace-switch/README.md`, renderer ~1200-1265). Missing churn can defeat this:

- A running WAAPI width/opacity animation changes header rects each frame, so `domVisual` catches it, but `is-flashing` class color transition is not in signature; add `is-flashing` (and ideally computed backgrounds) or wait for animations.
- Smooth scroll may change `scrollLeft` and `is-hidden` classes; include `scrollLeft` and `is-hidden` in signature and require `mainRoot.getAnimations({subtree:true}).length === 0` (after excluding infinite/ambient animations like loaders/spinners) OR explicitly record `settledWhileAnimating: true` rather than silently declaring settled.
- Late mutations: header clone detach at ~200 ms, `is-flashing` removal at 750 ms. Record `mutationsAfterSettle` (observer stays connected for a grace window, e.g. 800-1000 ms after nominal settle, or count known timers). If keeping budget small, at least track `lateMutationCount`/`maxAnimationEndMs` and flag samples whose `settleMs` is shorter than Observed animation durations.
- Record `settledWithActiveAnimations` and `settledWithPendingScroll` (scrollLeft changed in last X frames or smooth scroll spy active) flags so comparisons aren't skewed by early settle.

### 6.5 Recommended metric definitions (minimal set)

Add per sample (or compute from trace) alongside existing fields:

| Metric | Definition | Proves |
| --- | --- | --- |
| `waapiCount` / `waapiDurationMs` / `activeAnimationMs` | `Element.animate` calls in main root; sum of durations; frames with active animations × frame interval | Header add/remove 200 ms animations, any WAAPI motion |
| `maxConcurrentAnimations` | max `getAnimations({subtree:true}).length` per frame | Visual churn intensity |
| `smoothScrollCalls` / `smoothScrollDistancePx` / `scrollFramesChanged` / `maxScrollLeftDelta` | scrollTo/scrollIntoView calls with smooth behavior, total | Stacked carousel smooth scroll avoidance |
| `scrollLeft` timeline | per-frame `.workspace-tab-container` scrollLeft (and header inner) | Carousel movement even when rects don't change |
| `isFlashingAdded` / `isFlashingRemoved` / `isFlashingPresentAtSettle` | class mutation counts/timestamps | `revealLeaf` flash cost |
| `isHiddenToggles` | class add/remove count on `.workspace-leaf` in stacked groups | Carousel visibility churn |
| `styleWritesByProp` | count of `style` attr mutations/old-value diffs by property (`left`, `right`, `minWidth`, `maxWidth`, `width`, `opacity`, `flex`, `display`, `transform`) | `updateSlidingTabs`/tab animation/style churn |
| `classChangesByName` | add/remove counts for `is-active`, `mod-active`, `is-flashing`, `is-hidden`, `mod-stacked`, `no-transition` | Active state/DOM churn |
| `headerOrderChanges` / `leafOrderChanges` | number of order-diff frames or move records (node already in root moved) | Reordering churn (vs creation) |
| `headers/leafContainers` `addedNodes`/`removedNodes`/`newDuringRun` (already) plus `movedNodes` | distinguish move vs create/remove | Redundant DOM moves (`syncChildDomOrder`) |
| `delayedMutationMaxMs` / `lateMutationCount` | mutations after method resolve (and after nominal settle) with timestamps | Clone detach (200 ms), is-flashing (750 ms) |
| `settledWhileAnimating` | boolean flag when settle detected with active animations or recent smooth scroll | Instrumentation bias / premature settle |
| `noTransitionClass` add/remove timestamps | `.app-container` class mutation timestamps | Whether `.no-transition` is actually active during visual changes and when removed |

Also retain: `frames.changedCount`, `frames.framesToFinal`, `frames.samples`, `timing.settleMs/totalMs`, `mutations.records/byAttribute/byCategory`, `leaves`/`headers`/`leafContainers` reuse counts, `trace` event ordering, `validation` (structure/active/dom/focus).

### 6.6 Recommended instrumentation order for a method test

1. At observation start (before method): snapshot baseline classes/scrollLeft/geometry and confirm `.app-container.no-transition` state; install spies/observers; record initial `document.getAnimations()` count.
2. During method and settle: rAF frames including scroll/style/class/animation state; MutationObserver also records `attributeOldValue` for `class`/`style`/`data-display`.
3. On method resolve: do not stop observing; wait for visual settle and (for animation research) either an animation-quiet window or record `settledWhileAnimating` and late mutations up to a bounded grace period.
4. Final validation: read final live tree/DOM plus computed visibility and stacked `scrollLeft`/`is-hidden` state; verify target match independently of method internals. Restore all spies/exceptions in `finally`.

---

## 7. Key confidence notes and edge cases

- **High:** `WorkspaceTabs` DOM/class/method behavior, `updateTabDisplay` 200 ms `Re` animations, `scrollIntoView` smooth scroll, `updateSlidingTabs` inline writes, `onContainerScroll` `is-hidden`, `.app-container.no-transition` CSS semantics, `changeLayout` clear+rebuild, `revealLeaf`/`Hs` `is-flashing`, `Re` not consulting reduced motion, core workspaces plugin using `changeLayout`.
- **Medium:** Whether a given inline style write always produces a MutationObserver record (depends on whether the serialized attribute changes); Chromium smooth-scroll duration and whether browser-level reduced-motion settings alter native smooth scroll; exact visual frame count/behavior in the headless `200x150` window (layout `isShown()`/`clientWidth` conditions differ from a normal desktop window; `Math.max(300, clientWidth - headers)` in stacked mode can dominate and make stacked layout geometry noisy).
- **Low / unverified:** Behavior of themes/plugins that add their own CSS transitions/animations or consume `--animation-dur`; runtime timing of `setTimeout`s and `requestAnimationFrame` in the headless Electron build; whether `cleanupStaleTabHeaders` cancels a clone animation early in all cases.

### Open questions for follow-up harness methods

- Does fixture B differ in leaf order/stacked state? Current fixtures are 6 tabs markdown; add a stacked fixture and a tab-add/remove fixture to observe the header 200 ms animation and unstacking header animation paths.
- Does the current `domVisual` normalization mask stacking? It currently records leaf `visible` and rects, but not `.workspace-tabs.mod-stacked` or `.workspace-leaf.is-hidden` separately (leaf `visible` may capture display:none; `is-hidden` still produces class/style mutations). Add flags to signature so identical geometry with different stacking classes cannot hash equal.
- Does `pause`/`finish()` of WAAPI animations from a method produce a cleaner settle or hide real user-visible churn? Treat as instrumentation/experiment, not production behavior.
- Whether bypassing `updateTabDisplay`/`tabs.children` is version-fragile enough to avoid for production; keep direct-write methods as measurement controls until proven with target validation across split/stacked fixtures.
