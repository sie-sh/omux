---
updated: 2026-12-30
---

# Obsidian interop

All private/unofficial Obsidian access is confined to host modules.

- `WorkspaceInterop` owns scoped `setActiveLeaf` suppression, the post-apply focus guard, native sidebar collapse/expand hooks, resize requests, sidebar-open tracing, and global-search interception.
- Window scope: workspace capture/apply reads only `rootSplit`/`layout.main`; sidebar capture/apply reads only `leftSplit`/`rightSplit`/`layout.left`/`right`. Popout/floating roots are not modeled; native workspace mirroring writes only `main`/`active`. See the [popout scope audit](<../sprint/26.12.30 popout-audit/README.md>).
- Runtime checks guard optional/private APIs at the call site (`canCreateView`, optional `requestResize`/`getLeafById`/`saveLayout`, reconcile method checks). Structurally required methods throw a logged apply failure rather than silently updating only the model. Public/unofficial usage is documented in [Obsidian API support](../research/obsidian-api-support.md).
- Public methods are wrapped only where needed to observe behavior Obsidian does not emit events for, notably `WorkspaceSidedock.collapse()`/`expand()` and global search. Wrappers restore originals and check identity before restoring.
- Sidebar-open tracing wraps the workspace leaf-creation methods only for diagnostics; it is gated by debug logging so disabled runs skip stack capture, tree scans, and session-log writes. It observes opens and does not perform the preset prune.
- `src/host/switch-motion.ts` installs temporary wrappers on main-area tab scroll/geometry/WAAPI methods for one workspace apply and restores them in `finally`; `beginNoTransitions()` in `src/host/transitions.ts` temporarily adds `.app-container.no-transition`; `withInstantSidedockAnimation` temporarily overrides one desktop sidedock's `containerEl.animate` for a single `expand()`/`collapse()` call and restores it in `finally`. These are scoped apply guards, not persistent event hooks.

## Focus guard

Third-party sidebar views can call `setActiveLeaf` asynchronously after mount, moving focus from the main note into the sidebar. The guard exists to keep sidebar switching from stealing focus:

- During leaf creation, `suppressSidebarActivation` ignores sidebar-targeted `setActiveLeaf` calls.
- After a successful apply started from a main leaf, `installFocusGuard` ignores passive sidebar activation, cancels on pointer/key input or explicit `focus: true`, and restores the original method on timeout.
- Global search routing cancels the guard because it intentionally focuses a Search leaf.
- The guard is skipped on mobile and installed only for applicable sidebar switches; it never blocks deliberate sidebar focus.

The guard is scoped, not global. Deliberate sidebar focus continues to work.

## Native sidebar events

Obsidian does not emit `layout-change` for sidedock `collapse()`/`expand()`, and does not expose a public event for them. `hookSidebarToggle` wraps those public methods to notify open-state capture when the collapsed state changes. The hook is restored on unload.
