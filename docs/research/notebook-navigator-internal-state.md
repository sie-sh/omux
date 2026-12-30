---
updated: 2026-12-30
---

# Notebook Navigator: internal state, mount cost, and restore/reveal behavior

> **Historical baseline.** This study of Notebook Navigator 3.6.2 was collected before the Omux clean-room rewrite. The third-party findings remain reference input, but `omux:` line references and implementation claims below describe the pre-rewrite code. Current Omux host paths are `src/host/obsidian-host.ts`, `src/runtime/sidebar-runtime.ts`, `src/host/reconcile/`, `src/host/interop.ts`, `src/host/pane-state.ts`, and `src/host/switch-motion.ts`; current behavior is documented in [Sidebar presets](../product/sidebar-presets.md). The focus guard now exists in `WorkspaceInterop.installFocusGuard` and is installed by `SidebarController` after applicable switches; main-note focus is restored in the host apply path.

Research for Omux sidebar preset capture/apply. Source inspected, not the compiled `main.js`.

- Repository: https://github.com/johansan/notebook-navigator
- Clone: `/home/sisi/src/obsidian/ref/notebook-navigator`
- Commit: `4741e03ad567fd6260c07bf8568c94fb33965a3e` (2026-12-19)
- Plugin version: `3.6.2` (`manifest.json:1-5`)
- Public API version: `2.0.0` (`src/api/version.ts:29-36`)

Notation: `src/...` paths are relative to the Notebook Navigator clone root. Paths prefixed with `omux:` are relative to `/home/sisi/src/obsidian/omux`.

---

## 1. Internal state: where it lives and exact shapes

### 1.1 Storage containers

Notebook Navigator has four relevant layers. None of the persisted UI state is per-view or per-sidebar-preset; every navigator leaf reads and writes the same vault-local keys/settings.

| Layer | Scope / sync | What it stores | Source |
|---|---|---|---|
| `data.json` (Obsidian `Plugin.loadData`/`saveData`) | Per-vault plugin data, normally synced by Obsidian Sync | Settings, vault profiles, shortcuts/favorites, pinned notes, metadata maps, sorting/filter/behavior settings | `src/services/settings/PluginSettingsController.ts:362-385,988-1013` |
| Vault-scoped localStorage (`app.loadLocalStorage` / `app.saveLocalStorage`) | Per vault, device-local, not synced | Expanded/collapsed UI, selection, pane sizes, UX toggles, recent notes/icons, local setting mirrors, version markers | `src/utils/localStorage.ts:41-120`; keys in `src/types.ts:327-390` |
| IndexedDB | Per vault (`appId`), device-local rebuildable cache | Per-file records, previews, feature-image blobs, presentation readings; not navigation UI state | `src/storage/IndexedDBStorage.ts:103-104`; stores documented in `docs/storage-architecture.md:47-64` |
| In-memory React context/module state | Current process / view instance | Pane focus, active single-pane view, search query, virtualizer scroll positions/pending scrolls, selection history, navigation/tag/property trees, auto-reveal state | See sections below |

`localStorage` is a thin wrapper over Obsidian's vault-specific APIs, not `window.localStorage`; it serializes via Obsidian and uses `saveLocalStorage(key, null)` to clear (`src/utils/localStorage.ts:66-119`). It must be initialized with the `App` instance at plugin load (`src/main.ts:431-432`).

Important: settings marked local by per-setting sync mode are explicitly omitted from `data.json` and kept in localStorage instead (`src/services/settings/PluginSettingsController.ts:1003-1010`; local/mirror table in `src/services/settings/syncModeRegistry.ts:319-387`). Sync-mode defaults are `synced` on first launch, with legacy local defaults for a set of settings on upgraded installs (`src/services/settings/PluginSettingsController.ts:1290-1306`; setting IDs in `src/settings/types.ts:89-118`).

### 1.2 Folder/tag/property expansion and collapse (localStorage)

`ExpansionProvider` loads five sets once when the React tree mounts and persists every change (`src/context/ExpansionContext.tsx:258-306`):

| Key (`src/types.ts:327-390`) | Value shape | Notes |
|---|---|---|
| `notebook-navigator-expanded-folders` | `string[]` of folder paths | Root is `'/'`. First launch seeds `['/']` when `showRootFolder` is on (`src/main.ts:718-722`). |
| `notebook-navigator-expanded-tags` | `string[]` of normalized tag paths | |
| `notebook-navigator-expanded-properties` | `string[]` of property node IDs | |
| `notebook-navigator-expanded-virtual-folders` | `string[]` of virtual folder IDs | Missing value defaults to `['tags-root', 'properties-root']` (`src/context/ExpansionContext.tsx:270-272`; IDs at `src/types.ts:61,67`). |
| `notebook-navigator-collapsed-list-groups` | `string[]` of list group collapse keys | Collapse keys have the form `scope=<folder\|tag\|property>:...;group=<grouping>;id=<encoded group id>` (`src/utils/listGroupCollapse.ts:63-93`). |

Shortcuts/recent section expansion is separate and stored as strings `'1'`/`'0'`:

- `notebook-navigator-shortcuts-expanded` (defaults true unless `'0'`) and `notebook-navigator-recent-notes-expanded` (defaults false) (`src/hooks/navigationPane/useNavigationPaneShortcutState.ts:76-89`; writes at `src/hooks/navigationPane/useNavigationPaneTreeInteractions.ts:383-401`).

Pinned-section collapse is not in `ExpansionContext`:

- `notebook-navigator-collapsed-pinned-contexts`: `Partial<Record<\`${'folder'|'tag'|'property'}:${string}\`, boolean>>`, for example `{"folder:/Projects": true}`. Keys are `<NavigatorContext>:<target>` (`src/types.ts:114-124`; `src/utils/recordUtils.ts:158-172`). Read/written in `PluginPreferencesController` (`src/services/settings/PluginPreferencesController.ts:188-223`).

There is no persisted "expanded folders" copy in `data.json`; expansion is device-local only.

### 1.3 Selection: folder/tag/property and selected/focused file (localStorage)

Initial state is built from localStorage on mount in `loadInitialSelectionState` (`src/context/selection/useSelectionProvider.ts:132-228`):

| Key | Value shape | Meaning |
|---|---|---|
| `notebook-navigator-selected-folder` | `string` folder path | Cleared when property/tag is selected. |
| `notebook-navigator-selected-tag` | `string` normalized tag path | Cleared when folder/property is selected. |
| `notebook-navigator-selected-property` | `string` property node ID | Only restored when `settings.showProperties`; invalid values are removed (`src/context/selection/useSelectionProvider.ts:152-166`). |
| `notebook-navigator-selected-file` | `string` file path | Primary/fallback selected file. |
| `notebook-navigator-selected-files` | `string[]` file paths | Multi-selection set; first valid saved path becomes `selectedFile` if `selectedFileKey` is absent (`src/context/selection/useSelectionProvider.ts:168-188`). |

Persistence (`src/context/selection/useSelectionProvider.ts:596-653`):

- `selectedFolder` path is written on change.
- `selectedTag` and `selectedProperty` are written on change.
- `selectedFile`/`selectedFiles` are **not** written while auto-select is pending; they are written after it resolves.
- `persistStoredValue` removes the key when the value is `null` or an empty array (`src/context/selection/useSelectionProvider.ts:114-130`). So absence means "no persisted value", not an empty string.
- The API mirror (`selection.updateNavigationState` / `updateFileState`) is also updated from these effects (`src/context/selection/useSelectionProvider.ts:652,677-681`).

`selectionType` is derived, not stored separately: property wins, then tag, then folder, otherwise vault root (`src/context/selection/useSelectionProvider.ts:190-200`).

The `SelectionState` also has non-persisted in-memory fields: `anchorIndex`, `lastMovementDirection`, `isRevealOperation`, `isFolderChangeWithAutoSelect`, `isKeyboardNavigation`, `isFolderNavigation`, `revealSource`, `navigationHistory`, `navigationHistoryIndex` (`src/context/selection/types.ts:32-48`). History is therefore lost on remount.

There is no distinct persisted "focused DOM element" or per-leaf focused file. The selected file is the list-pane primary selection; navigator focus lives in `UIState` memory (below) and DOM focus (`src/hooks/useNavigatorEventHandlers.ts:87-151`).

### 1.4 Scroll positions (not persisted)

No scroll offset is persisted to `data.json`, localStorage, or IndexedDB:

- Navigation and list pane scroll state is TanStack Virtual + `pendingScrollRef` in memory (`src/hooks/useNavigationPaneScroll.ts:162-176`; `src/hooks/useListPaneScroll.ts:1137-1290`). A repo search finds only live `scrollTop` adjustments, no scroll storage keys.
- Scroll is reconstructed from selection/reveal, not restored from a stored offset:
  - Navigation pending scroll requests are path + item type + intent (`src/hooks/useNavigationPaneScroll.ts:92-108`; docs also summarize this in `docs/scroll-orchestration.md`).
  - List reveal scrolls wait for index version/container readiness; on `selectionState.revealSource === 'startup'`, reveal alignment is forced to `center` (`src/hooks/useListPaneScroll.ts:1184-1206`).
  - `requestScroll` for navigation uses `align: 'center'` on startup only when `settings.startView === 'navigation'`, otherwise `'auto'` (`src/hooks/useNavigatorReveal.ts:512-516`).
  - The list pane handles `isRevealOperation` by queuing a `reveal` request and clearing the flag (`src/hooks/useListPaneScroll.ts:1637-1649`).

So Omux cannot restore a meaningful scroll position by seeding localStorage; the plugin derives it from selection/active-file reveal. Raw DOM `scrollTop` snapshots are especially fragile because both panes are virtualized and their scroll containers do not exist/complete until storage is ready and rows are measured (`src/components/NotebookNavigatorContainer.tsx:74-107`; `src/hooks/useNavigationPaneScroll.ts:178-220`; `src/hooks/useListPaneScroll.ts:1294+`).

### 1.5 Pinned notes, shortcuts/favorites, recent notes

**Pinned notes** are global settings in `data.json`:

- `settings.pinnedNotes`: `Record<filePath, { folder: boolean; tag: boolean; property: boolean }>` (`src/types.ts:126-130`; default at `src/settings/defaultSettings.ts:414`).
- Toggling mutates `settings.pinnedNotes` and persists via settings save (`src/services/metadata/FileMetadataService.ts:372-399`; settings save path in `src/services/settings/PluginSettingsController.ts:988-994`).
- Pinned status is context-aware: folder, tag, and property views can each show a different pinned subset.

**Shortcuts ("favorites")** are per-vault-profile settings in `data.json`:

- `settings.vaultProfiles[].shortcuts: ShortcutEntry[]` (`src/settings/types.ts:703-719`; `src/context/ShortcutsContext.tsx:159-165`).
- Entry union (`src/types/shortcuts.ts:57-134`):
  - folder: `{ type: 'folder', path, alias? }`
  - note: `{ type: 'note', path, alias? }`
  - tag: `{ type: 'tag', tagPath, alias? }`
  - property: `{ type: 'property', nodeId, alias? }`
  - periodic: `{ type: 'periodic', kind, alias? }`
  - search: `{ type: 'search', name, query, provider, startTarget? }`
- Mutations update the active profile through `updateSettings` (`src/context/ShortcutsContext.tsx:282-303`), so they go to `data.json`, not localStorage.
- There is no separate "favorites" store; shortcuts are the favorites mechanism.

**Recent notes/icons** are vault-local and per-profile:

- `notebook-navigator-recent-notes`: normally `Record<vaultProfileId, string[]>`; legacy value was a bare `string[]` and is normalized into the map (`src/services/RecentStorageService.ts:152-210,270-284`).
- `notebook-navigator-recent-icons`: normalized icon map, persisted after debounce (`src/services/RecentStorageService.ts:212-225,286-298`).
- `recentNotesCount`, visibility, and pin-with-shortcuts behavior live in `settings` (`src/settings/types.ts:836-844`).

**Tag metadata/filtering** is in `data.json`, not a separate favorites list:

- Tag colors/icons/backgrounds, hidden tags, tag sort order, tag shortcuts, etc. (`src/settings/types.ts:860-877,1056-1067`).
- `hiddenTags` etc. live in `VaultProfile` (`src/settings/types.ts:703-719`).
- Tag/property trees themselves are derived from cached file tags/properties in memory; only settings and expansion sets persist (`src/context/StorageContext.tsx:173-190`; `src/hooks/navigationPane/data/useNavigationPaneTreeSections.ts:224-237,306,340-436,633-710`).

### 1.6 Active view/tab, search, sorting/filter state

**Active view / pane focus:**

- `UIState` in memory: `focusedPane: 'navigation' | 'files' | 'search'`, `currentSinglePaneView: 'navigation' | 'files'`, pane width/container width, dual-pane effective mode, orientation, `pinShortcuts` (`src/context/UIStateContext.tsx:38-53`).
- Initial `focusedPane` and `currentSinglePaneView` come from `settings.startView` (`src/context/UIStateContext.tsx:34-36,116-135`), which is in `data.json` (`src/settings/types.ts:754-756`). The active pane/view is **not** separately persisted; it resets to `startView` on remount.
- Navigation pane width/height are persisted as numbers: `notebook-navigator-navigation-pane-width` or `...-height` depending on orientation (`src/utils/paneSizing.ts:31-45`; `src/hooks/useResizablePane.ts:65-74,115-119`; initial UI state also reads width at `src/context/UIStateContext.tsx:116-125`). `NotebookNavigatorContainer` reads the same key again for its skeleton (`src/components/NotebookNavigatorContainer.tsx:52-72`).
- `dualPane` is a setting mirrored to `notebook-navigator-dual-pane` (`'1'`/`'0'`); orientation, narrow-sidebar fields, etc. have local mirrors (`src/services/settings/syncModeRegistry.ts:353-387`; `src/types.ts:337-344`).

**Search/filter:**

- `searchActive` persists in `notebook-navigator-ux-preferences`; the actual search query does not. `searchQuery` is `useState('')` in `useListPaneSearch` (`src/hooks/useListPaneSearch.ts:184-189`) and is cleared when search is deactivated (`src/hooks/useListPaneSearch.ts:240-244`).
- `notebook-navigator-ux-preferences` shape: `{ searchActive: boolean; includeDescendantNotes: boolean; showHiddenItems: boolean; pinShortcuts: boolean; showCalendar: boolean }` (defaults at `src/services/settings/uxPreferences.ts:24-59`; load/persist at `src/services/settings/PluginPreferencesController.ts:160-169,225-235,676-693`). `includeDescendantNotes` is also a synced setting with a local UX mirror (`src/services/settings/syncModeRegistry.ts:211-247,349-352`).
- Saved search shortcuts are in `vaultProfiles[].shortcuts` (`type: 'search'`, with `name`, `query`, `provider`, optional `startTarget`) (`src/types/shortcuts.ts:95-104`) and therefore persisted in `data.json`.
- Sorting/grouping/filtering settings in `data.json` include `folderSortOrder`, `tagSortOrder`, `propertySortOrder`, `defaultFolderSort`, `defaultFolderSortPropertyKey`, `noteGrouping`, `defaultListMode`, `includeDescendantNotes`, `filterPinnedByFolder`, etc. (`src/settings/types.ts:845-923`), plus per-selection overrides:
  - `folderSortOverrides: Record<folderPath, ListSortOverrideValue>`
  - `tagSortOverrides: Record<tagPath, ListSortOverrideValue>`
  - `propertySortOverrides: Record<nodeId, ListSortOverrideValue>`
  - tree/child ordering maps and appearance maps (`src/settings/types.ts:1036-1085`; override resolution in `src/utils/sortUtils.ts:798-815`).
- `ListSortOverrideValue` is a `SortOption` string or `{ option, propertyKey? }` (`src/settings/types.ts:154-194`).
- Folder/tag/property sort orders are in the local-mirror table too (`src/services/settings/syncModeRegistry.ts:319-348`); depending on `syncModes` they may be local-only and omitted from `data.json` (`src/services/settings/PluginSettingsController.ts:1003-1010`).

**Pinned shortcuts max height:** `notebook-navigator-pinned-shortcuts-max-height` number, removed when expanded to content (`src/components/navigationPane/NavigationPaneContent.tsx:214-220,322-328`). **Section order:** `notebook-navigator-section-order` array of section IDs (`src/components/navigationPane/NavigationPaneContent.tsx:339-342`; `src/hooks/useNavigationRootReorder.tsx:488-497`).

**Per-vault behavior:** `data.json` is the plugin's vault data file; vault-scoped localStorage is keyed through Obsidian's vault-specific methods, so different vaults do not share it (`src/utils/localStorage.ts:36-51`). Neither is scoped per navigator leaf. Multiple navigator views write the same selection/expansion keys and share `data.json` settings.

---

## 2. Mount performance: what happens on every sidebar view open

### 2.1 View lifecycle and what is once vs. every mount

**Once per plugin load (`Plugin.onload` / startup), not per view:**

- Initialize localStorage wrapper, icon registration, language service, schedule IndexedDB database initialization, load settings from `data.json`, load per-device UX preferences, initialize services/recent data/view registration/workspace events (`src/main.ts:430-535,703-937`).
- Register the navigator view provider lazily (`src/main.ts:820-826`).
- After layout ready: run homepage/folder-note startup work, icon/style hooks, calendar placement (`src/main.ts:871-937`). On first launch only, `activateNavigatorView()` creates the navigator leaf (`src/main.ts:869,883`; `HomepageController.ts:118-133`). On normal warm starts Obsidian restores the leaf from the workspace layout.

**Every time a `NotebookNavigatorView` is opened:**

- `onOpen` sets up container classes/SVG filters, registers a settings listener, calls `plugin.refreshIconList()`, creates a new React root, and renders the full provider stack (`src/view/NotebookNavigatorView.tsx:166-227`).
- `setupNotebookNavigatorViewContainer` empties the container, adds classes, applies Android font compensation, ensures SVG filters (`src/view/NotebookNavigatorView.tsx:51-71`).
- `refreshIconList` re-reads Obsidian's icon ID list and, if changed, invalidates icon caches (`src/main.ts:391-404`; `src/utils/iconizeFormat.ts:218-255`).
- A fresh provider tree mounts: `LanguageLoadingBoundary` → `SettingsProvider` → `UXPreferencesProvider` → `RecentDataProvider` → `ServicesProvider` → `ShortcutsProvider` → `StorageProvider` → `ExpansionProvider` → `SelectionProvider` → `UIStateProvider` → drag/tooltip providers → `NotebookNavigatorContainer` (`src/view/NotebookNavigatorView.tsx:186-225`).
- `ExpansionProvider` and `SelectionProvider` read their localStorage keys synchronously during this initial mount (`src/context/ExpansionContext.tsx:258-278`; `src/context/selection/useSelectionProvider.ts:132-228`). They render immediately even though the actual navigator UI is still behind a skeleton.
- `StorageProvider` mounts its whole storage subsystem again: `useIndexedDBReady` calls `db.init()` (`src/context/storage/useIndexedDBReady.ts:34-62`), creates/registers content providers (`src/context/storage/useInitializeContentProviderRegistry.ts:46-58`), attaches vault/metadata listeners (`src/context/storage/useStorageVaultSync.ts:776-807`), and triggers the initial load once for this component instance (`src/context/storage/useStorageVaultSync.ts:391-430,617-651`).
- `NotebookNavigatorContainer` renders only a `SkeletonView` until `isStorageReady` becomes true, then mounts `NotebookNavigatorComponent` (`src/components/NotebookNavigatorContainer.tsx:37-108`). `LanguageLoadingBoundary` can show another skeleton until the language service is ready (`src/components/LanguageLoadingBoundary.tsx:23-39`).
- The full navigator component mounts its event handlers, ResizeObserver, reveal logic, navigation pane data pipeline, and list pane data pipeline (`src/components/NotebookNavigatorComponent.tsx:204-253,416-457,597-610,1494-1520`).

**Every time the view closes / leaf is detached:**

- `onClose` unregisters the settings listener, calls `root.unmount()`, tears down container classes/children, clears the component handle (`src/view/NotebookNavigatorView.tsx:234-248`).
- React unmount runs cleanup: `useInitializeContentProviderRegistry` stops all provider queues and clears the registry (`src/context/storage/useInitializeContentProviderRegistry.ts:60-78`); vault metadata listeners are detached (`src/context/storage/useStorageVaultSync.ts:809-835`); storage runtime count decreases (`src/context/StorageContext.tsx:118-146,233-238`).
- There is no view keep-alive in the plugin. The next open repeats the full mount and storage bootstrap.

### 2.2 Concrete work repeated on every mount

1. **Full storage bootstrap/diff and tree rebuild.** When IndexedDB is ready and this `StorageProvider` instance has not built its cache yet, it runs `buildFileCache(true)` (`src/context/storage/useStorageVaultSync.ts:391-430`). The initial-load path:
   - collects `getIndexableFiles()` over the vault (`src/context/storage/useStorageVaultSync.ts:391-395`),
   - runs `calculateFileDiff(allFiles)` synchronously (`src/context/storage/useStorageVaultSync.ts:210-215`),
   - applies removals/upserts to the cache (`src/context/storage/useStorageVaultSync.ts:217-223`),
   - synchronously rebuilds the tag tree and property tree from one visible-file scan (`src/context/storage/useStorageVaultSync.ts:227-238`),
   - marks storage ready (`src/context/storage/useStorageVaultSync.ts:240-243`),
   - then queues **all markdown files** for metadata-dependent providers and non-markdown thumbnail candidates for feature images (`src/context/storage/useStorageVaultSync.ts:245-285`). On a warm boot much derived content is cached, but the diff scan, tree rebuild, and queue construction still run before the UI leaves its skeleton.

2. **Content provider registry is recreated per view instance.** Providers are registered when `StorageContext` mounts and stopped/nulled on unmount (`src/context/storage/useInitializeContentProviderRegistry.ts:46-78`), so the background pipeline is torn down and restarted by a normal leaf close/create. `StorageProvider` also starts a word-count consumer scan and subscription on mount (`src/context/StorageContext.tsx:595-615`).

3. **Navigation pane rebuilds the flattened tree and metadata/count maps.** `useNavigationPaneData` builds items, `pathToIndex`, section lists, counts and decoration data from the folder/tag/property trees (`src/hooks/navigationPane/useNavigationPaneData.ts:145-260`). `useNavigationPaneTreeSections` flattens folder/tag/property trees with `flattenFolderTree`, `buildTagTreeFromFilePaths`, `flattenTagTree`, `buildPropertyTreeFromFilePaths` (`src/hooks/navigationPane/data/useNavigationPaneTreeSections.ts:224-237,306,340-436,633-710,826+`). `useNavigationNoteCounts` computes visible tag/property/folder counts once visible (`src/hooks/navigationPane/data/useNavigationNoteCounts.ts:98-150,162-223`). This is O(vault/tree) work even though only virtual rows are rendered.

4. **List pane recomputes the selected context's file set, sort, group and filter results.** `useListPaneData` calls `getFilesForNavigationSelection`, resolves sort/override, filters/searches/sorts/groups and builds list item arrays and path-to-index maps (`src/hooks/useListPaneData.ts:207-340`; grouping/item construction continues through `src/hooks/useListPaneData.ts:362-590`). On a large folder or root view this is O(number of files in context).

5. **React/virtualizer/listener setup.** Component mounts a `ResizeObserver`/window fallback on the container (`src/components/NotebookNavigatorComponent.tsx:420-457`), pane transition timer (`src/components/NotebookNavigatorComponent.tsx:515-529`), keyboard/focus tracking, auxclick listener, drag hooks, auto-reveal workspace listeners, and navigator scroll/list scroll `ResizeObserver`s (`src/hooks/useNavigationPaneScroll.ts:178-220`; `src/hooks/useListPaneScroll.ts:1279-1299`; `src/hooks/useNavigatorEventHandlers.ts:87-151`). It also reads multiple localStorage values again (pane size, section order, shortcuts expansion) during render/state initializers (`src/components/NotebookNavigatorContainer.tsx:52-72`; `src/components/navigationPane/NavigationPaneContent.tsx:214-220,339-342`). `SettingsProvider` constructs a deep-copied settings snapshot including all vault profiles/shortcuts/appearance maps (`src/context/SettingsContext.tsx:300-331`); `ShortcutsProvider` hydrates/resolves every shortcut (`src/context/ShortcutsContext.tsx:159-178,310-319`).

6. **Focus work at mount.** `useNavigatorEventHandlers` explicitly focuses the navigator container on mount (`focusElementPreventScroll(container)`) and again whenever `focusedPane` changes (`src/hooks/useNavigatorEventHandlers.ts:104-120,130-150`). That is cheap by itself, but important for Omux timing (section 3).

7. **DOM size and icons are not the main mount cost.** Both panes are virtualized with TanStack Virtual: the navigation pane only maps `rowVirtualizer.getVirtualItems()` (`src/components/navigationPane/NavigationPaneLayout.tsx:272`), and the list pane only renders `rowVirtualizer.getVirtualItems()` (`src/components/listPane/ListPaneVirtualContent.tsx:1087-1140`). Rows are memoized (`src/components/navigationPane/NavigationPaneLayout.tsx:91-116`; `src/components/FileItem.tsx:431-442`). File rows hydrate content/feature images lazily (`src/components/FileItem.tsx:31-32,81-82`). So the lag is predominantly the repeated storage/diff/tree/list computation and provider/listener setup before `isStorageReady`, not thousands of rows in the DOM.

### 2.3 "Mounting" vs "showing"

If the navigator leaf already exists and is only collapsed/expanded or re-shown, Obsidian does not call `onOpen`/`onClose` again; there is no remount, so the expensive bootstrap does not rerun. Show/hide only triggers layout/resize observers and, on mobile, `onResize` dispatches `notebook-navigator-visible` (`src/view/NotebookNavigatorView.tsx:529-565`).

The lag appears when the leaf is **created/detached/recreated**, which Omux does for leaves not matched/reused (`omux/src/host/obsidian-host.ts:710-732,833-871`) and when Obsidian restores the workspace after startup. In particular:
- Omux creates a sidebar leaf with `setViewState({ type, state, active: false })` and waits for `loadIfDeferred()` (`omux/src/host/obsidian-host.ts:710-732,445-459`; `omux/src/host/reconcile/apply.ts:216-230`). That triggers `onOpen` and the React mount immediately, while Notebook Navigator's storage bootstrap continues asynchronously and the view shows a skeleton.
- The plugin's own `whenReady()` does not resolve until the React handle exists after storage is ready (`src/view/NotebookNavigatorView.tsx:253-269`), but Omux's `loadIfDeferred()` only waits for the view load, not Notebook Navigator's `whenReady()`.

---

## 3. Restore without breaking reveal/focus

### 3.1 How Notebook Navigator reveals/focuses the active file

There are two reveal paths plus focus hooks:

**Auto-reveal (startup and workspace events)**

- Controlled by `settings.autoRevealActiveFile` (default `true`; `src/settings/defaultSettings.ts:106-109`).
- `useNavigatorReveal` registers workspace `active-leaf-change` and `file-open` listeners via `registerActiveFileWorkspaceListeners` (`src/hooks/useNavigatorReveal.ts:920-1004`). The helper coalesces rapid event pairs by scheduling a timeout for `TIMEOUTS.YIELD_TO_EVENT_LOOP` and yields to the event loop before calling back (`src/utils/workspaceActiveFileEvents.ts:71-124`).
- The detector resolves the active file from the event file or active `FileView`, ignores right-sidebar files/other windows/recent-created rules according to settings, skips when the active file is the same as last seen or is already the selected file, and skips background/folder-note opens (`src/hooks/useNavigatorReveal.ts:928-996`).
- On first effect run, if no navigator view has initialized yet, it checks `app.workspace.getActiveFile()` and marks the reveal as a startup reveal (`isStartupReveal=true`) (`src/hooks/useNavigatorReveal.ts:1006-1021`). `hasInitializedRef` is per mounted component, so a newly mounted view treats the current active file as a startup reveal.
- The reveal effect handles the pending file: if already in the matching tag/property view with the same selected file and `autoRevealShortestPath`, it expands tags/properties; otherwise calls `revealFileInNearestFolder(file, { source: 'auto', isStartupReveal: true })` for startup, or without `isStartupReveal` for later events (`src/hooks/useNavigatorReveal.ts:1037-1084`).
- `fileToReveal` is cleared after `TIMEOUTS.DEBOUNCE_KEYBOARD` (`src/hooks/useNavigatorReveal.ts:908-918`).

**Auto-reveal target behavior (`revealFileInNearestFolder`)**

- May expand tag/property roots and ancestor tags/properties, choosing shortest visible context when appropriate (`src/hooks/useNavigatorReveal.ts:499-627`).
- For folder targets, `getRevealTargetFolder` walks up to the nearest visible/expanded folder if `includeDescendantNotes` is on, otherwise uses the real parent and expands ancestors; `autoRevealShortestPath` controls shortest-vs-real path (`src/hooks/useNavigatorReveal.ts:191-243,512-515,631-701`).
- Expansion through `expandFolderPaths`/`expandTagPaths`/`expandPropertyNodeIds` uses `expandNavigationTreeItems` and, when `settings.collapseOtherBranchesOnExpand` is true, may collapse other branches (`src/hooks/useNavigatorReveal.ts:245-281`; setting at `src/settings/types.ts:825-832`).
- Dispatches `selectionDispatch({ type: 'REVEAL_FILE', file, preserveFolder, isManualReveal: false, targetTag, targetProperty, targetFolder, source })` (`src/hooks/useNavigatorReveal.ts:703-715`). `REVEAL_FILE` marks `isRevealOperation`, which the list pane converts into a queued `reveal` scroll (`src/hooks/useListPaneScroll.ts:1637-1649`). Startup reveals center the list row (`src/hooks/useListPaneScroll.ts:1201-1205`).
- Requests navigation scroll for the target folder/tag/property (`src/hooks/useNavigatorReveal.ts:721-732`); alignment is center only on startup when `startView === 'navigation'` (`src/hooks/useNavigatorReveal.ts:512-516`).
- Does not explicitly call `workspace.setActiveLeaf`; it updates selection/expansion/UI state and scroll.

**Manual reveal**

- `revealFileInActualFolder` always expands all ancestor folders from the file's real parent, dispatches `REVEAL_FILE` with `isManualReveal: true`, activates the files pane in `UIState`, and requests navigation scroll (`src/hooks/useNavigatorReveal.ts:293-364`).
- `WorkspaceCoordinator.revealFileInActualFolder` calls `view.navigateToFile(file, options)` on every navigator leaf (`src/services/workspace/WorkspaceCoordinator.ts:128-135`). `NotebookNavigatorView.navigateToFile` delegates to `componentHandle.navigateToFile`, which calls `revealFileInActualFolder` (`src/view/NotebookNavigatorView.tsx:296-298`; `src/components/NotebookNavigatorComponent.tsx:941-945`).
- Public API `navigation.reveal(file)` resolves the file, ensures the view is open, waits for the view's `whenReady()`, then calls `view.navigateToFile` (`src/api/modules/NavigationAPI.ts:53-65,127-155`). Documented behavior confirms it switches to the parent folder, expands ancestors, selects/focuses the file, and switches to file-list view in single-pane mode (`docs/api-reference.md:231-254`).

**Homepage startup path**

- `HomepageController.handleWorkspaceReady` is called from `workspace.onLayoutReady` (`src/main.ts:871-884`). It activates the navigator only on first launch (`src/services/workspace/HomepageController.ts:118-133`; `src/main.ts:867-870`). When opening the homepage it reveals in navigator with `source: 'startup', isStartupReveal: true` if `autoRevealActiveFile` is on (`src/services/workspace/HomepageController.ts:155-178`). If an existing leaf shows the homepage file it reveals/sets it active with `focus: true` and then also calls `revealFileInNearestFolder` when enabled (`src/services/workspace/HomepageController.ts:162-171`).

**Focus hooks and DOM focus**

- `useNavigatorEventHandlers` focuses the navigator root on mount and on `focusedPane` changes using `focusElementPreventScroll(container)` (`src/hooks/useNavigatorEventHandlers.ts:104-120,130-150`). It skips focusing when the focused pane is `'search'`, or when the command queue reports opening version history / new context (`src/hooks/useNavigatorEventHandlers.ts:136-150`).
- `navigateToFolder` focuses the navigation pane unless `skipFocus` is set; in single-pane mode `preserveNavigationFocus` controls whether navigation or files keeps focus (`src/hooks/useNavigatorReveal.ts:763-817`).
- `NavigationAPI` passes `preserveNavigationFocus: true` for `navigateToFolder`/tag/property (`src/api/modules/NavigationAPI.ts:71-108`), but the public docs note that these calls select in the navigation pane (`docs/api-reference.md:256-290`).
- The view exposes `focusVisiblePane()` and `focusNavigationPane()` (`src/view/NotebookNavigatorView.tsx:337-349`), forwarded to component helpers that call `focusPane('files'|'navigation')` (`src/components/NotebookNavigatorComponent.tsx:588-594,953-960`).
- `notebook-navigator-visible` is a custom `window` event dispatched from mobile `onResize`; it is an outgoing notification, not a restore hook (`src/view/NotebookNavigatorView.tsx:529-565`).

**Events Omux can listen to**

- Public API events: `storage-ready`, `nav-item-changed`, `selection-changed`, `pinned-files-changed`, `folder-changed`, `tag-changed`, `property-changed` (`src/api/NotebookNavigatorAPI.ts:56-91,225-260`; `src/api/public/notebook-navigator.d.ts:216-247`; docs `docs/api-reference.md:463-517`).
- `selection-changed` is emitted only when the selected file signature changes (`src/api/modules/SelectionAPI.ts:204-231`); `nav-item-changed` on navigation selection changes (`src/api/modules/SelectionAPI.ts:172-197`).
- Workspace `active-leaf-change`/`file-open` drive auto-reveal (`src/utils/workspaceActiveFileEvents.ts:105-124`).
- `OnLayoutReady` does not gate the view's own startup reveal; auto-reveal starts as soon as the React component mounts and storage becomes ready (`src/hooks/useNavigatorReveal.ts:920-1021`; `src/components/NotebookNavigatorContainer.tsx:74-107`). Layout readiness only gates the plugin's post-layout work such as homepage/folder-note startup (`src/main.ts:871-937`).

### 3.2 State Omux can restore vs. state it cannot cleanly restore

| State | Can Omux restore? | How | Caveat |
|---|---|---|---|
| Expanded folders/tags/properties/virtual folders | Yes, only before a new view mounts | Seed `notebook-navigator-expanded-*` via `app.saveLocalStorage` before creating/opening the leaf (or before Obsidian restores it) | Contexts read localStorage once at mount (`src/context/ExpansionContext.tsx:258-278`); after mount, localStorage writes are ignored until remount. Reveal can expand additional ancestors and, if enabled, collapse other branches (`src/hooks/useNavigatorReveal.ts:245-281`). |
| Collapsed list/pinned groups | Yes, same pre-mount constraint | Seed `collapsedListGroupsKey` / `collapsedPinnedContextsKey` | Only affects new mount; values can be added/changed by user interaction and pinned-group state is read via plugin preferences (`src/components/ListPane.tsx:476-486`). |
| Selected folder/tag/property/files | Partially | Seed selection keys before mount, or call public navigation API after ready | Startup auto-reveal will replace selection with the active file's nearest context unless `autoRevealActiveFile` is off / event skipped. `navigateTo*`/`reveal` have focus/expansion/scroll side effects. |
| Scroll positions | No exact restore | Not persisted; use selection/reveal behavior instead | Virtual lists rebuild; approval should rely on startup reveal/selection centering, not raw scrollTop. |
| Active pane (navigation vs files) and single-pane view | Not persisted; initial value comes from `settings.startView` | Could set `startView` in settings (global, not per-preset) or call focus hooks | Active pane changes on focus/reveal; there is no public setter for `focusedPane`/`currentSinglePaneView`. |
| Search active flag | Yes (pre-mount localStorage) | Seed `notebook-navigator-ux-preferences.searchActive` | Query is in-memory only (`useListPaneSearch` initializes `useState('')`), so only the active-search UI can be restored, not the query. |
| Pinned notes, shortcuts/favorites, sorting/filter settings | Technically by mutating `data.json` settings | Plugin settings update/API for pins; settings object writes | These are global vault settings, not workspace layout. Restoring them per sidebar preset would overwrite user configuration and sync elsewhere. Not recommended as part of a sidebar preset. |

### 3.3 Recommended timing/sequencing for Omux

Given Omux's apply flow (capture current bindings → `applySidebarPreset` → reconcile/create leaves with `setViewState(active:false)` → await `loadIfDeferred` for current tabs → restore main-leaf focus → verify → `saveNativeLayout` (`omux/src/host/obsidian-host.ts:786-962`; `omux/src/host/reconcile/apply.ts:40-233`)):

1. **Do not capture Notebook Navigator's internal state into the workspace preset by default.** Its expansion/selection/search flags are vault-global device-local values shared by every navigator leaf, and pinned/shortcut/sort state is global vault settings (`data.json`). They are not leaf state and cannot be restored per sidebar preset without racing other views/users. Let Notebook Navigator keep owning them.

2. **If Omux must restore a snapshot (for example, user-requested "sidebar preset also restores NN state"), treat it as a vault-global snapshot stored in Omux data, separate from workspace layout.**
   - Capture read-only/UI-only keys: `expandedFolders/Tags/Properties/VirtualFolders`, `collapsedListGroups`, `collapsedPinnedContexts`, selection keys, pane width/height, section order, shortcuts/recent section expansion, ux preferences. Do not capture `pinnedNotes`, `vaultProfiles[].shortcuts`, sort/filter settings, or version/DB markers.
   - Include a schema/version marker and the exact localStorage key names; keys are internal and may change across plugin versions (`src/types.ts:327-390`).

3. **Pre-apply seeding must happen before the leaf is created, not after `loadIfDeferred`.** Omux creates leaves with `setViewState` and then awaits `loadIfDeferred` (`omux/src/host/obsidian-host.ts:710-732`; `omux/src/host/reconcile/apply.ts:216-230`). Notebook Navigator's `onOpen` renders React immediately (`src/view/NotebookNavigatorView.tsx:166-226`), and `ExpansionProvider`/`SelectionProvider` read localStorage synchronously on that first mount even while storage shows the skeleton. Writing localStorage after `setViewState` or after `loadIfDeferred` is too late for those providers; they will persist their mounted in-memory state over it later (`src/context/ExpansionContext.tsx:280-299`; `src/context/selection/useSelectionProvider.ts:612-653`).
   - If Omux matches and reuses a live navigator leaf (same view type, bound leaf), its React tree never remounted. Pre-seeding localStorage has no effect on it; do not detach/recreate just to apply internal state (that incurs the full mount cost in section 2 and may steal focus).
   - For a reused live leaf, the only supported way to change selection/scroll is the public navigation API after `view.whenReady()` (and `api.whenReady()`), accepting its reveal/expansion/focus side effects. There is no public setter for arbitrary expansion state or scroll offset.

4. **Let reveal happen; do not suppress `file-open` or `active-leaf-change`.** Notebook Navigator intentionally coalesces these events and runs auto-reveal (`src/utils/workspaceActiveFileEvents.ts:71-124`; `src/hooks/useNavigatorReveal.ts:920-1084`). Restoring expansion/selection pre-mount is compatible with this: when storage becomes ready, the startup reveal selects the active file and scrolls it into view (list centered on startup; nav centered only when `startView === 'navigation'`). If a preset's selected file should be different from the active editor file, accept that reveal is the source of truth, or apply the desired selection after reveal settles via `nn.navigation.reveal`/`navigateTo*`; do not fight the workspace event stream.

5. **Focus sequencing matters more than reveal suppression.**
   - Notebook Navigator focuses its container on mount and whenever its internal `focusedPane` changes (`src/hooks/useNavigatorEventHandlers.ts:104-120,130-150`). This can run after Omux has restored main-leaf focus in `applySidebarPresetInner` (`omux/src/host/obsidian-host.ts:899-906`).
   - Omux's sidebar apply restores the old main leaf with `activateLeaf(ws, oldActive, true)` (`omux/src/host/obsidian-host.ts:900-906`), which calls `ws.setActiveLeaf(oldActive, { focus: true })` (`omux/src/host/reconcile/live.ts:96-113`) and fires `active-leaf-change`; Notebook Navigator's listener then schedules an auto-reveal on the next yield (`src/utils/workspaceActiveFileEvents.ts:105-124`). That is expected reveal behavior, not a bug, but it means focus and selection can still change after Omux's apply function resolves.
   - Recommended: restore the main active leaf after the new navigator view has finished its initial React mount/focus effect, or keep a short focus guard over the mount+storage-ready window and release it only after main-leaf focus is re-applied. Omux already has a focus guard primitive (`omux/src/host/interop.ts:61-93`), but currently sidebar apply does not install it around `setViewState`/leaf creation/focus restore (only `createSidebarLeaf` uses `suppressSidebarActivation`, and `routeSearchOpen` cancels a guard; `omux/src/host/obsidian-host.ts:710-732`; `omux/src/main.ts:179-188`). Any guard must not block deliberate user focus or Notebook Navigator's own selection/reveal state updates (focusing the editor/sidebar DOM is separate from `setActiveLeaf`).

6. **Layout readiness:** If Omux applies at startup before `workspace.onLayoutReady`, seed before creating leaves; let Notebook Navigator's view bootstrap and the plugin's post-layout homepage/folder-note work proceed. If using public navigation API for post-reveal selection, wait for both `workspace.onLayoutReady` and `view.whenReady()` (or `api.whenReady()` while the view is fresh). Do not assume `api.whenReady()` re-arms for a remounted view: the API's `storageReady` flag is a one-way plugin-global boolean (`src/api/NotebookNavigatorAPI.ts:185-222`), set once by the view's storage bootstrap (`src/context/storage/useStorageVaultSync.ts:240-243`), so after a close/reopen it may resolve immediately while the new view's storage initial load is still running. Use the view's `whenReady()` when you need per-view readiness (`src/view/NotebookNavigatorView.tsx:253-269`).

7. **Scroll restoration:** Do not apply Omux's generic DOM scroll snapshots to Notebook Navigator. Both panes use virtualizers that require `ResizeObserver`-confirmed container dimensions and index-version gating (`src/hooks/useNavigationPaneScroll.ts:178-220`; `src/hooks/useListPaneScroll.ts:1172-1238,1279-1288`). The effective scroll is determined by selection/reveal and list structure. If exact scroll is a hard requirement it would need private `NavigationPaneHandle.requestScroll`/list-pane internals, which is high-risk and not exposed.

### 3.4 Public vs. semi-public/private interfaces and risks

**Public API (documented, versioned 2.0.0):**

- Access via `app.plugins.plugins['notebook-navigator'].api` (`src/api/public/README.md:14-21`; `src/main.ts:796`).
- Methods: `getVersion()`, `isStorageReady()`, `whenReady()`, `on/once/off`; namespaces `navigation` (`reveal`, `navigateToFolder`, `navigateToTag`, `navigateToProperty`), `selection` (`getNavItem`, `getCurrent`), `metadata` (folder/tag/property metadata and `getPinned`/`isPinned`/`pin`/`unpin`), `menus`, `tagCollections`, `propertyNodes` (`src/api/NotebookNavigatorAPI.ts:56-91,120-175`; `src/api/public/notebook-navigator.d.ts:344-408`).
- Events: `storage-ready`, `nav-item-changed`, `selection-changed`, `pinned-files-changed`, `folder-changed`, `tag-changed`, `property-changed` (`docs/api-reference.md:463-478`; `src/api/NotebookNavigatorAPI.ts:225-260`).
- `selection.getNavItem()/getCurrent()` are read-only mirrors; the selection API lazily initializes navigation selection from localStorage and is updated by mounted views (`src/api/modules/SelectionAPI.ts:76-128,172-250`). With multiple navigator leaves, it reflects whichever view last published an update, not necessarily the leaf you mean (`src/context/selection/useSelectionProvider.ts:652,677-681`). It is also not a reliable way to enumerate per-view expanded state.

**Semi-public / plugin/view methods (usable in source but not in the public API `.d.ts`):**

- `plugin.activateView()`, `plugin.revealFileInActualFolder()`, `plugin.revealFileInNearestFolder()`, `plugin.getNavigatorLeaves()`, `plugin.getUXPreferences()`, `plugin.setSearchActive()`, etc. are public TypeScript methods on the plugin class (`src/main.ts:1240-1282,1885-1933`), but external callers normally only rely on `plugin.api`.
- View methods on `NotebookNavigatorView`: `isReady()`, `whenReady()`, `navigateToFile()`, `navigateToFolder()`, `navigateToTag()`, `navigateToProperty()`, `revealFileInNearestFolder()`, `selectNoteShortcut()`, `focusVisiblePane()`, `focusNavigationPane()`, `stopContentProcessing()`, `rebuildCache()`, etc. (`src/view/NotebookNavigatorView.tsx:253-353`). `NavigationAPI` itself duck-types these methods (`src/api/modules/NavigationAPI.ts:22-28,157-181`), so they are de-facto runtime contracts, but not declared in `notebook-navigator.d.ts`.
- `componentHandle` is a TypeScript `private` field on the view (`src/view/NotebookNavigatorView.tsx:89,109-114`); do not reach into it.

**Internal/private and risky:**

- `INTERNAL_NOTEBOOK_NAVIGATOR_API` symbol is a plugin-internal bridge (`src/api/NotebookNavigatorAPI.ts:35-45,91,168-175`), used only by the plugin's own React code; not for external integrations.
- React contexts, expansion/selection dispatch actions, `localStorage` key names/shapes, and `data.json` shape are not a public contract. LocalStorage key renames/format migrations happen (e.g., version marker logic and migrations in `src/utils/localStorage.ts:22-34`; `src/settings/migrations/localPreferences.ts:200-265`).
- Multiple navigator leaves share the same localStorage keys and `data.json`; writes from one mount can overwrite another's state, and every view has its own `StorageProvider`/content registry (`src/view/NotebookNavigatorView.tsx:186-225`; `src/context/storage/useInitializeContentProviderRegistry.ts:46-78`). `StorageContext` only counts active runtimes; it does not share a provider instance (`src/context/StorageContext.tsx:116-146`).
- Right-sidebar/companion leaves: `FolderNoteSidebarService` creates/detaches a companion/placeholder leaf in the right sidebar and can prune duplicates, with a placeholder view type (`src/services/workspace/FolderNoteSidebarService.ts:124-170,187-207`; view type `NOTEBOOK_NAVIGATOR_FOLDER_NOTE_SIDEBAR_VIEW`), and calendar placement similarly creates/detaches a right-sidebar calendar leaf (`src/services/workspace/WorkspaceCoordinator.ts:36-88`; called after layout ready in `src/main.ts:871-937`). Omux's strict sidebar reconcile may detach these unrepresented leaves or the service may recreate them on selection/settings changes (`src/host/reconcile/apply.ts`; `src/app/sidebar-controller.ts` autosave guard). Preset matching/reconcile should account for these leaves or avoid churn.
- Omux's generic `capturePaneState` DOM scroll snapshots look at the view container's direct children and `.view-content` children (`omux/src/host/pane-state.ts:56-71,179-220`), not Notebook Navigator's nested virtual scrollers (and runs while the view may still be showing a skeleton). Treat NN scroll as non-restorable by that mechanism.
- Reveal settings alter what "restored expansion/selection" looks like: `collapseOtherBranchesOnExpand` (`src/settings/types.ts:825-832`), `autoRevealShortestPath` (`src/settings/types.ts:736-739`), `includeDescendantNotes` (`src/settings/types.ts:880-882`), `autoRevealIgnoreRightSidebar` (`src/settings/types.ts:738-739`), `showRootFolder` (`src/settings/types.ts:845-848`). The reveal logic consults these on every startup/auto-reveal (`src/hooks/useNavigatorReveal.ts:191-243,499-701,928-996`), so a snapshot of expansion cannot be assumed to survive the first reveal.

---

## Bottom line for Omux

- Notebook Navigator keeps its navigation state mostly in **vault-scoped, device-local localStorage** (expansion, selection, pane sizes, UX toggles, recent notes) and its configuration/pins/favorites/sorting in **`data.json`**. None of it is keyed by workspace leaf or Omux sidebar preset, and there is no persisted scroll position.
- Mounting a navigator view is expensive because it rebuilds the React provider/storage stack and reruns the full vault diff + tag/property tree rebuild + content queue before showing the real UI; virtualization already keeps DOM size and icons bounded. Reusing an existing matched leaf avoids all of this; detaching/recreating pays it again.
- Restore expansion/selection only **before** creating/mounting a new navigator leaf, or use the public navigation API **after** `view.whenReady()` on a reused leaf. Do not write localStorage after the leaf is mounted. Let `file-open`/`active-leaf-change` auto-reveal run; sequence focus restoration after Notebook Navigator's mount focus effect, and expect auto-reveal to select the active file and override a conflicting saved selection. Avoid relying on internal API symbols, raw scrollTop snapshots, or `api.whenReady()` across remounts.
