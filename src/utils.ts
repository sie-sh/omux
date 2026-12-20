export function hasOwn(obj: object, key: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

export function deepClone<T>(value: T): T {
  if (value === undefined) return value;
  return JSON.parse(JSON.stringify(value)) as T;
}

export function swapRecordKeys<T>(record: Record<string, T>, a: string, b: string): Record<string, T> {
  if (a === b || !hasOwn(record, a) || !hasOwn(record, b)) return record;
  const out: Record<string, T> = {};
  for (const [key, value] of Object.entries(record)) {
    if (key === a) out[b] = value;
    else if (key === b) out[a] = value;
    else out[key] = value;
  }
  return out;
}

export function uniqueName(taken: Iterable<string>, base: string): string {
  const set = new Set(taken);
  if (!set.has(base)) return base;
  for (let i = 2; ; i += 1) {
    const candidate = `${base} ${i}`;
    if (!set.has(candidate)) return candidate;
  }
}

export function nextWorkspaceName(taken: Iterable<string>, base = "workspace"): string {
  const set = new Set(taken);
  for (let i = 1; ; i += 1) {
    const candidate = `${base} ${i}`;
    if (!set.has(candidate)) return candidate;
  }
}

export function randomLayoutId(): string {
  const bytes = new Uint8Array(8);
  const cryptoObj = (globalThis as { crypto?: { getRandomValues?(arr: Uint8Array): Uint8Array } }).crypto;
  if (cryptoObj?.getRandomValues) {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
