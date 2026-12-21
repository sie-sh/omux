export function canonicalizeSide(node) {
  if (!node) return null;
  const norm = (n) => {
    if (!n) return null;
    if (n.type === "leaf") return { type: "leaf", viewType: n.viewType };
    if (n.type === "tabs") {
      const children = (n.children ?? []).filter((c) => c && c.type === "leaf").map(norm);
      if (children.length === 0) return null;
      const out = { type: "tabs", children };
      if (typeof n.currentTab === "number" && n.currentTab > 0) out.currentTab = Math.min(Math.floor(n.currentTab), children.length - 1);
      if (n.stacked === true) out.stacked = true;
      if (typeof n.dimension === "number") out.dimension = n.dimension;
      return out;
    }
    if (n.type === "split") {
      const children = [];
      for (const c of n.children ?? []) {
        const x = norm(c);
        if (!x) continue;
        if (x.type === "leaf") children.push({ type: "tabs", children: [x] });
        else children.push(x);
      }
      if (children.length === 0) return null;
      const out = { type: "split", direction: n.direction === "vertical" ? "vertical" : "horizontal", children };
      if (typeof n.dimension === "number") out.dimension = n.dimension;
      if (typeof n.width === "number") out.width = n.width;
      return out;
    }
    return null;
  };
  const inner = norm(node);
  if (!inner) return null;
  if (inner.type === "split") return { ...inner, direction: "horizontal" };
  return { type: "split", direction: "horizontal", children: [inner.type === "tabs" ? inner : { type: "tabs", children: [inner] }] };
}
export function canonicalizePreset(preset) {
  const out = { left: canonicalizeSide(preset?.left), right: canonicalizeSide(preset?.right) };
  if (typeof preset?.leftOpen === "boolean") out.leftOpen = preset.leftOpen;
  if (typeof preset?.rightOpen === "boolean") out.rightOpen = preset.rightOpen;
  return out;
}
export function sameModel(a, b, ignoreDimensions = false) {
  if (a == null || b == null) return a === b;
  const norm = (n) => {
    if (!n) return null;
    if (n.type === "leaf") return { type: "leaf", viewType: n.viewType };
    if (n.type === "tabs") {
      const out = { type: "tabs", children: n.children.map(norm) };
      if (n.currentTab) out.currentTab = n.currentTab;
      if (n.stacked) out.stacked = true;
      if (!ignoreDimensions && typeof n.dimension === "number") out.dimension = n.dimension;
      return out;
    }
    const out = { type: "split", direction: n.direction ?? "horizontal", children: n.children.map(norm) };
    if (!ignoreDimensions && typeof n.dimension === "number") out.dimension = n.dimension;
    if (!ignoreDimensions && typeof n.width === "number") out.width = n.width;
    return out;
  };
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

export function sameOptionalOpen(a, b) {
  return typeof a !== "boolean" || typeof b !== "boolean" || a === b;
}

export function samePresetModel(a, b, ignoreDimensions = true) {
  return sameModel(a?.left ?? null, b?.left ?? null, ignoreDimensions)
    && sameModel(a?.right ?? null, b?.right ?? null, ignoreDimensions)
    && sameOptionalOpen(a?.leftOpen, b?.leftOpen)
    && sameOptionalOpen(a?.rightOpen, b?.rightOpen);
}

export function dimensionIssues(snap) {
  const issues = [];
  const expected = canonicalizePreset(snap.preset);
  const actual = canonicalizePreset(snap.liveCapture);
  const compare = (exp, act, side) => {
    if (!exp || !act) return;
    if (exp.type !== act.type) return;
    if (exp.type === "split") {
      if (typeof exp.width === "number") {
        if (typeof act.width !== "number" || Math.abs(act.width - exp.width) >= 0.5) {
          issues.push(`${side}: width ${act.width} != ${exp.width}`);
        }
        const rootSize = snap.rootSizes?.[side];
        if (typeof rootSize === "number" && Math.abs(rootSize - exp.width) >= 0.5) {
          issues.push(`${side}: live sidedock size ${rootSize} != ${exp.width}`);
        }
      }
      if (typeof exp.dimension === "number") {
        if (typeof act.dimension !== "number" || Math.abs(act.dimension - exp.dimension) >= 0.5) {
          issues.push(`${side}: split dimension ${act.dimension} != ${exp.dimension}`);
        }
      }
      exp.children.forEach((child, i) => compare(child, act.children?.[i], `${side}/${i}`));
    } else if (exp.type === "tabs") {
      if (typeof exp.dimension === "number") {
        if (typeof act.dimension !== "number" || Math.abs(act.dimension - exp.dimension) >= 0.5) {
          issues.push(`${side}: tabs dimension ${act.dimension} != ${exp.dimension}`);
        }
      }
    }
  };
  compare(expected.left, actual.left, "left");
  compare(expected.right, actual.right, "right");
  return issues;
}

export function domIssues(snap) {
  const issues = [];
  const checkNode = (node, side, pathLabel) => {
    if (!node) return;
    if (node.type === "split") {
      const n = node.children.length;
      if (JSON.stringify(node.domChildOrder) !== JSON.stringify(Array.from({ length: n }, (_, i) => i))) {
        issues.push(`${side}${pathLabel}: split DOM child order ${JSON.stringify(node.domChildOrder)} != 0..${n - 1}`);
      }
      node.children.forEach((child, i) => checkNode(child, side, `${pathLabel}/${i}`));
      return;
    }
    if (node.type !== "tabs") return;
    const n = node.children.length;
    if (n === 0) return;
    const expectedOrder = Array.from({ length: n }, (_, i) => i);
    if (JSON.stringify(node.headerOrder) !== JSON.stringify(expectedOrder)) {
      issues.push(`${side}${pathLabel}: tab header DOM order ${JSON.stringify(node.headerOrder)} != ${JSON.stringify(expectedOrder)}`);
    }
    if (JSON.stringify(node.contentOrder) !== JSON.stringify(expectedOrder)) {
      issues.push(`${side}${pathLabel}: leaf container DOM order ${JSON.stringify(node.contentOrder)} != ${JSON.stringify(expectedOrder)}`);
    }
    if (node.staleHeaders > 0) issues.push(`${side}${pathLabel}: ${node.staleHeaders} stale tab header(s)`);
    if (node.staleContents > 0) issues.push(`${side}${pathLabel}: ${node.staleContents} stale leaf container(s)`);
    const current = Math.max(0, Math.min(n - 1, node.currentTab ?? 0));
    const expectedActive = Array.from({ length: n }, (_, i) => i === current);
    if (JSON.stringify(node.activeHeaders) !== JSON.stringify(expectedActive)) {
      issues.push(`${side}${pathLabel}: active tab headers ${JSON.stringify(node.activeHeaders)} != ${JSON.stringify(expectedActive)}`);
    }
    const expectedVisible = node.isStacked ? Array.from({ length: n }, () => true) : expectedActive;
    if (JSON.stringify(node.visible) !== JSON.stringify(expectedVisible)) {
      issues.push(`${side}${pathLabel}: visible leaves ${JSON.stringify(node.visible)} != ${JSON.stringify(expectedVisible)}`);
    }
    node.children.forEach((child, i) => {
      if (!child.connected) issues.push(`${side}${pathLabel}/${i}: leaf container not connected`);
      if (child.viewType !== node.modelChildren[i]) issues.push(`${side}${pathLabel}/${i}: DOM view ${child.viewType} != model ${node.modelChildren[i]}`);
      checkNode(child, side, `${pathLabel}/${i}`);
    });
  };
  checkNode(snap.leftDom, "left", "");
  checkNode(snap.rightDom, "right", "");
  return issues;
}
