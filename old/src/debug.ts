let enabled = false;

export function isDebugLoggingEnabled(): boolean {
  return enabled;
}

export function setDebugLogging(value: boolean): void {
  enabled = value;
  if (enabled) console.log("[omux:debug] logging enabled");
}

export function debugLog(scope: string, event: string, details?: () => unknown): void {
  if (!enabled) return;
  const data = details?.();
  if (data === undefined) console.log(`[omux:debug] ${scope}: ${event}`);
  else console.log(`[omux:debug] ${scope}: ${event}`, data);
}
