// Control method: rebuild the main workspace with Obsidian's public
// Workspace.changeLayout using the fixture's target layout converted to the
// serialized layout shape. This intentionally bypasses Omux's reuse/reconcile
// path to expose the full-rebuild churn/baseline upper bound.
export default async function changeLayoutControl(api) {
  const ws = api.workspace;
  const targetMain = api.targetItem?.surfaces?.main;
  if (!targetMain?.root) throw new Error("Target workspace has no main root");

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function serializeNode(node) {
    if (!node || typeof node !== "object") return null;
    if (node.type === "leaf") {
      const viewState = node.viewState && typeof node.viewState === "object"
        ? clone(node.viewState)
        : { type: node.viewType || "empty", state: {} };
      const leaf = { id: node.id, type: "leaf", state: viewState };
      if (node.pinned === true) leaf.pinned = true;
      return leaf;
    }
    if (node.type === "tabs") {
      const children = (Array.isArray(node.children) ? node.children : [])
        .map(serializeNode)
        .filter(Boolean);
      if (children.length === 0) return null;
      const tabs = { id: node.id, type: "tabs", children };
      if (Number.isInteger(node.currentTab) && node.currentTab > 0) tabs.currentTab = node.currentTab;
      if (node.stacked === true) tabs.stacked = true;
      if (typeof node.dimension === "number") tabs.dimension = node.dimension;
      return tabs;
    }
    if (node.type === "split") {
      const children = (Array.isArray(node.children) ? node.children : [])
        .map(serializeNode)
        .filter(Boolean);
      if (children.length === 0) return null;
      const split = {
        id: node.id,
        type: "split",
        direction: node.direction === "horizontal" ? "horizontal" : "vertical",
        children,
      };
      if (typeof node.dimension === "number") split.dimension = node.dimension;
      return split;
    }
    return null;
  }

  const base = ws.getLayout();
  if (!base || typeof base !== "object") throw new Error("Workspace.getLayout() returned no layout");
  const layout = clone(base);
  layout.main = serializeNode(targetMain.root);
  if (typeof targetMain.activeLeafId === "string" && targetMain.activeLeafId) {
    layout.active = targetMain.activeLeafId;
  }
  await ws.changeLayout(layout);
  // Obsidian 1.15 changeLayout/setLayout recreates the root split vertical even
  // when the serialized root says horizontal; apply the requested root direction
  // so the target layout is actually represented.
  const desiredRootDirection = targetMain.root?.direction === "horizontal" ? "horizontal" : "vertical";
  let directionFixed = false;
  const rootSplit = ws.rootSplit;
  if (rootSplit && rootSplit.direction !== desiredRootDirection && typeof rootSplit.setDirection === "function") {
    rootSplit.setDirection(desiredRootDirection);
    directionFixed = true;
  }
  let leafCount = 0;
  const countLeaves = (node) => {
    if (!node) return;
    if (node.type === "leaf") leafCount += 1;
    for (const child of Array.isArray(node.children) ? node.children : []) countLeaves(child);
  };
  countLeaves(layout.main);
  return { method: "changeLayout", target: api.target, leafCount, directionFixed };
}
