import fs from "node:fs";
import path from "node:path";

export const DIAGNOSTIC_LIMITS = {
  message: 2000,
  stack: 6000,
  string: 600,
  array: 20,
  objectKeys: 40,
  depth: 5,
  logLines: 60,
  logChars: 6000,
  logReadBytes: 64 * 1024,
  timingEntries: 20,
  probeTimeoutMs: 3000,
} as const;

export type TimingEntry = {
  kind: "test" | "action";
  name: string;
  parent?: string | null;
  ms: number;
  status: string;
  error?: string;
};

export type ProbeResult = {
  ok: boolean;
  error?: string;
  state?: unknown;
};

export type ProbeContext = {
  seed?: number;
  tmp?: string;
  vault?: string;
  logPath?: string;
  artifactsDir?: string;
  timings?: TimingEntry[];
  cli?: (args: string[], timeout?: number) => string;
};

export type BoundedTimingEntry = {
  kind: string;
  name: string;
  parent: string | null;
  ms: number;
  status: string;
  error?: string;
};

export type TimingSummary = {
  total: number;
  totalMs: number;
  tests: { total: number; passed: number; failed: number };
  actions: { total: number; passed: number; failed: number };
  failed: BoundedTimingEntry[];
  recent: BoundedTimingEntry[];
};

export type LaunchLogTail =
  | { available: false; path: string | null; error?: string }
  | {
    available: true;
    path: string | null;
    bytes: number;
    bytesRead: number;
    readTruncated: boolean;
    text: string;
    totalChars: number;
    totalLines: number;
    truncated: boolean;
  };

export type FailureReport = {
  schemaVersion: 1;
  generatedAt: string;
  error: { name: string; message: string; stack: string };
  fixtureSeed: number | string | null;
  paths: { tmp: string | null; vault: string | null; launchLog: string | null };
  timings: TimingSummary;
  probe: { ok: boolean; error: string | null; state: unknown };
  launchLogTail: LaunchLogTail;
};

export type FailureReportInput = {
  error: unknown;
  generatedAt?: string;
  fixtureSeed?: number | string | null;
  paths?: { tmp?: string; vault?: string; launchLog?: string };
  timings?: TimingEntry[];
  probe?: ProbeResult;
  launchLog?: LaunchLogTail;
};

type LimitSet = {
  string: number;
  array: number;
  objectKeys: number;
  depth: number;
};

function safeString(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) return value.message;
  try {
    return value === undefined ? "" : String(value);
  } catch {
    return "[unreadable]";
  }
}

export function boundString(value: unknown, max: number = DIAGNOSTIC_LIMITS.string): string {
  const text = safeString(value);
  return text.length > max ? `${text.slice(0, max)}…[+${text.length - max} chars]` : text;
}

function sanitize(value: unknown, depth: number, seen: WeakSet<object>, limits: LimitSet): unknown {
  if (value === null || typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "string") return boundString(value, limits.string);
  if (typeof value === "bigint") return `${value.toString()}n`;
  if (typeof value === "undefined" || typeof value === "function" || typeof value === "symbol") return String(value);
  if (depth >= limits.depth) return "[max depth]";
  const object = value as object;
  if (seen.has(object)) return "[circular]";
  seen.add(object);
  try {
    if (Array.isArray(value)) {
      const out: unknown[] = value.slice(0, limits.array).map((item) => sanitize(item, depth + 1, seen, limits));
      if (value.length > limits.array) out.push(`[+${value.length - limits.array} items]`);
      return out;
    }
    if (value instanceof Error) {
      return {
        name: boundString(value.name, 120),
        message: boundString(value.message, limits.string),
        stack: boundString(value.stack, limits.string),
      };
    }
    let keys: string[] = [];
    try {
      keys = Object.keys(object);
    } catch (err) {
      return `[unreadable object: ${boundString(err, 120)}]`;
    }
    const out: Record<string, unknown> = {};
    for (const key of keys.slice(0, limits.objectKeys)) {
      try {
        out[key] = sanitize((object as Record<string, unknown>)[key], depth + 1, seen, limits);
      } catch (err) {
        out[key] = `[read error: ${boundString(err, 120)}]`;
      }
    }
    if (keys.length > limits.objectKeys) out.__truncatedKeys = keys.length - limits.objectKeys;
    return out;
  } finally {
    seen.delete(object);
  }
}

export function boundValue(value: unknown): unknown {
  try {
    return sanitize(value, 0, new WeakSet<object>(), DIAGNOSTIC_LIMITS);
  } catch (err) {
    return `[unserializable: ${boundString(err, 120)}]`;
  }
}

export function tailText(
  text: string,
  maxLines: number = DIAGNOSTIC_LIMITS.logLines,
  maxChars: number = DIAGNOSTIC_LIMITS.logChars,
): { text: string; totalChars: number; totalLines: number; truncated: boolean } {
  const lines = text.split(/\r?\n/);
  let kept = lines.slice(-maxLines).join("\n");
  let truncated = lines.length > maxLines;
  if (kept.length > maxChars) {
    kept = kept.slice(-maxChars);
    truncated = true;
  }
  return { text: kept, totalChars: text.length, totalLines: lines.length, truncated };
}

function boundTimingEntry(entry: TimingEntry): BoundedTimingEntry {
  const out: BoundedTimingEntry = {
    kind: boundString(entry.kind, 20),
    name: boundString(entry.name, 240),
    parent: entry.parent == null ? null : boundString(entry.parent, 240),
    ms: Number.isFinite(entry.ms) ? entry.ms : 0,
    status: boundString(entry.status, 20),
  };
  if (entry.error !== undefined) out.error = boundString(entry.error, DIAGNOSTIC_LIMITS.string);
  return out;
}

export function summarizeTimings(timings: TimingEntry[] | undefined): TimingSummary {
  const list = (Array.isArray(timings) ? timings : []).filter((entry) => entry && typeof entry === "object");
  const count = (kind: "test" | "action") => {
    const entries = list.filter((entry) => entry.kind === kind);
    const passed = entries.filter((entry) => entry.status === "pass").length;
    return { total: entries.length, passed, failed: entries.length - passed };
  };
  const totalMs = Math.round(
    list.reduce((sum, entry) => sum + (Number.isFinite(entry.ms) ? entry.ms : 0), 0) * 100,
  ) / 100;
  return {
    total: list.length,
    totalMs,
    tests: count("test"),
    actions: count("action"),
    failed: list.filter((entry) => entry.status !== "pass").slice(-DIAGNOSTIC_LIMITS.timingEntries).map(boundTimingEntry),
    recent: list.slice(-DIAGNOSTIC_LIMITS.timingEntries).map(boundTimingEntry),
  };
}

function describeError(error: unknown): FailureReport["error"] {
  if (error && typeof error === "object" && ("message" in error || "stack" in error)) {
    const record = error as { name?: unknown; message?: unknown; stack?: unknown };
    const name = boundString(record.name ?? "Error", 120);
    const message = boundString(record.message ?? error, DIAGNOSTIC_LIMITS.message);
    const stack = typeof record.stack === "string" && record.stack.length > 0
      ? boundString(record.stack, DIAGNOSTIC_LIMITS.stack)
      : message;
    return { name, message, stack };
  }
  const message = boundString(error, DIAGNOSTIC_LIMITS.message);
  return { name: typeof error, message, stack: message };
}

function boundPath(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? boundString(value, 1024) : null;
}

function boundLaunchLog(log: LaunchLogTail | undefined): LaunchLogTail {
  if (!log || !log.available) {
    return {
      available: false,
      path: boundPath(log?.path),
      ...(log && !log.available && log.error ? { error: boundString(log.error, 300) } : {}),
    };
  }
  const text = log.text.length > DIAGNOSTIC_LIMITS.logChars
    ? log.text.slice(-DIAGNOSTIC_LIMITS.logChars)
    : log.text;
  return {
    available: true,
    path: boundPath(log.path),
    bytes: Number.isFinite(log.bytes) ? log.bytes : 0,
    bytesRead: Number.isFinite(log.bytesRead) ? log.bytesRead : 0,
    readTruncated: log.readTruncated === true,
    text,
    totalChars: Number.isFinite(log.totalChars) ? log.totalChars : text.length,
    totalLines: Number.isFinite(log.totalLines) ? log.totalLines : text.split(/\r?\n/).length,
    truncated: log.truncated === true || text.length < log.text.length,
  };
}

export function buildFailureReport(input: FailureReportInput): FailureReport {
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const probe = input.probe;
  return {
    schemaVersion: 1,
    generatedAt,
    error: describeError(input.error),
    fixtureSeed: typeof input.fixtureSeed === "number" || typeof input.fixtureSeed === "string"
      ? input.fixtureSeed
      : null,
    paths: {
      tmp: boundPath(input.paths?.tmp),
      vault: boundPath(input.paths?.vault),
      launchLog: boundPath(input.paths?.launchLog),
    },
    timings: summarizeTimings(input.timings),
    probe: {
      ok: probe?.ok === true,
      error: probe?.ok === true || !probe?.error ? null : boundString(probe.error, 1000),
      state: probe?.ok === true ? boundValue(probe.state) : null,
    },
    launchLogTail: boundLaunchLog(input.launchLog),
  };
}

export function writeFailureReport(directory: string, report: FailureReport): string {
  fs.mkdirSync(directory, { recursive: true });
  const stamp = report.generatedAt.replace(/[:.]/g, "-");
  let artifactPath = path.join(directory, `failure-${stamp}.json`);
  if (fs.existsSync(artifactPath)) artifactPath = path.join(directory, `failure-${stamp}-${process.pid}.json`);
  fs.writeFileSync(artifactPath, `${JSON.stringify(report, null, 2)}\n`);
  return artifactPath;
}

const PROBE_EXPRESSION = `(async () => {
  const p = app && app.plugins && app.plugins.plugins ? app.plugins.plugins.omux : null;
  const safe = (fn) => {
    try { return fn(); } catch (err) { return { error: String(err && err.message ? err.message : err) }; }
  };
  const textOf = (el, max) => {
    if (!el) return null;
    const text = String(el.textContent || "").replace(/\\s+/g, " ").trim();
    return text.length > max ? text.slice(0, max) + "..." : text;
  };
  const count = (selector, root) => (root || document).querySelectorAll(selector).length;
  const visible = (el) => {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden";
  };
  const describeEl = (el) => {
    if (!el) return null;
    const className = typeof el.className === "string" ? el.className.slice(0, 160) : null;
    return {
      tag: el.tagName ? el.tagName.toLowerCase() : null,
      id: el.id || null,
      className,
      text: textOf(el, 100),
    };
  };
  const sidebar = (mod) => {
    const root = document.querySelector(".workspace-split." + mod);
    return {
      present: !!root,
      visible: visible(root),
      leaves: root ? count(".workspace-leaf", root) : 0,
      headers: root ? count(".workspace-tab-header", root) : 0,
      activeHeaders: root ? count(".workspace-tab-header.is-active", root) : 0,
      activeTitles: root ? Array.from(root.querySelectorAll(".workspace-tab-header.is-active")).slice(0, 12).map((el) => textOf(el, 80)) : [],
    };
  };
  return {
    plugin: {
      present: !!p,
      initialized: safe(() => !!(p && p.initialized)),
      workspace: safe(() => ({
        active: p && p.workspaces ? p.workspaces.activeName : null,
        names: p && p.workspaces && Array.isArray(p.workspaces.names) ? p.workspaces.names.slice(0, 50) : [],
      })),
      sidebars: safe(() => ({
        active: p && p.sidebars ? p.sidebars.activePresetName : null,
        names: p && p.sidebars && Array.isArray(p.sidebars.presetNames) ? p.sidebars.presetNames.slice(0, 50) : [],
      })),
      errorBundle: safe(() => {
        if (!p || typeof p.getErrorBundle !== "function") return { available: false, reason: "unavailable" };
        const raw = p.getErrorBundle();
        if (typeof raw !== "string") return { available: false, reason: "not-string" };
        const parsed = JSON.parse(raw);
        const entries = parsed && Array.isArray(parsed.entries) ? parsed.entries : [];
        return { available: true, totalEntries: entries.length, entries: entries.slice(-40) };
      }),
    },
    dom: safe(() => {
      const main = document.querySelector(".workspace-split.mod-root");
      return {
        title: document.title || null,
        bodyClasses: typeof document.body.className === "string" ? document.body.className.slice(0, 200) : null,
        activeElement: describeEl(document.activeElement),
        workspaceLeaves: count(".workspace-leaf"),
        workspaceHeaders: count(".workspace-tab-header"),
        activeWorkspaceHeaders: count(".workspace-tab-header.is-active"),
        main: {
          present: !!main,
          visible: visible(main),
          leaves: main ? count(".workspace-leaf", main) : 0,
          headers: main ? count(".workspace-tab-header", main) : 0,
          activeHeaders: main ? count(".workspace-tab-header.is-active", main) : 0,
          activeHeaderTitle: textOf(main ? main.querySelector(".workspace-tab-header.is-active") : null, 120),
          activeLeafType: app && app.workspace && app.workspace.activeLeaf && app.workspace.activeLeaf.view
            ? app.workspace.activeLeaf.view.getViewType()
            : null,
        },
        left: sidebar("mod-left-split"),
        right: sidebar("mod-right-split"),
      };
    }),
  };
})()`;

function parseEvalOutput(out: string): unknown {
  if (/^Error:/.test(out)) throw new Error(out);
  const idx = out.lastIndexOf("=> ");
  if (idx < 0) return { raw: boundString(out, DIAGNOSTIC_LIMITS.string) };
  const raw = out.slice(idx + 3).trim();
  try {
    return JSON.parse(raw);
  } catch {
    return { raw: boundString(raw, DIAGNOSTIC_LIMITS.string) };
  }
}

function runProbe(ctx: ProbeContext): ProbeResult {
  if (typeof ctx.cli !== "function") return { ok: false, error: "cli unavailable" };
  try {
    const out = ctx.cli(["eval", `code=${PROBE_EXPRESSION}`], DIAGNOSTIC_LIMITS.probeTimeoutMs);
    return { ok: true, state: parseEvalOutput(out) };
  } catch (err) {
    return { ok: false, error: boundString(err, 1000) };
  }
}

function readLogTail(logPath: string | undefined): LaunchLogTail {
  if (!logPath) return { available: false, path: null, error: "no launch log path" };
  let fd: number | null = null;
  try {
    const size = fs.statSync(logPath).size;
    const bytesToRead = Math.min(size, DIAGNOSTIC_LIMITS.logReadBytes);
    const buffer = Buffer.alloc(bytesToRead);
    fd = fs.openSync(logPath, "r");
    fs.readSync(fd, buffer, 0, bytesToRead, Math.max(0, size - bytesToRead));
    const tail = tailText(buffer.toString("utf8"), DIAGNOSTIC_LIMITS.logLines, DIAGNOSTIC_LIMITS.logChars);
    return {
      available: true,
      path: logPath,
      bytes: size,
      bytesRead: bytesToRead,
      readTruncated: size > bytesToRead,
      ...tail,
    };
  } catch (err) {
    return { available: false, path: logPath, error: boundString(err, 300) };
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
    }
  }
}

export function captureFailureDiagnostics(
  ctx: ProbeContext,
  error: unknown,
  options: { now?: Date } = {},
): string | null {
  try {
    const generatedAt = (options.now ?? new Date()).toISOString();
    const probe = runProbe(ctx);
    const launchLog = readLogTail(ctx.logPath);
    const report = buildFailureReport({
      error,
      generatedAt,
      fixtureSeed: typeof ctx.seed === "number" || typeof ctx.seed === "string" ? ctx.seed : null,
      paths: { tmp: ctx.tmp, vault: ctx.vault, launchLog: ctx.logPath },
      timings: ctx.timings,
      probe,
      launchLog,
    });
    const baseDir = ctx.artifactsDir ?? path.join(process.cwd(), "artifacts");
    return writeFailureReport(path.join(baseDir, "e2e-failures"), report);
  } catch {
    return null;
  }
}
