import { parseSpace } from "./store";
import { contentKey } from "./fingerprint";

/**
 * Index data for one knowledge-space file. Kept free of browser APIs so the build (vite.config.ts)
 * can compute the Library index from the repo's files.
 */
export interface LibraryIndexEntry {
  /** Path inside the source, e.g. "nursing/endocrine/thyroid.json". */
  path: string;
  title: string;
  description: string;
  id: string | null;
  concepts: number;
  /** Content fingerprint (see contentKey), to compare with the user's copy. */
  contentKey: string;
}

/** Summary fields read from a file's JSON, or null if it isn't a knowledge space. */
function summarize(text: string): Pick<LibraryIndexEntry, "title" | "description" | "id" | "concepts"> | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  const root = (data ?? {}) as Record<string, unknown>;
  const s = (root.space ?? root) as Record<string, unknown>;
  if (!Array.isArray(s.items)) return null;
  return {
    title: String(s.title ?? "Untitled"),
    description: String(s.description ?? ""),
    id: typeof s.id === "string" ? s.id : null,
    concepts: (s.items as unknown[]).length,
  };
}

/** The index entry for a file, or null if it isn't a usable knowledge space. */
export function indexEntry(path: string, text: string): LibraryIndexEntry | null {
  const sum = summarize(text);
  if (!sum) return null;
  try {
    return { path, ...sum, contentKey: contentKey(parseSpace(text, "_").space) };
  } catch {
    return null;
  }
}
