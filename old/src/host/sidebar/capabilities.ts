import type { App, Workspace } from "obsidian";
import { collectLiveLeaves } from "../reconcile";
import { debugLog } from "../../debug";

export type ApiSupport = "public" | "unofficial";

export interface SidebarCapability {
  id: string;
  api: string;
  support: ApiSupport;
  required: boolean;
  present: boolean;
}

function hasProperty(value: unknown, key: string): boolean {
  return !!value && typeof value === "object" && key in value;
}

function hasMethod(value: unknown, key: string): boolean {
  if (!value || typeof value !== "object" || !(key in value)) return false;
  return typeof Reflect.get(value, key) === "function";
}

function findNode(root: unknown, predicate: (node: Record<string, unknown>) => boolean): Record<string, unknown> | null {
  if (!root || typeof root !== "object") return null;
  const node = root as Record<string, unknown>;
  if (predicate(node)) return node;
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      const found = findNode(child, predicate);
      if (found) return found;
    }
  }
  return null;
}

function firstLeaf(ws: Workspace): unknown {
  return collectLiveLeaves(ws.leftSplit)[0] ??
    collectLiveLeaves(ws.rightSplit)[0] ??
    collectLiveLeaves(ws.rootSplit)[0] ??
    null;
}

function firstTabs(ws: Workspace): Record<string, unknown> | null {
  for (const root of [ws.leftSplit, ws.rightSplit, ws.rootSplit]) {
    const found = findNode(root, (node) => node.type === "tabs");
    if (found) return found;
  }
  return null;
}

function globalSearchPlugin(app: App): unknown {
  const internal = hasProperty(app, "internalPlugins") ? Reflect.get(app, "internalPlugins") : null;
  if (!hasMethod(internal, "getEnabledPluginById")) return null;
  try {
    return Reflect.apply(Reflect.get(internal, "getEnabledPluginById") as (...args: unknown[]) => unknown, internal, ["global-search"]);
  } catch {
    return null;
  }
}

export function probeSidebarCapabilities(app: App): SidebarCapability[] {
  const ws = app.workspace;
  const leaf = firstLeaf(ws);
  const tabs = firstTabs(ws);
  const side = ws.leftSplit;
  const vault = app.vault;
  const registry = hasProperty(app, "viewRegistry") ? Reflect.get(app, "viewRegistry") : null;
  const internal = hasProperty(app, "internalPlugins") ? Reflect.get(app, "internalPlugins") : null;
  const search = globalSearchPlugin(app);

  const capabilities: SidebarCapability[] = [
    { id: "workspace.getLayout", api: "Workspace.getLayout()", support: "public", required: true, present: hasMethod(ws, "getLayout") },
    { id: "workspace.requestSaveLayout", api: "Workspace.requestSaveLayout", support: "public", required: true, present: hasProperty(ws, "requestSaveLayout") },
    { id: "workspace.getMostRecentLeaf", api: "Workspace.getMostRecentLeaf()", support: "public", required: true, present: hasMethod(ws, "getMostRecentLeaf") },
    { id: "workspace.getLeavesOfType", api: "Workspace.getLeavesOfType()", support: "public", required: true, present: hasMethod(ws, "getLeavesOfType") },
    { id: "workspace.setActiveLeaf", api: "Workspace.setActiveLeaf()", support: "public", required: true, present: hasMethod(ws, "setActiveLeaf") },
    { id: "workspace.requestResize", api: "Workspace.requestResize()", support: "unofficial", required: false, present: hasMethod(ws, "requestResize") },
    { id: "sidedock.collapsed", api: "WorkspaceSidedock.collapsed", support: "public", required: true, present: hasProperty(side, "collapsed") },
    { id: "sidedock.expand", api: "WorkspaceSidedock.expand()", support: "public", required: true, present: hasMethod(side, "expand") },
    { id: "sidedock.collapse", api: "WorkspaceSidedock.collapse()", support: "public", required: true, present: hasMethod(side, "collapse") },
    { id: "sidedock.size", api: "WorkspaceSidedock.size", support: "unofficial", required: false, present: hasProperty(side, "size") },
    { id: "sidedock.setSize", api: "WorkspaceSidedock.setSize()", support: "unofficial", required: false, present: hasMethod(side, "setSize") },
    { id: "item.getRoot", api: "WorkspaceItem.getRoot()", support: "public", required: true, present: hasMethod(leaf ?? side, "getRoot") },
    { id: "item.containerEl", api: "WorkspaceItem.containerEl", support: "unofficial", required: true, present: hasProperty(leaf ?? side, "containerEl") },
    { id: "item.dimension", api: "WorkspaceItem.dimension", support: "unofficial", required: false, present: hasProperty(leaf ?? side, "dimension") },
    { id: "item.setDimension", api: "WorkspaceItem.setDimension()", support: "unofficial", required: false, present: hasMethod(leaf ?? side, "setDimension") },
    { id: "item.setParent", api: "WorkspaceItem.setParent()", support: "unofficial", required: false, present: hasMethod(leaf ?? side, "setParent") },
    { id: "parent.children", api: "WorkspaceParent.children", support: "unofficial", required: true, present: hasProperty(side, "children") },
    { id: "parent.insertChild", api: "WorkspaceParent.insertChild()", support: "unofficial", required: true, present: hasMethod(side, "insertChild") },
    { id: "parent.removeChild", api: "WorkspaceParent.removeChild()", support: "unofficial", required: true, present: hasMethod(side, "removeChild") },
    { id: "parent.replaceChild", api: "WorkspaceParent.replaceChild()", support: "unofficial", required: false, present: hasMethod(side, "replaceChild") },
    { id: "parent.recomputeChildrenDimensions", api: "WorkspaceParent.recomputeChildrenDimensions()", support: "unofficial", required: true, present: hasMethod(side, "recomputeChildrenDimensions") },
    { id: "split.setDirection", api: "WorkspaceSplit.setDirection()", support: "unofficial", required: true, present: hasMethod(side, "setDirection") },
    { id: "tabs.currentTab", api: "WorkspaceTabs.currentTab", support: "unofficial", required: true, present: hasProperty(tabs, "currentTab") },
    { id: "tabs.isStacked", api: "WorkspaceTabs.isStacked", support: "unofficial", required: true, present: hasProperty(tabs, "isStacked") },
    { id: "tabs.selectTab", api: "WorkspaceTabs.selectTab()", support: "unofficial", required: false, present: hasMethod(tabs, "selectTab") },
    { id: "tabs.selectTabIndex", api: "WorkspaceTabs.selectTabIndex()", support: "unofficial", required: false, present: hasMethod(tabs, "selectTabIndex") },
    { id: "tabs.setStacked", api: "WorkspaceTabs.setStacked()", support: "unofficial", required: true, present: hasMethod(tabs, "setStacked") },
    { id: "tabs.tabsContainerEl", api: "WorkspaceTabs.tabsContainerEl", support: "unofficial", required: true, present: hasProperty(tabs, "tabsContainerEl") },
    { id: "tabs.tabHeaderContainerEl", api: "WorkspaceTabs.tabHeaderContainerEl", support: "unofficial", required: false, present: hasProperty(tabs, "tabHeaderContainerEl") },
    { id: "tabs.updateTabDisplay", api: "WorkspaceTabs.updateTabDisplay()", support: "unofficial", required: false, present: hasMethod(tabs, "updateTabDisplay") },
    { id: "leaf.tabHeaderEl", api: "WorkspaceLeaf.tabHeaderEl", support: "unofficial", required: false, present: hasProperty(leaf, "tabHeaderEl") },
    { id: "leaf.working", api: "WorkspaceLeaf.working", support: "unofficial", required: false, present: hasProperty(leaf, "working") },
    { id: "leaf.setPinned", api: "WorkspaceLeaf.setPinned()", support: "public", required: false, present: hasMethod(leaf, "setPinned") },
    { id: "vault.readConfigJson", api: "Vault.readConfigJson()", support: "unofficial", required: false, present: hasMethod(vault, "readConfigJson") },
    { id: "vault.writeConfigJson", api: "Vault.writeConfigJson()", support: "unofficial", required: false, present: hasMethod(vault, "writeConfigJson") },
    { id: "app.viewRegistry", api: "App.viewRegistry", support: "unofficial", required: false, present: hasProperty(registry, "viewByType") },
    { id: "app.internalPlugins", api: "App.internalPlugins", support: "unofficial", required: false, present: hasProperty(internal, "getEnabledPluginById") },
    { id: "search.openGlobalSearch", api: "GlobalSearchPlugin.openGlobalSearch()", support: "unofficial", required: false, present: hasMethod(search, "openGlobalSearch") },
  ];
  debugLog("capabilities", "probe", () => ({
    total: capabilities.length,
    unofficial: capabilities.filter((capability) => capability.support === "unofficial").length,
    missingRequired: capabilities.filter((capability) => capability.required && !capability.present).map((capability) => capability.api),
  }));
  return capabilities;
}

export function missingRequiredCapabilities(capabilities: SidebarCapability[]): string[] {
  return capabilities
    .filter((capability) => capability.required && !capability.present)
    .map((capability) => capability.api);
}
