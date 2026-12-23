/** Minimal vault-relative file boundary; storage modules perform all I/O through it. */
export interface StorageAdapter {
  read(path: string): Promise<string>;
  write(path: string, data: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  mkdir?(path: string): Promise<void>;
}

export function normalizeDir(dir: string): string {
  return dir.replace(/\/+$/, "");
}

/** Joins vault-relative forward-slash paths without requiring a filesystem module. */
export function joinPath(dir: string, name: string): string {
  const base = normalizeDir(dir);
  return base ? `${base}/${name}` : name;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  return String(error) || "unknown error";
}

/** Identifies mkdir conflicts on existing directories; callers tolerate only this error class. */
export function isAlreadyExistsError(error: unknown): boolean {
  if (error && typeof error === "object" && "code" in error) {
    const code = error.code;
    if (code === "EEXIST" || code === "FILE_EXISTS") return true;
  }
  return /already exists|\bEEXIST\b|file exists/i.test(errorMessage(error));
}

