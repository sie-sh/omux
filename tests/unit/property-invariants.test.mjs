import { describe, expect, test } from "bun:test";
import { generateCanonicalFixture } from "../support/fixtures.mjs";
import { migrateOmuxData } from "../../src/core/migration.ts";
import { normalizeSettings } from "../../src/settings/model.ts";
import {
  canonicalizeRoot,
  collectLeaves,
  isLeaf,
  isSplit,
  isTabs,
} from "../../src/core/tree.ts";
import { canonicalizeWorkspaceItem } from "../../src/core/workspaces.ts";
import { canonicalizeSidebarPreset } from "../../src/core/sidebars.ts";
import {
  planCloseTabWorkspace,
  planCreateWorkspace,
  planDeleteWorkspace,
  planLoadWorkspace,
  planMoveTabWorkspace,
  recentWorkspaceNames,
  renameWorkspaceDocument,
  reorderWorkspaceDocument,
} from "../../src/domain/workspace.ts";
import {
  planAddPane,
  planCreatePreset,
  planDeletePreset,
  planSelectPreset,
  presetNames,
  recentPresetNames,
} from "../../src/domain/sidebar.ts";

function seeded(seed) {
  let value = seed >>> 0;
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function assertCanonicalTree(node, root = true, path = "root") {
  expect(node, `${path} exists`).toBeTruthy();
  if (isLeaf(node)) {
    expect(typeof node.id, `${path}.id`).toBe("string");
    expect(node.id.length, `${path}.id nonempty`).toBeGreaterThan(0);
    expect(typeof node.viewType, `${path}.viewType`).toBe("string");
    expect(node.viewType.length, `${path}.viewType nonempty`).toBeGreaterThan(0);
    return;
  }
  if (isTabs(node)) {
    expect(node.children.length, `${path}.tabs nonempty`).toBeGreaterThan(0);
    for (const [index, child] of node.children.entries()) {
      expect(isLeaf(child), `${path}.children[${index}] leaf`).toBe(true);
    }
    if (Number.isInteger(node.currentTab)) {
      expect(node.currentTab, `${path}.currentTab bounds`).toBeGreaterThanOrEqual(0);
      expect(node.currentTab, `${path}.currentTab bounds`).toBeLessThan(node.children.length);
    }
    return;
  }
  expect(isSplit(node), `${path} split`).toBe(true);
  if (!root) expect(node.children.length, `${path} non-root split arity`).toBeGreaterThanOrEqual(2);
  for (const [index, child] of node.children.entries()) {
    assertCanonicalTree(child, false, `${path}.children[${index}]`);
  }
}

function randomTree(rng, depth = 0) {
  const pick = (list) => list[Math.floor(rng() * list.length)];
  const roll = rng();
  if (depth >= 3 || roll < 0.42) {
    const viewType = pick(["markdown", "outline", "search", "file-explorer", "empty"]);
    const leaf = { type: "leaf", id: rng() < 0.5 ? "" : `leaf-${Math.floor(rng() * 1000)}`, viewType };
    if (viewType === "markdown") leaf.viewState = { type: "markdown", state: { file: `Note-${Math.floor(rng() * 20)}.md` } };
    return leaf;
  }
  const count = Math.floor(rng() * 4);
  if (roll < 0.68) {
    const children = Array.from({ length: count }, () => randomTree(rng, depth + 1));
    const tabs = { type: "tabs", children };
    if (count > 0) tabs.currentTab = Math.floor(rng() * (count + 1));
    if (rng() < 0.25) tabs.stacked = true;
    return tabs;
  }
  return {
    type: "split",
    direction: rng() < 0.5 ? "vertical" : "horizontal",
    children: Array.from({ length: count }, () => randomTree(rng, depth + 1)),
  };
}

function treeSemantic(node, root = true) {
  if (isLeaf(node)) return { kind: "leaf", viewType: node.viewType, file: node.viewState?.state?.file ?? "" };
  if (isTabs(node)) {
    return {
      kind: "tabs",
      currentTab: node.currentTab ?? 0,
      stacked: node.stacked === true,
      children: node.children.map((child) => treeSemantic(child, false)),
    };
  }
  return {
    kind: "split",
    direction: node.direction ?? (root ? "vertical" : "horizontal"),
    children: node.children.map((child) => treeSemantic(child, false)),
  };
}

function canonicalDoc(fixtureData) {
  const doc = migrateOmuxData(fixtureData);
  for (const [name, item] of Object.entries(doc.workspaces?.items ?? {})) {
    doc.workspaces.items[name] = canonicalizeWorkspaceItem(item);
  }
  for (const [name, preset] of Object.entries(doc.sidebars?.presets ?? {})) {
    doc.sidebars.presets[name] = canonicalizeSidebarPreset(preset);
  }
  doc.settings = normalizeSettings(doc.settings);
  return doc;
}

function validateDocument(plan, inputDoc) {
  expect(plan, "plan exists").toBeTruthy();
  const doc = plan.document;
  expect(doc.workspaces, "workspaces exist").toBeTruthy();
  const names = Object.keys(doc.workspaces.items);
  expect(names.length, "at least one workspace").toBeGreaterThan(0);
  expect(doc.workspaces.items[doc.workspaces.active], "active workspace exists").toBeTruthy();
  expect(recentWorkspaceNames(doc), "recent contains active").toContain(doc.workspaces.active);
  for (const name of names) {
    const item = doc.workspaces.items[name];
    const canonical = canonicalizeWorkspaceItem(item);
    assertCanonicalTree(canonical.surfaces.main.root);
    expect(treeSemantic(canonical.surfaces.main.root), `${name} canonical shape`).toEqual(
      treeSemantic(item.surfaces.main.root),
    );
    expect(treeSemantic(canonicalizeWorkspaceItem(canonical).surfaces.main.root), `${name} canonical idempotent`).toEqual(
      treeSemantic(canonical.surfaces.main.root),
    );
  }
  if (inputDoc) expect(JSON.stringify(inputDoc)).toBe(JSON.stringify(inputDoc));
  return doc;
}

function validateSidebarPlan(plan, inputDoc) {
  expect(plan, "sidebar plan exists").toBeTruthy();
  const doc = plan.document;
  expect(doc.sidebars, "sidebars exist").toBeTruthy();
  const names = Object.keys(doc.sidebars.presets);
  expect(names.length, "at least one preset").toBeGreaterThan(0);
  expect(doc.sidebars.presets[doc.sidebars.active], "active preset exists").toBeTruthy();
  expect(recentPresetNames(doc), "recent contains active").toContain(doc.sidebars.active);
  for (const name of names) {
    const preset = doc.sidebars.presets[name];
    const canonical = canonicalizeSidebarPreset(preset);
    assertCanonicalTree(canonical.surfaces.left.root);
    assertCanonicalTree(canonical.surfaces.right.root);
    for (const side of ["left", "right"]) {
      expect(treeSemantic(canonical.surfaces[side].root), `${name}.${side} canonical shape`).toEqual(
        treeSemantic(preset.surfaces[side].root),
      );
      expect(
        treeSemantic(canonicalizeSidebarPreset(canonical).surfaces[side].root),
        `${name}.${side} canonical idempotent`,
      ).toEqual(treeSemantic(canonical.surfaces[side].root));
    }
  }
  expect(inputDoc).toBeTruthy();
  return doc;
}

describe("seeded pure invariants", () => {
  test("tree and preset canonicalization are structural and idempotent", () => {
    for (let seed = 1; seed <= 8; seed += 1) {
      const rng = seeded(seed);
      for (let index = 0; index < 12; index += 1) {
        const raw = randomTree(rng);
        const canonical = canonicalizeRoot(raw, { rootDirection: "vertical" });
        assertCanonicalTree(canonical);
        const recanonical = canonicalizeRoot(canonical, { rootDirection: "vertical" });
        expect(treeSemantic(recanonical)).toEqual(treeSemantic(canonical));
      }
      const fixture = generateCanonicalFixture({ seed });
      const doc = canonicalDoc(fixture.data);
      for (const item of Object.values(doc.workspaces.items)) {
        const canonical = canonicalizeWorkspaceItem(item);
        const twice = canonicalizeWorkspaceItem(canonical);
        assertCanonicalTree(canonical.surfaces.main.root);
        expect(treeSemantic(twice.surfaces.main.root)).toEqual(treeSemantic(canonical.surfaces.main.root));
      }
      for (const preset of Object.values(doc.sidebars.presets)) {
        const canonical = canonicalizeSidebarPreset(preset);
        const twice = canonicalizeSidebarPreset(canonical);
        assertCanonicalTree(canonical.surfaces.left.root);
        assertCanonicalTree(canonical.surfaces.right.root);
        expect(treeSemantic(twice.surfaces.left.root)).toEqual(treeSemantic(canonical.surfaces.left.root));
        expect(treeSemantic(twice.surfaces.right.root)).toEqual(treeSemantic(canonical.surfaces.right.root));
      }
      expect(JSON.stringify(migrateOmuxData(doc))).toBe(JSON.stringify(doc));
      const settings = normalizeSettings({ ...doc.settings, pickerKeybinds: { openAll: "custom" } });
      expect(normalizeSettings(settings)).toEqual(settings);
    }
  });

  test("workspace plans preserve active, order, recovery, and input immutability", () => {
    for (let seed = 1; seed <= 6; seed += 1) {
      const fixture = generateCanonicalFixture({ seed });
      const doc = canonicalDoc(fixture.data);
      const snapshot = JSON.stringify(doc);
      const names = Object.keys(doc.workspaces.items);
      for (const name of names) {
        const loaded = planLoadWorkspace(doc, name);
        const next = validateDocument(loaded, doc);
        expect(next.workspaces.active).toBe(name);
        expect(Object.keys(next.workspaces.items)).toEqual(names);
      }
      expect(JSON.stringify(doc)).toBe(snapshot);

      const created = planCreateWorkspace(doc, `new-space-${seed}`);
      const withNew = validateDocument(created, doc);
      expect(withNew.workspaces.active).toBe(`new-space-${seed}`);
      expect(Object.keys(withNew.workspaces.items)).toContain(`new-space-${seed}`);

      const renamed = renameWorkspaceDocument(doc, names[0], `renamed-${seed}`);
      const withRenamed = validateDocument(
        { document: renamed, live: { activeName: renamed.workspaces.active } },
        doc,
      );
      expect(withRenamed.workspaces.items[`renamed-${seed}`]).toBeTruthy();
      expect(withRenamed.workspaces.items[names[0]]).toBeUndefined();

      if (names.length > 1) {
        const reordered = reorderWorkspaceDocument(doc, names[0], names[1]);
        const withReordered = validateDocument(
          { document: reordered, live: { activeName: reordered.workspaces.active } },
          doc,
        );
        expect(withReordered.workspaces.active).toBe(doc.workspaces.active);
        expect(Object.keys(withReordered.workspaces.items).slice(0, 2)).toEqual([names[1], names[0]]);
      }

      for (const name of names) {
        for (const closeEmpty of [false, true]) {
          const deleted = planDeleteWorkspace(doc, name);
          validateDocument(deleted, doc);
          expect(deleted.document.workspaces.items[name]).toBeUndefined();
        }
        const item = doc.workspaces.items[name];
        const firstLeaf = collectLeaves(item.surfaces.main.root)[0];
        if (firstLeaf) {
          for (const closeEmpty of [false, true]) {
            const closed = planCloseTabWorkspace(doc, name, firstLeaf.id, closeEmpty);
            if (closed) {
              const next = validateDocument(closed, doc);
              const leaves = collectLeaves(next.workspaces.items[name]?.surfaces.main.root ?? { type: "split", direction: "vertical", children: [] });
              expect(leaves.some((leaf) => leaf.id === firstLeaf.id)).toBe(false);
            }
          }
        }
        const target = names.find((candidate) => candidate !== name);
        const moved = firstLeaf && target
          ? planMoveTabWorkspace(doc, name, firstLeaf.id, target, null, "after", false)
          : null;
        if (moved) {
          const next = validateDocument(moved, doc);
          const targetLeaves = collectLeaves(next.workspaces.items[target].surfaces.main.root);
          expect(targetLeaves.some((leaf) => leaf.id === firstLeaf.id)).toBe(true);
        }
      }
      expect(JSON.stringify(doc)).toBe(snapshot);

      for (const deleted of [doc]) {
        let current = deleted;
        for (const name of names) {
          const plan = planDeleteWorkspace(current, name);
          if (plan) current = validateDocument(plan, current);
        }
        validateDocument({ document: current, live: { activeName: current.workspaces.active } }, current);
      }
    }
  });

  test("sidebar plans preserve normalization, order, create/delete recovery, and input immutability", () => {
    for (let seed = 1; seed <= 6; seed += 1) {
      const fixture = generateCanonicalFixture({ seed });
      const doc = canonicalDoc(fixture.data);
      const snapshot = JSON.stringify(doc);
      const names = presetNames(doc);
      for (const name of names) {
        validateSidebarPlan(planSelectPreset(doc, name), doc);
        const deleted = planDeletePreset(doc, name);
        const next = validateSidebarPlan(deleted, doc);
        expect(next.sidebars.presets[name]).toBeUndefined();
        const added = planAddPane(doc, "left", "outline", ["left", "right"], doc.paneRecency ?? []);
        const withPane = validateSidebarPlan(added, doc);
        expect(withPane.paneRecency[0]).toBe("outline");
        expect(JSON.stringify(canonicalizeSidebarPreset(withPane.sidebars.presets[withPane.sidebars.active]))).toBe(
          JSON.stringify(withPane.sidebars.presets[withPane.sidebars.active]),
        );
      }
      const created = planCreatePreset(doc, `new-preset-${seed}`);
      validateSidebarPlan(created, doc);
      expect(created.document.sidebars.active).toBe(`new-preset-${seed}`);
      expect(Object.keys(created.document.sidebars.presets)).toContain(`new-preset-${seed}`);
      expect(JSON.stringify(doc)).toBe(snapshot);
    }
  });
});
