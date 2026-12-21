export type LogLevel = "debug" | "error";

export interface LogEntry {
  timestamp: string;
  level: LogLevel;
  scope: string;
  event: string;
  details?: unknown;
}

export interface LogAdapter {
  mkdir?(path: string): Promise<void>;
  write?(path: string, data: string): Promise<void>;
  append?(path: string, data: string): Promise<void>;
}

interface SessionConfig {
  adapter?: LogAdapter;
  dir?: string;
  metadata?: Record<string, unknown>;
}

class SessionLogger {
  private debugEnabled = false;
  private entries: LogEntry[] = [];
  private lines: string[] = [];
  private config: SessionConfig = {};
  private sessionPath: string | null = null;
  private initialized = false;
  private writeChain: Promise<void> = Promise.resolve();

  configure(config: SessionConfig): void {
    this.config = config;
    this.entries = [];
    this.lines = [];
    this.initialized = false;
    this.writeChain = Promise.resolve();
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    this.sessionPath = config.dir ? `${config.dir}/sessions/omux-${stamp}.log` : null;
  }

  setDebugEnabled(value: boolean): void {
    this.debugEnabled = value;
  }

  isDebugEnabled(): boolean {
    return this.debugEnabled;
  }

  debug(scope: string, event: string, details?: unknown): void {
    if (!this.debugEnabled) return;
    this.record("debug", scope, event, details);
  }

  debugAlways(scope: string, event: string, details?: unknown): void {
    this.record("debug", scope, event, details);
  }

  error(scope: string, event: string, details?: unknown): void {
    this.record("error", scope, event, details);
  }

  getEntries(): LogEntry[] {
    return this.entries.slice();
  }

  getSessionPath(): string | null {
    return this.sessionPath;
  }

  buildErrorBundle(): string {
    return JSON.stringify({
      generatedAt: new Date().toISOString(),
      metadata: this.config.metadata ?? {},
      sessionPath: this.sessionPath,
      entries: this.entries,
    }, null, 2);
  }

  private record(level: LogLevel, scope: string, event: string, details?: unknown): void {
    const entry: LogEntry = {
      timestamp: new Date().toISOString(),
      level,
      scope,
      event,
      ...(details !== undefined ? { details } : {}),
    };
    this.entries.push(entry);
    if (this.entries.length > 5000) this.entries.splice(0, this.entries.length - 5000);
    const line = `${JSON.stringify(entry)}\n`;
    this.lines.push(line);
    if (this.lines.length > 5000) this.lines.splice(0, this.lines.length - 5000);
    void this.persistEntry(line);
  }

  private persistEntry(line: string): Promise<void> {
    const adapter = this.config.adapter;
    const path = this.sessionPath;
    if (!adapter || !path) return Promise.resolve();
    this.writeChain = this.writeChain
      .then(async () => {
        if (!this.initialized) {
          this.initialized = true;
          if (adapter.mkdir) {
            try {
              await adapter.mkdir(path.slice(0, path.lastIndexOf("/")));
            } catch {
              // Directory may already exist.
            }
          }
        }
        const payload = `${JSON.stringify({
          session: path,
          startedAt: new Date().toISOString(),
          metadata: this.config.metadata ?? {},
        })}\n${this.lines.join("")}`;
        if (adapter.append) await adapter.append(path, line);
        else if (adapter.write) await adapter.write(path, payload);
      })
      .catch((err) => {
        console.error("omux: failed to write session log", err);
      });
    return this.writeChain;
  }
}

export const logger = new SessionLogger();

export function debugLog(scope: string, event: string, details?: (() => unknown) | unknown): void {
  if (!logger.isDebugEnabled()) return;
  const value = typeof details === "function" ? (details as () => unknown)() : details;
  logger.debug(scope, event, value);
}

export function logError(scope: string, event: string, details?: (() => unknown) | unknown): void {
  const value = typeof details === "function" ? (details as () => unknown)() : details;
  logger.error(scope, event, value);
}

export function setDebugLogging(value: boolean): void {
  logger.setDebugEnabled(value);
}

export function isDebugLoggingEnabled(): boolean {
  return logger.isDebugEnabled();
}
