import type { ScopedStorage } from "./types";

/** In-memory fallback for when localStorage is unavailable (private mode, sandboxed iframes). */
const memory = new Map<string, string>();

function rawGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return memory.get(key) ?? null;
  }
}

function rawSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    memory.set(key, value);
  }
}

function rawRemove(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    memory.delete(key);
  }
}

export function createScopedStorage(scope: string): ScopedStorage {
  const prefix = `workbench:${scope}:`;
  return {
    get<T>(key: string, fallback: T): T {
      const raw = rawGet(prefix + key);
      if (raw == null) return fallback;
      try {
        return JSON.parse(raw) as T;
      } catch {
        return fallback;
      }
    },
    set(key, value) {
      rawSet(prefix + key, JSON.stringify(value));
    },
    remove(key) {
      rawRemove(prefix + key);
    },
  };
}
