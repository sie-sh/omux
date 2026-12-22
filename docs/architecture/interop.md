# Obsidian interop

All private/unofficial Obsidian access is confined to host modules.

- `WorkspaceInterop` owns scoped `setActiveLeaf` suppression, the post-apply focus guard, native sidebar collapse/expand hooks, resize requests, and global-search interception.
- `probeSidebarCapabilities` classifies every used API as public or unofficial and reports presence at runtime. The API boundary is documented in [Obsidian API support](../research/obsidian-api-support.md).
- Public methods are wrapped only where needed to observe behavior Obsidian does not emit events for, notably `WorkspaceSidedock.collapse()`/`expand()` and global search. Wrappers restore originals and check identity before restoring.
- Sidebar-open tracing wraps the workspace leaf-creation methods only for diagnostics; it is gated by debug logging so disabled runs skip stack capture, tree scans, and session-log writes. It observes opens and does not perform the preset prune.

## Focus guard

Third-party sidebar views can call `setActiveLeaf` asynchronously after mount, moving focus from the main note into the sidebar. The guard exists to keep sidebar switching from stealing focus:

- During leaf creation, `suppressSidebarActivation` ignores sidebar-targeted `setActiveLeaf` calls.
- After a successful apply started from a main leaf, a short guard ignores passive sidebar activation, cancels on user input or explicit `focus: true`, and restores the original method on timeout.
- Global search routing cancels the guard because it intentionally focuses a Search leaf.

The guard is scoped, not global. Deliberate sidebar focus continues to work.

## Native sidebar events

Obsidian does not emit `layout-change` for sidedock `collapse()`/`expand()`, and does not expose a public event for them. `hookSidebarToggle` wraps those public methods to notify open-state capture when the collapsed state changes. The hook is restored on unload.
