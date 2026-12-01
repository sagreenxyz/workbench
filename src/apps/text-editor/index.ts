import type { AppContext, StatusItem, SubApp, TabHandle } from "../../shell/types";
import { icons } from "../../shell/icons";
import { basename, dirname, joinPath, validateName, VirtualFS } from "./fs";
import { Explorer } from "./explorer";
import { createEditor, languageFor, type EditorHandles } from "./editor";
import "./text-editor.css";

const APP_ID = "text-editor";
const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

interface Session {
  path: string;
  tab: TabHandle;
  editor: EditorHandles;
  /** Content as last saved to the file system. */
  saved: string;
}

export const textEditorApp: SubApp = {
  id: APP_ID,
  title: "Text Editor",
  description: "Write notes, Markdown and code in tabs, with a file explorer.",
  icon: icons.files,
  activate(ctx) {
    new TextEditor(ctx);
  },
};

class TextEditor {
  private fs: VirtualFS;
  private explorer: Explorer;
  private sessions = new Map<string, Session>();
  private activePath: string | null = null;
  private wrap: boolean;
  private drafts: Record<string, string>;
  private draftTimer: number | undefined;
  private restoring = false;
  private status: { cursor: StatusItem; words: StatusItem; language: StatusItem; wrap: StatusItem };

  constructor(private ctx: AppContext) {
    const { shell, storage } = ctx;
    this.fs = new VirtualFS(storage);
    this.wrap = storage.get("wordWrap", true);
    this.drafts = storage.get<Record<string, string>>("drafts", {});

    this.explorer = new Explorer(this.fs, storage, {
      open: (p) => this.open(p),
      rename: (p) => void this.rename(p),
      delete: (p) => void this.remove(p),
      newFile: () => void this.newFile(),
      importFiles: (files, dir) => void this.importFiles(files, dir),
    });

    shell.setSidebarView({
      title: "Explorer",
      actions: [
        { icon: icons.newFile, title: "New File", commandId: "text-editor.newFile" },
        { icon: icons.newFolder, title: "New Folder", commandId: "text-editor.newFolder" },
        { icon: icons.upload, title: "Open File from Computer…", commandId: "text-editor.import" },
        { icon: icons.collapse, title: "Collapse All", commandId: "text-editor.collapseAll" },
      ],
      render: (el) => el.append(this.explorer.el),
    });

    this.status = {
      cursor: shell.createStatusItem({ align: "right", priority: 10, commandId: "text-editor.gotoLine", tooltip: "Go to Line" }),
      words: shell.createStatusItem({ align: "right", priority: 20 }),
      wrap: shell.createStatusItem({ align: "right", priority: 30, commandId: "text-editor.toggleWrap", tooltip: "Toggle Word Wrap" }),
      language: shell.createStatusItem({ align: "right", priority: 40 }),
    };

    this.registerCommands();
    shell.registerAIExport({ exportForAI: () => this.exportForAI() });
    shell.onThemeChange((t) => this.sessions.forEach((s) => s.editor.setTheme(t)));

    // Flush drafts when the page is hidden or closed so nothing typed is lost.
    const flush = () => this.saveDrafts();
    window.addEventListener("beforeunload", flush);
    document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && flush());

    this.restoreTabs();
  }

  // ------------------------------------------------------------ tabs

  private restoreTabs(): void {
    const open = this.ctx.storage.get<string[]>("openFiles", []).filter((p) => this.fs.isFile(p));
    const active = this.ctx.storage.get<string | null>("activeFile", null);
    if (open.length === 0) return;
    this.restoring = true;
    for (const p of open) this.open(p, { background: true });
    this.restoring = false;
    this.open(active && this.fs.isFile(active) ? active : open[open.length - 1]);
    this.persistOpenFiles();
  }

  private persistOpenFiles(): void {
    if (this.restoring) return;
    const paths = this.ctx.shell
      .listTabs()
      .map((t) => t.id.slice(APP_ID.length + 1))
      .filter((p) => this.sessions.has(p));
    this.ctx.storage.set("openFiles", paths);
  }

  open(path: string, opts: { background?: boolean } = {}): void {
    if (!this.fs.isFile(path)) return;
    const existing = this.sessions.get(path);
    if (existing) {
      if (!opts.background) existing.tab.focus();
      return;
    }
    const saved = this.fs.read(path) ?? "";
    const doc = this.drafts[path] ?? saved;
    this.ctx.shell.openTab({
      id: `${APP_ID}:${path}`,
      title: basename(path),
      description: path,
      background: opts.background,
      render: (el, tab) => {
        el.classList.add("te-editor-host");
        const editor = createEditor({
          parent: el,
          doc,
          path,
          theme: this.ctx.shell.theme,
          wrap: this.wrap,
          onChange: () => this.onDocChange(session),
          onCursor: () => this.activePath === path && this.updateStatus(),
        });
        const session: Session = { path, tab, editor, saved };
        this.sessions.set(path, session);
        tab.dirty = doc !== saved;
        return {
          onShow: () => {
            this.activePath = path;
            this.ctx.storage.set("activeFile", path);
            this.explorer.setActiveFile(path);
            editor.view.requestMeasure();
            this.updateStatus();
            requestAnimationFrame(() => editor.view.focus());
          },
          onHide: () => {
            if (this.activePath === path) this.activePath = null;
            this.explorer.setActiveFile(null);
          },
          canClose: () => this.confirmClose(session),
          dispose: () => {
            editor.view.destroy();
            this.sessions.delete(path);
            delete this.drafts[path];
            this.saveDrafts();
            this.persistOpenFiles();
          },
        };
      },
    });
    this.persistOpenFiles();
  }

  private async confirmClose(s: Session): Promise<boolean> {
    if (!s.tab.dirty) return true;
    const choice = await this.ctx.shell.dialog({
      title: `Save changes to ${basename(s.path)}?`,
      message: "Your changes will be lost if you don't save them.",
      buttons: [
        { id: "save", label: "Save", primary: true },
        { id: "discard", label: "Don't Save" },
        { id: "cancel", label: "Cancel" },
      ],
    });
    if (choice === "save") {
      this.save(s);
      return true;
    }
    return choice === "discard";
  }

  private onDocChange(s: Session): void {
    const text = s.editor.view.state.doc.toString();
    s.tab.dirty = text !== s.saved;
    if (s.tab.dirty) this.drafts[s.path] = text;
    else delete this.drafts[s.path];
    clearTimeout(this.draftTimer);
    this.draftTimer = window.setTimeout(() => this.saveDrafts(), 400);
  }

  private saveDrafts(): void {
    clearTimeout(this.draftTimer);
    this.ctx.storage.set("drafts", this.drafts);
  }

  private get active(): Session | undefined {
    return this.activePath ? this.sessions.get(this.activePath) : undefined;
  }

  private save(s: Session): void {
    const text = s.editor.view.state.doc.toString();
    this.fs.write(s.path, text);
    s.saved = text;
    s.tab.dirty = false;
    delete this.drafts[s.path];
    this.saveDrafts();
    this.ctx.shell.log(`Saved ${s.path}`);
  }

  private updateStatus(): void {
    const s = this.active;
    if (!s) return;
    const state = s.editor.view.state;
    const pos = state.selection.main.head;
    const line = state.doc.lineAt(pos);
    const selLen = state.selection.ranges.reduce((n, r) => n + (r.to - r.from), 0);
    this.status.cursor.text = `Ln ${line.number}, Col ${pos - line.from + 1}${selLen ? ` (${selLen} selected)` : ""}`;
    const lang = languageFor(s.path);
    this.status.language.text = lang.name;
    this.status.wrap.text = this.wrap ? "Wrap: On" : "Wrap: Off";
    if (lang.name === "Markdown" || lang.name === "Plain Text") {
      const words = state.doc.toString().match(/\S+/g)?.length ?? 0;
      this.status.words.text = `${words} ${words === 1 ? "word" : "words"}`;
      this.status.words.visible = true;
    } else {
      this.status.words.visible = false;
    }
  }

  // ------------------------------------------------------------ file operations

  /** Validates a relative path typed by the user; slashes create subfolders. */
  private validatePath(dir: string, input: string, except?: string): string | null {
    const segments = input.trim().split("/");
    for (const seg of segments) {
      const err = validateName(seg);
      if (err) return err;
    }
    const full = joinPath(dir, segments.map((s) => s.trim()).join("/"));
    if (full !== except && this.fs.exists(full)) return `"${full}" already exists.`;
    if (this.fs.isFile(dirname(full))) return `"${dirname(full)}" is a file.`;
    return null;
  }

  private cleanPath(dir: string, input: string): string {
    return joinPath(dir, input.trim().split("/").map((s) => s.trim()).join("/"));
  }

  private async newFile(): Promise<void> {
    const dir = this.explorer.targetFolder;
    const name = await this.ctx.shell.prompt({
      title: dir ? `New file in ${dir}/` : "New file",
      value: this.fs.uniqueName(dir, "untitled.md"),
      validate: (v) => this.validatePath(dir, v),
    });
    if (name == null) return;
    const path = this.cleanPath(dir, name);
    this.fs.createFile(path);
    if (dir) this.explorer.expand(dir);
    this.ctx.shell.revealApp();
    this.open(path);
  }

  private async newFolder(): Promise<void> {
    const dir = this.explorer.targetFolder;
    const name = await this.ctx.shell.prompt({
      title: dir ? `New folder in ${dir}/` : "New folder",
      value: this.fs.uniqueName(dir, "New Folder"),
      validate: (v) => this.validatePath(dir, v),
    });
    if (name == null) return;
    const path = this.cleanPath(dir, name);
    this.fs.createFolder(path);
    if (dir) this.explorer.expand(dir);
    this.explorer.select(path);
    this.ctx.shell.revealApp();
  }

  private async rename(path: string): Promise<void> {
    if (!this.fs.exists(path) || path === "") return;
    const dir = dirname(path);
    const name = await this.ctx.shell.prompt({
      title: `Rename ${basename(path)}`,
      value: basename(path),
      validate: (v) => this.validatePath(dir, v, path),
    });
    if (name == null) return;
    const to = this.cleanPath(dir, name);
    if (to === path) return;
    let moved: Map<string, string>;
    try {
      moved = this.fs.rename(path, to);
    } catch (err) {
      this.ctx.shell.notify(String((err as Error).message ?? err), "error");
      return;
    }
    // Re-open affected tabs under their new paths, keeping unsaved edits.
    for (const [from, dest] of moved) {
      const s = this.sessions.get(from);
      if (!s) continue;
      const text = s.editor.view.state.doc.toString();
      const wasDirty = s.tab.dirty;
      const wasActive = this.activePath === from;
      await s.tab.close(true);
      if (wasDirty) {
        this.drafts[dest] = text;
        this.saveDrafts();
      }
      this.open(dest, { background: !wasActive });
    }
    this.explorer.select(to);
  }

  private async remove(path: string): Promise<void> {
    if (!this.fs.exists(path) || path === "") return;
    const isFolder = this.fs.isFolder(path);
    const choice = await this.ctx.shell.dialog({
      title: `Delete ${isFolder ? "folder" : "file"} "${basename(path)}"?`,
      message: isFolder
        ? "The folder and everything in it will be deleted. This can't be undone."
        : "This can't be undone.",
      buttons: [
        { id: "delete", label: "Delete", primary: true },
        { id: "cancel", label: "Cancel" },
      ],
    });
    if (choice !== "delete") return;
    const removed = this.fs.delete(path);
    for (const p of removed) await this.sessions.get(p)?.tab.close(true);
    this.ctx.shell.log(`Deleted ${path}`);
  }

  private async importFiles(files: FileList | File[], dir: string): Promise<void> {
    let last: string | null = null;
    let count = 0;
    for (const file of Array.from(files)) {
      if (file.size > MAX_IMPORT_BYTES) {
        this.ctx.shell.notify(`${file.name} is larger than 2 MB and was skipped.`, "error");
        continue;
      }
      const text = await file.text();
      if (text.slice(0, 8000).includes("\u0000")) {
        this.ctx.shell.notify(`${file.name} doesn't look like a text file and was skipped.`, "error");
        continue;
      }
      const name = this.fs.uniqueName(dir, file.name);
      const path = joinPath(dir, name);
      this.fs.write(path, text);
      last = path;
      count++;
    }
    if (dir) this.explorer.expand(dir);
    if (last) this.open(last);
    if (count) this.ctx.shell.notify(`Imported ${count} file${count === 1 ? "" : "s"}.`);
  }

  private pickFilesFromComputer(): void {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.addEventListener("change", () => {
      if (input.files?.length) void this.importFiles(input.files, this.explorer.targetFolder);
    });
    input.click();
  }

  private download(s: Session): void {
    const blob = new Blob([s.editor.view.state.doc.toString()], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = basename(s.path);
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /** All files as Markdown for an AI session. Unsaved edits are included as the current content. */
  private exportForAI(): string {
    const files = this.fs.allFiles();
    if (!files.length) return "";
    const fenceLang: Record<string, string> = { md: "markdown", js: "javascript", ts: "typescript", jsx: "jsx", tsx: "tsx", html: "html", css: "css", json: "json" };
    const out = [
      "These are the text files in my Workbench Text Editor. When you change or create a file, give me its complete new content in one code block, with the file path on the line just before it, so I can paste it in.",
      "",
      "Files: " + files.map((f) => `\`${f}\``).join(", "),
      "",
    ];
    for (const path of files) {
      const s = this.sessions.get(path);
      const text = s ? s.editor.view.state.doc.toString() : this.drafts[path] ?? this.fs.read(path) ?? "";
      const unsaved = s ? s.tab.dirty : path in this.drafts;
      out.push(`## ${path}${unsaved ? " (unsaved changes included)" : ""}`, "");
      if (text.length > 100_000) {
        out.push(`_Skipped: ${Math.round(text.length / 1024)} KB is too large to include._`, "");
        continue;
      }
      const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
      const fence = text.includes("```") ? "````" : "```";
      out.push(fence + (fenceLang[ext] ?? ""), text.replace(/\n$/, ""), fence, "");
    }
    return out.join("\n");
  }

  /** The item a rename/delete command should act on. */
  private get commandTarget(): string | null {
    if (this.explorer.hasFocus) return this.explorer.selectedPath;
    return this.activePath ?? this.explorer.selectedPath;
  }

  // ------------------------------------------------------------ commands

  private registerCommands(): void {
    const { shell } = this.ctx;
    const cat = "File";
    shell.registerCommand({ id: "text-editor.newFile", title: "New File…", category: cat, keybinding: "Alt+N", run: () => this.newFile() });
    shell.registerCommand({ id: "text-editor.newFolder", title: "New Folder…", category: cat, keybinding: "Alt+Shift+N", run: () => this.newFolder() });
    shell.registerCommand({
      id: "text-editor.save", title: "Save", category: cat, keybinding: "Mod+S", whenAppActive: true,
      run: () => { const s = this.active; if (s) this.save(s); },
    });
    shell.registerCommand({
      id: "text-editor.saveAll", title: "Save All", category: cat, keybinding: "Mod+Alt+S",
      run: () => this.sessions.forEach((s) => s.tab.dirty && this.save(s)),
    });
    shell.registerCommand({
      id: "text-editor.quickOpen", title: "Go to File…", category: "Go", keybinding: "Mod+P",
      run: async () => {
        const path = await shell.quickPick({
          placeholder: "Search files by name",
          items: this.fs.allFiles().map((p) => ({ label: basename(p), description: dirname(p), value: p })),
        });
        if (path) this.open(path);
      },
    });
    shell.registerCommand({
      id: "text-editor.gotoLine", title: "Go to Line…", category: "Go", keybinding: "Mod+G", whenAppActive: true,
      run: async () => {
        const s = this.active;
        if (!s) return;
        const total = s.editor.view.state.doc.lines;
        const v = await shell.prompt({
          title: `Go to line (1–${total})`,
          validate: (x) => (/^\d+$/.test(x.trim()) && +x >= 1 && +x <= total ? null : `Enter a number from 1 to ${total}.`),
        });
        if (v == null) return;
        const line = s.editor.view.state.doc.line(+v);
        s.editor.view.dispatch({ selection: { anchor: line.from }, scrollIntoView: true });
        s.editor.view.focus();
      },
    });
    shell.registerCommand({
      id: "text-editor.rename", title: "Rename…", category: cat, keybinding: "F2",
      when: () => this.explorer.hasFocus,
      run: () => { const t = this.commandTarget; if (t) return this.rename(t); },
    });
    shell.registerCommand({
      id: "text-editor.delete", title: "Delete", category: cat, keybinding: "Delete",
      when: () => this.explorer.hasFocus,
      run: () => { const t = this.commandTarget; if (t) return this.remove(t); },
    });
    shell.registerCommand({ id: "text-editor.import", title: "Open File from Computer…", category: cat, keybinding: "Mod+O", run: () => this.pickFilesFromComputer() });
    shell.registerCommand({
      id: "text-editor.download", title: "Download Current File", category: cat,
      run: () => { const s = this.active; if (s) this.download(s); else shell.notify("Open a file first."); },
    });
    shell.registerCommand({
      id: "text-editor.toggleWrap", title: "Toggle Word Wrap", category: "View", keybinding: "Alt+Z",
      run: () => {
        this.wrap = !this.wrap;
        this.ctx.storage.set("wordWrap", this.wrap);
        this.sessions.forEach((s) => s.editor.setWrap(this.wrap));
        this.updateStatus();
      },
    });
    shell.registerCommand({ id: "text-editor.collapseAll", title: "Collapse Folders in Explorer", category: "View", run: () => this.explorer.collapseAll() });
    shell.registerCommand({
      id: "text-editor.focusExplorer", title: "Focus on Explorer", category: "View", keybinding: "Mod+Shift+E",
      run: () => { shell.revealApp(); this.explorer.focus(); },
    });
  }
}
