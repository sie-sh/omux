export function hasOwn(obj: object, key: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

export function deepClone<T>(value: T): T {
  if (value === undefined) return value;
  return JSON.parse(JSON.stringify(value)) as T;
}

export function isUnsafeRecordKey(key: string): boolean {
  return key === "__proto__";
}

export function swapRecordKeys<T>(record: Record<string, T>, a: string, b: string): Record<string, T> {
  if (isUnsafeRecordKey(a) || isUnsafeRecordKey(b)) throw new Error("omux: unsafe object key");
  if (a === b || !hasOwn(record, a) || !hasOwn(record, b)) return record;
  const keys = Object.keys(record);
  const first = keys.indexOf(a);
  const second = keys.indexOf(b);
  if (first < 0 || second < 0) return record;
  [keys[first], keys[second]] = [keys[second]!, keys[first]!];
  const out: Record<string, T> = {};
  for (const key of keys) out[key] = record[key]!;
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

export function randomId(): string {
  const bytes = new Uint8Array(8);
  const cryptoObj = (globalThis as { crypto?: { getRandomValues?(arr: Uint8Array): Uint8Array } }).crypto;
  if (cryptoObj?.getRandomValues) cryptoObj.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
