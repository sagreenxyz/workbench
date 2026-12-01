import type { ScopedStorage } from "../../shell/types";
import { icons, iconEl } from "../../shell/icons";
import { dirname, type FsEntry, type VirtualFS } from "./fs";

export interface ExplorerCallbacks {
  open(path: string): void;
  rename(path: string): void;
  delete(path: string): void;
  newFile(): void;
  importFiles(files: FileList, dir: string): void;
}

/** The file tree shown in the sidebar. */
export class Explorer {
  readonly el: HTMLElement;
  private tree: HTMLElement;
  private expanded: Set<string>;
  private selected: string | null = null;
  private activeFile: string | null = null;
  private rows: { entry: FsEntry; el: HTMLElement; depth: number }[] = [];

  constructor(
    private fs: VirtualFS,
    private storage: ScopedStorage,
    private cb: ExplorerCallbacks,
  ) {
    this.expanded = new Set(storage.get<string[]>("expanded", ["notes", "examples"]));
    this.el = document.createElement("div");
    this.el.className = "te-explorer";
    this.tree = document.createElement("div");
    this.tree.className = "te-tree";
    this.tree.tabIndex = 0;
    this.tree.setAttribute("role", "tree");
    this.tree.setAttribute("aria-label", "Files");
    this.el.append(this.tree);

    this.tree.addEventListener("keydown", (e) => this.onKey(e));
    this.setupDrop();
    fs.onChange(() => this.render());
    this.render();
  }

  /** True when keyboard focus is inside the tree (used for F2/Delete bindings). */
  get hasFocus(): boolean {
    return this.el.contains(document.activeElement);
  }

  get selectedPath(): string | null {
    return this.selected;
  }

  /** The folder new items should go into, based on the selection. */
  get targetFolder(): string {
    const s = this.selected;
    if (s == null) return "";
    return this.fs.isFolder(s) ? s : dirname(s);
  }

  focus(): void {
    this.tree.focus();
  }

  select(path: string | null): void {
    this.selected = path;
    this.updateSelection();
  }

  /** Highlight the file shown in the active tab, expanding its parents. */
  setActiveFile(path: string | null): void {
    this.activeFile = path;
    if (path) {
      let dir = dirname(path);
      let changed = false;
      while (dir) {
        if (!this.expanded.has(dir)) {
          this.expanded.add(dir);
          changed = true;
        }
        dir = dirname(dir);
      }
      this.selected = path;
      if (changed) {
        this.saveExpanded();
        this.render();
        return;
      }
    }
    this.updateSelection();
    this.rows.find((r) => r.entry.path === path)?.el.scrollIntoView({ block: "nearest" });
  }

  collapseAll(): void {
    this.expanded.clear();
    this.saveExpanded();
    this.render();
  }

  expand(path: string): void {
    if (!this.expanded.has(path)) {
      this.expanded.add(path);
      this.saveExpanded();
      this.render();
    }
  }

  private saveExpanded(): void {
    this.storage.set("expanded", [...this.expanded]);
  }

  private toggle(path: string): void {
    if (this.expanded.has(path)) this.expanded.delete(path);
    else this.expanded.add(path);
    this.saveExpanded();
    this.render();
  }

  render(): void {
    this.rows = [];
    this.tree.replaceChildren();
    // Forget expanded/selected paths that no longer exist.
    for (const p of this.expanded) if (!this.fs.isFolder(p)) this.expanded.delete(p);
    if (this.selected && !this.fs.exists(this.selected)) this.selected = null;

    const walk = (dir: string, depth: number) => {
      for (const entry of this.fs.list(dir)) {
        const row = this.renderRow(entry, depth);
        this.rows.push({ entry, el: row, depth });
        this.tree.append(row);
        if (entry.kind === "folder" && this.expanded.has(entry.path)) walk(entry.path, depth + 1);
      }
    };
    walk("", 0);

    if (this.rows.length === 0) {
      const empty = document.createElement("div");
      empty.className = "te-empty";
      const p = document.createElement("p");
      p.textContent = "No files yet.";
      const btn = document.createElement("button");
      btn.className = "wb-button primary";
      btn.textContent = "New File";
      btn.addEventListener("click", () => this.cb.newFile());
      empty.append(p, btn);
      this.tree.append(empty);
    }
    this.updateSelection();
  }

  private renderRow(entry: FsEntry, depth: number): HTMLElement {
    const row = document.createElement("div");
    row.className = `te-row ${entry.kind}`;
    row.setAttribute("role", "treeitem");
    row.dataset.path = entry.path;
    row.style.setProperty("--depth", String(depth));
    row.title = entry.path;
    if (entry.kind === "folder") row.setAttribute("aria-expanded", String(this.expanded.has(entry.path)));

    const twisty = iconEl(
      entry.kind === "folder" ? (this.expanded.has(entry.path) ? icons.chevronDown : icons.chevronRight) : "",
      "icon te-twisty",
    );
    const icon = iconEl(
      entry.kind === "folder" ? (this.expanded.has(entry.path) ? icons.folderOpen : icons.folder) : icons.file,
      "icon te-kind",
    );
    const label = document.createElement("span");
    label.className = "te-label";
    label.textContent = entry.name;

    const actions = document.createElement("span");
    actions.className = "te-row-actions";
    const action = (icon: string, title: string, fn: () => void) => {
      const b = document.createElement("button");
      b.className = "wb-icon-btn";
      b.title = title;
      b.setAttribute("aria-label", `${title} ${entry.name}`);
      b.tabIndex = -1;
      b.append(iconEl(icon));
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        fn();
      });
      return b;
    };
    actions.append(
      action(icons.edit, "Rename", () => this.cb.rename(entry.path)),
      action(icons.trash, "Delete", () => this.cb.delete(entry.path)),
    );

    row.append(twisty, icon, label, actions);
    row.addEventListener("click", () => {
      this.selected = entry.path;
      this.tree.focus();
      if (entry.kind === "folder") this.toggle(entry.path);
      else {
        this.updateSelection();
        this.cb.open(entry.path);
      }
    });
    return row;
  }

  private updateSelection(): void {
    for (const { entry, el } of this.rows) {
      el.classList.toggle("selected", entry.path === this.selected);
      el.classList.toggle("active-file", entry.path === this.activeFile);
      el.setAttribute("aria-selected", String(entry.path === this.selected));
    }
  }

  private onKey(e: KeyboardEvent): void {
    if (e.target !== this.tree) return;
    const idx = this.rows.findIndex((r) => r.entry.path === this.selected);
    const current = this.rows[idx];
    const move = (to: number) => {
      const row = this.rows[Math.max(0, Math.min(this.rows.length - 1, to))];
      if (!row) return;
      this.selected = row.entry.path;
      this.updateSelection();
      row.el.scrollIntoView({ block: "nearest" });
    };
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        move(idx + 1);
        break;
      case "ArrowUp":
        e.preventDefault();
        move(idx < 0 ? 0 : idx - 1);
        break;
      case "Home":
        e.preventDefault();
        move(0);
        break;
      case "End":
        e.preventDefault();
        move(this.rows.length - 1);
        break;
      case "ArrowRight":
        if (current?.entry.kind === "folder") {
          e.preventDefault();
          if (!this.expanded.has(current.entry.path)) this.toggle(current.entry.path);
          else move(idx + 1);
        }
        break;
      case "ArrowLeft":
        if (!current) break;
        e.preventDefault();
        if (current.entry.kind === "folder" && this.expanded.has(current.entry.path)) this.toggle(current.entry.path);
        else {
          const parent = dirname(current.entry.path);
          if (parent) {
            this.selected = parent;
            this.updateSelection();
          }
        }
        break;
      case "Enter":
      case " ":
        if (!current) break;
        e.preventDefault();
        if (current.entry.kind === "folder") this.toggle(current.entry.path);
        else this.cb.open(current.entry.path);
        break;
    }
  }

  /** Drop files from the computer onto the tree to import them. */
  private setupDrop(): void {
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files") ?? false;
    let depth = 0;
    this.el.addEventListener("dragenter", (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      this.el.classList.add("drop-target");
    });
    this.el.addEventListener("dragover", (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = "copy";
    });
    this.el.addEventListener("dragleave", () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) this.el.classList.remove("drop-target");
    });
    this.el.addEventListener("drop", (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      this.el.classList.remove("drop-target");
      const rowEl = (e.target as HTMLElement).closest<HTMLElement>(".te-row");
      const path = rowEl?.dataset.path ?? "";
      const dir = path && this.fs.isFolder(path) ? path : path ? dirname(path) : "";
      if (e.dataTransfer?.files.length) this.cb.importFiles(e.dataTransfer.files, dir);
    });
  }
}
