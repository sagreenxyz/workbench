import type { KsSpace } from "./model";
import { parseSpace } from "./store";

/**
 * Sources of knowledge-space files other than a one-off import:
 * - the Library: files in the repo's library/knowledge-spaces/ folder (a copy of the claude.ai
 *   Project's folder), bundled into the app at build time;
 * - a local folder the user opens from their computer.
 */

export interface LibraryEntry {
  /** Path inside the source, e.g. "nursing/endocrine/thyroid.json". */
  path: string;
  /** Folder names leading to the file, e.g. ["nursing", "endocrine"]. */
  folders: string[];
  fileName: string;
  title: string;
  description: string;
  id: string | null;
  concepts: number;
  /** Content fingerprint (see contentKey), to compare with the user's copy. */
  contentKey: string;
  /** Loads the file's text. */
  read: () => Promise<string>;
}

/** Summary fields read from a file's JSON, or null if it isn't a knowledge space. */
function summarize(text: string): Pick<LibraryEntry, "title" | "description" | "id" | "concepts"> | null {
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

function entryFor(path: string, text: string | null, read: () => Promise<string>): LibraryEntry | null {
  const parts = path.split("/").filter(Boolean);
  const fileName = parts.pop() ?? path;
  const sum = text === null ? null : summarize(text);
  if (text !== null && !sum) return null;
  let key = "";
  if (text !== null) {
    try {
      key = contentKey(parseSpace(text, "_").space);
    } catch {
      return null;
    }
  }
  return {
    contentKey: key,
    path,
    folders: parts,
    fileName,
    title: sum?.title ?? fileName.replace(/\.json$/i, ""),
    description: sum?.description ?? "",
    id: sum?.id ?? null,
    concepts: sum?.concepts ?? 0,
    read,
  };
}

/** Explorer order: within each folder, subfolders first, then files, each alphabetically. */
function byPath(a: LibraryEntry, b: LibraryEntry): number {
  const pa = a.path.split("/"), pb = b.path.split("/");
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    const aDir = i < pa.length - 1, bDir = i < pb.length - 1;
    if (aDir !== bDir) return aDir ? -1 : 1;
    const c = pa[i].localeCompare(pb[i], undefined, { sensitivity: "base", numeric: true });
    if (c) return c;
  }
  return pa.length - pb.length;
}

// ------------------------------------------------------------ bundled library

const bundled = import.meta.glob("../../../library/knowledge-spaces/**/*.json", { eager: true, query: "?raw", import: "default" }) as Record<string, string>;

/** Every knowledge space in the bundled Library, sorted by path. */
export const LIBRARY: LibraryEntry[] = Object.entries(bundled)
  .map(([key, text]) => {
    const path = key.replace(/^.*\/library\/knowledge-spaces\//, "");
    return entryFor(path, text, async () => text);
  })
  .filter((e): e is LibraryEntry => !!e)
  .sort(byPath);

// ------------------------------------------------------------ local folder

/** True when the browser can open a folder and re-read it later (Chrome, Edge). */
export const canPickDirectory = typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === "function";

interface DirHandle {
  kind: "directory";
  name: string;
  values(): AsyncIterable<DirHandle | FileHandle>;
  queryPermission?(o: { mode: "read" }): Promise<PermissionState>;
  requestPermission?(o: { mode: "read" }): Promise<PermissionState>;
}
interface FileHandle {
  kind: "file";
  name: string;
  getFile(): Promise<File>;
}

const MAX_FILE = 5 * 1024 * 1024;
const MAX_DEPTH = 6;

/** A folder on the user's computer, listed as knowledge-space files. */
export class LocalFolder {
  entries: LibraryEntry[] = [];
  skipped = 0;

  private constructor(public name: string, private handle: DirHandle | null, private files: File[] | null) {}

  /** Ask the user for a folder. Resolves to null if they cancel. */
  static async pick(): Promise<LocalFolder | null> {
    if (canPickDirectory) {
      try {
        const handle = await (window as unknown as { showDirectoryPicker(o: object): Promise<DirHandle> }).showDirectoryPicker({ mode: "read" });
        const folder = new LocalFolder(handle.name, handle, null);
        await saveHandle(handle);
        await folder.scan();
        return folder;
      } catch (err) {
        if ((err as Error).name === "AbortError") return null;
        throw err;
      }
    }
    // Other browsers: a folder upload. The listing lasts until the page is reloaded.
    const files = await pickFolderFiles();
    if (!files) return null;
    const name = (files[0] as File & { webkitRelativePath?: string })?.webkitRelativePath?.split("/")[0] || "Folder";
    const folder = new LocalFolder(name, null, files);
    await folder.scan();
    return folder;
  }

  /** The folder opened in an earlier visit, if the browser kept it (Chrome, Edge). */
  static async remembered(): Promise<LocalFolder | null> {
    const handle = await loadHandle();
    return handle ? new LocalFolder(handle.name, handle, null) : null;
  }

  /** Whether the folder can be read without asking the user again. */
  async hasPermission(): Promise<boolean> {
    if (!this.handle) return true;
    return (await this.handle.queryPermission?.({ mode: "read" })) === "granted";
  }

  /** Ask again for permission (must be called from a click). */
  async requestPermission(): Promise<boolean> {
    if (!this.handle) return true;
    return (await this.handle.requestPermission?.({ mode: "read" })) === "granted";
  }

  /** Read the folder and list its knowledge-space files. */
  async scan(): Promise<void> {
    const found: LibraryEntry[] = [];
    let skipped = 0;
    const add = async (path: string, file: File) => {
      if (!/\.json$/i.test(file.name)) return;
      if (file.size > MAX_FILE) {
        skipped++;
        return;
      }
      const text = await file.text();
      const e = entryFor(path, text, async () => text);
      if (e) found.push(e);
      else skipped++;
    };
    if (this.handle) {
      const walk = async (dir: DirHandle, prefix: string, depth: number): Promise<void> => {
        for await (const child of dir.values()) {
          if (child.name.startsWith(".")) continue;
          if (child.kind === "directory") {
            if (depth < MAX_DEPTH) await walk(child, `${prefix}${child.name}/`, depth + 1);
          } else {
            await add(prefix + child.name, await child.getFile());
          }
        }
      };
      await walk(this.handle, "", 0);
    } else if (this.files) {
      for (const f of this.files) {
        const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
        await add(rel.split("/").slice(1).join("/") || f.name, f);
      }
    }
    this.entries = found.sort(byPath);
    this.skipped = skipped;
  }

  /** Stop remembering this folder. */
  async forget(): Promise<void> {
    await saveHandle(null);
  }
}

function pickFolderFiles(): Promise<File[] | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.setAttribute("webkitdirectory", "");
    input.addEventListener("change", () => resolve(input.files?.length ? [...input.files] : null));
    input.addEventListener("cancel", () => resolve(null));
    input.click();
  });
}

// A directory handle can't go in localStorage, but IndexedDB can store it.
const DB = "workbench-knowledge-space";
const STORE = "handles";

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Remember the folder for the next visit. Best effort: if the browser can't store it, the folder still opens. */
async function saveHandle(handle: DirHandle | null): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, "readwrite");
      if (handle) tx.objectStore(STORE).put(handle, "localFolder");
      else tx.objectStore(STORE).delete("localFolder");
      tx.oncomplete = tx.onerror = tx.onabort = () => resolve();
    });
  } catch {
    /* Not storable here; the user will pick the folder again next time. */
  } finally {
    db.close();
  }
}

async function loadHandle(): Promise<DirHandle | null> {
  const db = await openDb();
  if (!db) return null;
  const handle = await new Promise<DirHandle | null>((resolve) => {
    const req = db.transaction(STORE, "readonly").objectStore(STORE).get("localFolder");
    req.onsuccess = () => resolve((req.result as DirHandle) ?? null);
    req.onerror = () => resolve(null);
  });
  db.close();
  return handle;
}

// ------------------------------------------------------------ comparing versions

/**
 * A fingerprint of a space's content, ignoring layout and view state (positions, folding,
 * timestamps), so a library file can be compared with the copy the user already has.
 */
export function contentKey(s: KsSpace): string {
  return JSON.stringify({
    t: s.title,
    d: s.description,
    r: s.rationale ?? "",
    o: s.orientation ?? "lr",
    g: (s.groups ?? []).map(({ id, label, rationale, placement }) => [id, label, rationale ?? "", placement ?? ""]),
    i: s.items.map(({ id, label, notes, kind, group, placement }) => [id, label, notes, kind ?? "", group ?? "", placement ?? ""]),
    e: s.edges.map((e) => [e.from, e.to]),
    q: s.sequence,
    l: (s.glossary ?? []).map(({ term, definition, aliases }) => [term, definition, aliases ?? []]),
  });
}
