import type { ScopedStorage } from "../../shell/types";

/**
 * A small in-browser file system, persisted through the app's ScopedStorage.
 * Paths are "/"-separated with no leading slash ("notes/todo.md"); the root is "".
 */
interface FsData {
  files: Record<string, string>;
  folders: string[];
}

export interface FsEntry {
  name: string;
  path: string;
  kind: "file" | "folder";
}

export const dirname = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
export const basename = (p: string) => p.slice(p.lastIndexOf("/") + 1);
export const joinPath = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

/** Returns an error message, or null if `name` is a valid single path segment. */
export function validateName(name: string): string | null {
  const n = name.trim();
  if (!n) return "A name is required.";
  if (n === "." || n === "..") return "That name is reserved.";
  if (/[\\:*?"<>|]/.test(n)) return 'Names can\'t contain \\ : * ? " < > |';
  if (n.length > 120) return "That name is too long.";
  return null;
}

const SEED: FsData = {
  folders: ["notes", "examples"],
  files: {
    "README.md": `# Welcome to the Text Editor

This is the first app inside **Workbench**. Files live in your browser, so they
stay put when you reload the page (but not across browsers or devices).

## Things to try

- Click a file in the Explorer to open it in a tab.
- Edit it; a dot on the tab means unsaved changes. Save with Ctrl+S (Cmd+S on a Mac).
- Alt+N makes a new file. Names with slashes, like \`drafts/idea.md\`, create folders too.
- F2 renames and Delete removes the selected item in the Explorer.
- Ctrl+P jumps to any file by name.
- Ctrl+Shift+P (or F1) lists every command.
- Ctrl+F searches inside a file.
- Drag files from your computer onto the Explorer to import them.
`,
    "notes/todo.md": `# To do

- [ ] Try the command palette
- [ ] Make a new folder
- [ ] Toggle the light theme
`,
    "examples/hello.js": `// Syntax highlighting is picked from the file extension.
function greet(name) {
  return \`Hello, \${name}!\`;
}

console.log(greet("Workbench"));
`,
    "examples/style.css": `.card {
  padding: 16px;
  border-radius: 8px;
  background: #1e1e1e;
}
`,
  },
};

export class VirtualFS {
  private data: FsData;
  private listeners: (() => void)[] = [];

  constructor(private storage: ScopedStorage) {
    const stored = storage.get<FsData | null>("fs", null);
    this.data = stored && stored.files && stored.folders ? stored : structuredClone(SEED);
    if (!stored) this.persist();
  }

  onChange(fn: () => void): void {
    this.listeners.push(fn);
  }

  private persist(): void {
    this.storage.set("fs", this.data);
  }

  private changed(): void {
    this.persist();
    for (const fn of this.listeners) fn();
  }

  isFile(path: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.data.files, path);
  }

  isFolder(path: string): boolean {
    return path === "" || this.data.folders.includes(path);
  }

  exists(path: string): boolean {
    return this.isFile(path) || this.isFolder(path);
  }

  read(path: string): string | undefined {
    return this.isFile(path) ? this.data.files[path] : undefined;
  }

  allFiles(): string[] {
    return Object.keys(this.data.files).sort((a, b) => a.localeCompare(b));
  }

  list(dir: string): FsEntry[] {
    const prefix = dir ? dir + "/" : "";
    const direct = (p: string) => p.startsWith(prefix) && !p.slice(prefix.length).includes("/");
    const folders = this.data.folders
      .filter(direct)
      .map((path) => ({ name: basename(path), path, kind: "folder" as const }));
    const files = Object.keys(this.data.files)
      .filter(direct)
      .map((path) => ({ name: basename(path), path, kind: "file" as const }));
    const byName = (a: FsEntry, b: FsEntry) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
    return [...folders.sort(byName), ...files.sort(byName)];
  }

  /** Creates any missing parent folders of `path`. */
  private ensureParents(path: string): void {
    let dir = dirname(path);
    const missing: string[] = [];
    while (dir && !this.data.folders.includes(dir)) {
      missing.push(dir);
      dir = dirname(dir);
    }
    this.data.folders.push(...missing);
  }

  write(path: string, content: string): void {
    if (this.isFolder(path)) throw new Error(`"${path}" is a folder`);
    this.ensureParents(path);
    this.data.files[path] = content;
    this.changed();
  }

  createFile(path: string, content = ""): void {
    if (this.exists(path)) throw new Error(`"${path}" already exists`);
    this.write(path, content);
  }

  createFolder(path: string): void {
    if (this.exists(path)) throw new Error(`"${path}" already exists`);
    this.ensureParents(path);
    this.data.folders.push(path);
    this.changed();
  }

  /** Renames or moves a file or folder. Returns old→new paths for every file affected. */
  rename(from: string, to: string): Map<string, string> {
    if (from === to) return new Map();
    if (this.exists(to)) throw new Error(`"${to}" already exists`);
    if (to.startsWith(from + "/")) throw new Error("Can't move a folder into itself");
    const moved = new Map<string, string>();
    this.ensureParents(to);
    if (this.isFile(from)) {
      this.data.files[to] = this.data.files[from];
      delete this.data.files[from];
      moved.set(from, to);
    } else if (this.isFolder(from)) {
      const prefix = from + "/";
      this.data.folders = this.data.folders.map((f) =>
        f === from ? to : f.startsWith(prefix) ? to + f.slice(from.length) : f,
      );
      for (const p of Object.keys(this.data.files)) {
        if (p.startsWith(prefix)) {
          const np = to + p.slice(from.length);
          this.data.files[np] = this.data.files[p];
          delete this.data.files[p];
          moved.set(p, np);
        }
      }
    } else {
      throw new Error(`"${from}" doesn't exist`);
    }
    this.changed();
    return moved;
  }

  /** Deletes a file or folder (recursively). Returns the file paths removed. */
  delete(path: string): string[] {
    const removed: string[] = [];
    if (this.isFile(path)) {
      delete this.data.files[path];
      removed.push(path);
    } else if (this.isFolder(path) && path !== "") {
      const prefix = path + "/";
      this.data.folders = this.data.folders.filter((f) => f !== path && !f.startsWith(prefix));
      for (const p of Object.keys(this.data.files)) {
        if (p.startsWith(prefix)) {
          delete this.data.files[p];
          removed.push(p);
        }
      }
    }
    this.changed();
    return removed;
  }

  /** A free name in `dir` based on `name` ("notes.md" → "notes 2.md"). */
  uniqueName(dir: string, name: string): string {
    if (!this.exists(joinPath(dir, name))) return name;
    const dot = name.lastIndexOf(".");
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : "";
    for (let i = 2; ; i++) {
      const candidate = `${stem} ${i}${ext}`;
      if (!this.exists(joinPath(dir, candidate))) return candidate;
    }
  }
}
