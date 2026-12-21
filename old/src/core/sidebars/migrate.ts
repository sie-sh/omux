import type {
  TreeLeafNode,
  TreeSplitNode,
  TreeTabsNode,
  TreeNode,
} from "../../types";
import { deepClone } from "../../utils";
import {
  SIDEBAR_PRESET_VERSION,
  type SidebarPreset,
  type SidebarSide,
} from "./schema";

interface RawSideInfo {
  treeInput: unknown;
  open?: boolean;
  width?: number;
}

function rawSideInfo(raw: unknown): RawSideInfo {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { treeInput: raw };
  const obj = raw as Record<string, unknown>;
  if ("tree" in obj) {
    return {
      treeInput: obj.tree,
      open: typeof obj.open === "boolean"
        ? obj.open
        : typeof obj.collapsed === "boolean"
          ? !obj.collapsed
          : undefined,
      width: typeof obj.width === "number" ? obj.width : undefined,
    };
  }
  return {
    treeInput: raw,
    open: typeof obj.collapsed === "boolean" ? !obj.collapsed : undefined,
    width: typeof obj.width === "number" ? obj.width : undefined,
  };
}

function migrateTree(raw: unknown): TreeNode | null {
    const migrate = (node: unknown): TreeNode | null => {
    if (Array.isArray(node)) {
      const views = node.filter((item): item is string => typeof item === "string" && item.length > 0);
      if (views.length === 0) return null;
      return {
        type: "split",
        direction: "horizontal",
        children: [
          {
            type: "tabs",
            children: views.map((viewType) => ({ type: "leaf" as const, viewType })),
          },
        ],
      };
    }
    if (!node || typeof node !== "object") return null;
    const raw = node as Record<string, unknown>;
    const type = raw.type;
    if (type === "leaf") {
      const rawState = raw.state as Record<string, unknown> | undefined;
      const viewType =
        typeof raw.viewType === "string"
          ? raw.viewType
          : typeof rawState?.type === "string"
            ? rawState.type
            : undefined;
      if (!viewType) return null;
      return { type: "leaf", viewType };
    }
    if (type === "tabs" || type === "mobile-drawer") {
      const children = (Array.isArray(raw.children) ? raw.children : [])
        .map((child) => migrate(child))
        .filter((child): child is TreeLeafNode => !!child && child.type === "leaf");
      if (children.length === 0) return null;
      const out: TreeTabsNode = { type: "tabs", children };
      if (typeof raw.currentTab === "number" && raw.currentTab > 0) {
        out.currentTab = Math.min(Math.floor(raw.currentTab), children.length - 1);
      }
      if (raw.stacked === true) out.stacked = true;
      if (typeof raw.dimension === "number") out.dimension = raw.dimension;
      return out;
    }
    if (type === "split") {
      const children: Array<TreeTabsNode | TreeSplitNode> = [];
      for (const child of Array.isArray(raw.children) ? raw.children : []) {
        const normalized = migrate(child);
        if (!normalized) continue;
        if (normalized.type === "leaf") {
          children.push({ type: "tabs", children: [normalized] });
        } else if (normalized.type === "tabs" || normalized.type === "split") {
          children.push(normalized);
        }
      }
      if (children.length === 0) return null;
      const out: TreeSplitNode = {
        type: "split",
        direction: raw.direction === "vertical" ? "vertical" : "horizontal",
        children,
      };
      if (typeof raw.dimension === "number") out.dimension = raw.dimension;
      return out;
    }
    return null;
  };

  const canonicalize = (node: TreeNode | null, isRoot: boolean): TreeNode | null => {
    if (!node) return null;
    if (node.type === "leaf") return node;
    if (node.type === "tabs") {
      if (node.children.length === 0) return null;
      const out: TreeTabsNode = { type: "tabs", children: node.children };
      if (typeof node.currentTab === "number" && node.currentTab > 0) {
        out.currentTab = Math.min(Math.floor(node.currentTab), node.children.length - 1);
      }
      if (node.stacked === true) out.stacked = true;
      if (typeof node.dimension === "number") out.dimension = node.dimension;
      return out;
    }
    const children: Array<TreeTabsNode | TreeSplitNode> = [];
    for (const child of node.children) {
      const normalized = canonicalize(child, false);
      if (!normalized) continue;
      if (normalized.type === "split" && normalized.children.length === 1) {
        const only = normalized.children[0];
        if (only) children.push(only);
      } else if (normalized.type === "tabs" || normalized.type === "split") {
        children.push(normalized);
      } else {
        children.push({ type: "tabs", children: [normalized] });
      }
    }
    if (children.length === 0) return null;
    if (!isRoot && children.length === 1 && children[0]?.type !== "split") return children[0] ?? null;
    const out: TreeSplitNode = {
      type: "split",
      direction: isRoot ? "horizontal" : node.direction,
      children,
    };
    if (typeof node.dimension === "number") out.dimension = node.dimension;
    return out;
  };

  const normalized = migrate(raw);
  if (!normalized) return null;
  const root = canonicalize(normalized, true);
  if (!root) return null;
  if (root.type === "split") return root;
  if (root.type === "tabs") return { type: "split", direction: "horizontal", children: [root] };
  return { type: "split", direction: "horizontal", children: [{ type: "tabs", children: [root] }] };
}

export function migrateSidebarTree(value: unknown): TreeNode | null {
  return migrateTree(value);
}

function migrateSide(
  raw: unknown,
  legacy?: { open?: boolean; width?: number },
): SidebarSide {
  const info = rawSideInfo(raw);
  const tree = migrateTree(info.treeInput);
  const open = info.open ?? legacy?.open;
  const width = info.width ?? legacy?.width;
  const out: SidebarSide = { tree };
  if (typeof open === "boolean") out.open = open;
  if (typeof width === "number") out.width = width;
  return out;
}

export function migrateSidebarPreset(value: unknown): SidebarPreset {
  const src = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const legacyOpen = (key: "leftOpen" | "rightOpen"): boolean | undefined =>
    typeof src[key] === "boolean" ? (src[key] as boolean) : undefined;
  return {
    version: SIDEBAR_PRESET_VERSION,
    left: migrateSide(src.left, { open: legacyOpen("leftOpen") }),
    right: migrateSide(src.right, { open: legacyOpen("rightOpen") }),
  };
}

export function needsSidebarPresetMigration(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return true;
  const src = value as Record<string, unknown>;
  if (src.version !== SIDEBAR_PRESET_VERSION) return true;
  if ("leftOpen" in src || "rightOpen" in src) return true;
  for (const key of ["left", "right"] as const) {
    const side = src[key];
    if (!side || typeof side !== "object" || Array.isArray(side)) return true;
    if (!("tree" in side) || "collapsed" in side) return true;
  }
  return false;
}

export function blankSidebarPreset(): SidebarPreset {
  return {
    version: SIDEBAR_PRESET_VERSION,
    left: { tree: null },
    right: { tree: null },
  };
}

export function sidebarRootForPreset(node: TreeNode | null): TreeSplitNode {
  if (!node) return { type: "split", direction: "horizontal", children: [] };
  const root = migrateSidebarTree(deepClone(node));
  if (root && root.type === "split") return root;
  return { type: "split", direction: "horizontal", children: [] };
}
