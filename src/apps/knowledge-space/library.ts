import { contentKey } from "./fingerprint";
import { indexEntry, type LibraryIndexEntry } from "./library-index";
import libraryIndex from "virtual:ks-library";

export { contentKey };

/**
 * Sources of knowledge-space files other than a one-off import:
 * - the Library: files in the repo's library/knowledge-spaces/ folder (a copy of the claude.ai
 *   Project's folder). Only a small index (titles and fingerprints) is built into the app; each
 *   file is downloaded from the site, which is deployed from the repo, when it's opened;
 * - a local folder the user opens from their computer.
 */

export interface LibraryEntry extends LibraryIndexEntry {
  /** Folder names leading to the file, e.g. ["nursing", "endocrine"]. */
  folders: string[];
  fileName: string;
  /** Loads the file's text. */
  read: () => Promise<string>;
}

function entryFor(path: string, text: string, read: () => Promise<string>): LibraryEntry | null {
  const x = indexEntry(path, text);
  if (!x) return null;
  const parts = path.split("/").filter(Boolean);
  const fileName = parts.pop() ?? path;
  return { ...x, folders: parts, fileName, read };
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

// ------------------------------------------------------------ library (downloaded on demand)

/** Where the deployed site serves the library files (copied there from the repo at build time). */
export const LIBRARY_BASE = "./library/knowledge-spaces/";

async function download(path: string): Promise<string> {
  const url = new URL(LIBRARY_BASE + path.split("/").map(encodeURIComponent).join("/"), document.baseURI);
  if (url.protocol === "file:") throw new Error("library files are downloaded from the website, so open Workbench from its web address (not a saved copy) to use the Library.");
  let res: Response;
  try {
    res = await fetch(url, { cache: "no-cache" });
  } catch {
    throw new Error("the download failed. Check your internet connection and try again.");
  }
  if (!res.ok) throw new Error(`the server answered ${res.status} ${res.statusText}.`.replace(" .", "."));
  return res.text();
}

/** Every knowledge space in the Library, sorted by path. The content is fetched by read(). */
export const LIBRARY: LibraryEntry[] = libraryIndex
  .map((x) => {
    const parts = x.path.split("/");
    const fileName = parts.pop()!;
    return { ...x, folders: parts, fileName, read: () => download(x.path) };
  })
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
