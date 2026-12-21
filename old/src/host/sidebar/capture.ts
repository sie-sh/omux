import type { Workspace } from "obsidian";
import type { SerializedLayout } from "../../types";
import { migrateSidebarPreset } from "../../core/sidebars";
import type { SidebarPreset } from "../../core/sidebars";

function sideWidth(layoutSide: unknown, root: unknown): number | undefined {
  if (
    layoutSide &&
    typeof layoutSide === "object" &&
    "width" in layoutSide &&
    typeof layoutSide.width === "number"
  ) {
    return layoutSide.width;
  }
  if (root && typeof root === "object" && "size" in root && typeof root.size === "number") {
    return root.size;
  }
  return undefined;
}

export function captureSidebarPreset(ws: Workspace): SidebarPreset {
  const layout = ws.getLayout() as SerializedLayout;
  return migrateSidebarPreset({
    left: {
      tree: layout.left,
      open: !ws.leftSplit.collapsed,
      width: sideWidth(layout.left, ws.leftSplit),
    },
    right: {
      tree: layout.right,
      open: !ws.rightSplit.collapsed,
      width: sideWidth(layout.right, ws.rightSplit),
    },
  });
}
