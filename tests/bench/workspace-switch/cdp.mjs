import net from "node:net";

export const CDP_METRIC_NAMES = [
  "TaskDuration",
  "ScriptDuration",
  "LayoutDuration",
  "RecalcStyleDuration",
  "LayoutCount",
  "RecalcStyleCount",
  "JSHeapUsedSize",
  "Nodes",
  "Documents",
  "Frames",
  "EventListeners",
];

// Durations/counters are monotonic sample deltas. Heap/DOM/event values are
// gauges, so the main value is the end-of-sample reading and *Delta carries the
// signed change over the sample.
export const CDP_GAUGE_METRICS = new Set([
  "JSHeapUsedSize",
  "Nodes",
  "Documents",
  "Frames",
  "EventListeners",
]);

export async function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => (port ? resolve(port) : reject(new Error("Could not allocate a CDP port"))));
    });
  });
}

/**
 * Polls the debugging port for the Obsidian app page target and opens a minimal CDP client.
 * Connection/compatibility errors throw here; post-connect capability failures are recorded in
 * `capabilities.errors` and returned as `{ ok: false }` so benchmarks can report degraded mode.
 */
export async function connectObsidianCdp(port, options = {}) {
  const timeoutMs = options.timeoutMs ?? 15000;
  const deadline = Date.now() + timeoutMs;
  let target = null;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (response.ok) {
        const targets = await response.json();
        const pages = Array.isArray(targets) ? targets.filter((item) => item?.type === "page" && item.webSocketDebuggerUrl) : [];
        target = pages.find((item) => typeof item.url === "string" && item.url.startsWith("app://obsidian.md")) ?? pages[0] ?? null;
        if (target) break;
      }
    } catch (err) {
      lastError = err;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  if (!target) {
    throw new Error(`CDP target not found on port ${port}${lastError ? `: ${lastError.message}` : ""}`);
  }
  if (typeof WebSocket !== "function") {
    throw new Error("Global WebSocket is unavailable in this runtime");
  }
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out connecting to CDP WebSocket")), 5000);
    socket.onopen = () => {
      clearTimeout(timer);
      resolve();
    };
    socket.onerror = (event) => {
      clearTimeout(timer);
      reject(new Error(`CDP WebSocket error${event?.message ? `: ${event.message}` : ""}`));
    };
  });

  let nextId = 0;
  const pending = new Map();
  socket.onmessage = (event) => {
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(`${message.error.message ?? "CDP error"} (${message.error.code ?? "unknown"})`));
      else resolve(message.result);
    }
  };
  socket.onclose = () => {
    for (const { reject } of pending.values()) reject(new Error("CDP socket closed"));
    pending.clear();
  };

  /** Sends one CDP command and resolves its result; rejects on CDP error or socket close. */
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      try {
        socket.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        pending.delete(id);
        reject(err);
      }
    });
  }

  const capabilities = {
    connected: true,
    viewportOverride: false,
    cpuThrottling: false,
    performanceMetrics: false,
    errors: [],
  };

  async function setViewport(width, height) {
    try {
      await send("Emulation.setDeviceMetricsOverride", {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: false,
        screenWidth: width,
        screenHeight: height,
      });
      capabilities.viewportOverride = true;
      return { ok: true };
    } catch (err) {
      capabilities.errors.push(`viewport: ${String(err?.message ?? err)}`);
      return { ok: false, error: String(err?.message ?? err) };
    }
  }

  async function clearViewport() {
    try { await send("Emulation.clearDeviceMetricsOverride"); } catch {}
  }

  async function setCpuThrottle(rate) {
    try {
      await send("Emulation.setCPUThrottlingRate", { rate });
      if (rate > 1) capabilities.cpuThrottling = true;
      return { ok: true, rate };
    } catch (err) {
      capabilities.errors.push(`cpu-throttle: ${String(err?.message ?? err)}`);
      return { ok: false, rate, error: String(err?.message ?? err) };
    }
  }

  async function enablePerformance() {
    try {
      await send("Performance.enable");
      capabilities.performanceMetrics = true;
      return { ok: true };
    } catch (err) {
      capabilities.errors.push(`performance: ${String(err?.message ?? err)}`);
      return { ok: false, error: String(err?.message ?? err) };
    }
  }

  async function getMetrics() {
    if (!capabilities.performanceMetrics) return { ok: false, error: "Performance domain not enabled", metrics: {} };
    try {
      const result = await send("Performance.getMetrics");
      const metrics = {};
      for (const entry of result?.metrics ?? []) {
        if (typeof entry?.name === "string" && typeof entry.value === "number") metrics[entry.name] = entry.value;
      }
      return { ok: true, metrics };
    } catch (err) {
      return { ok: false, error: String(err?.message ?? err), metrics: {} };
    }
  }

  function close() {
    try { socket.close(); } catch {}
  }

  return {
    target,
    capabilities,
    send,
    setViewport,
    clearViewport,
    setCpuThrottle,
    enablePerformance,
    getMetrics,
    close,
  };
}

/**
 * Computes the selected CDP metric changes between two Performance.getMetrics snapshots.
 * Durations/counters become the delta; gauge metrics keep the after value as the main field
 * and expose signed `*Delta` alongside `Before`/`After`. Pure; missing metrics are omitted.
 */
export function diffMetrics(before, after) {
  const out = {};
  for (const name of CDP_METRIC_NAMES) {
    const a = before?.[name];
    const b = after?.[name];
    if (typeof a === "number" && typeof b === "number") {
      const delta = b - a;
      out[name] = CDP_GAUGE_METRICS.has(name) ? b : delta;
      out[`${name}Delta`] = delta;
      out[`${name}Before`] = a;
      out[`${name}After`] = b;
    }
  }
  return out;
}
