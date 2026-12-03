import type { AppContext, StatusItem, SubApp } from "../../shell/types";
import { icons, iconEl } from "../../shell/icons";
import { isDigression, uid, type KsSpace } from "./model";
import { SpaceStore, parseSpace } from "./store";
import { Designer } from "./designer";
import "./knowledge-space.css";
import { GENERATE_PROMPT, spaceJson, spacePackage, workspaceSection } from "./ai-export";
import { LIBRARY, LocalFolder, canPickDirectory, contentKey, type LibraryEntry } from "./library";

const APP_ID = "knowledge-space";

export const knowledgeSpaceApp: SubApp = {
  id: APP_ID,
  title: "Knowledge Spaces",
  description: "Map concepts and prerequisites, explore knowledge states, and present a learning sequence.",
  icon: icons.graph,
  activate(ctx) {
    new KnowledgeSpaceApp(ctx);
  },
};

function sizeText(s: KsSpace): string {
  const dig = s.items.filter(isDigression).length;
  return `${s.items.length - dig} concepts${dig ? ` + ${dig} digression${dig === 1 ? "" : "s"}` : ""} · ${s.edges.length} links`;
}

const isTextInput = (el: Element | null) =>
  !!el && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el as HTMLElement).isContentEditable);

class KnowledgeSpaceApp {
  private store: SpaceStore;
  private designers = new Map<string, Designer>();
  private activeId: string | null = null;
  private listEl!: HTMLElement;
  private libraryEl!: HTMLElement;
  private folderEl!: HTMLElement;
  private localFolder: LocalFolder | null = null;
  /** Folded sidebar sections and folders ("section:library", "lib:nursing/endocrine"…). */
  private collapsed = new Set<string>();
  /** Big folders the user has opened (they start collapsed). */
  private opened = new Set<string>();
  private restoring = false;
  private status: { size: StatusItem; states: StatusItem; mode: StatusItem };

  constructor(private ctx: AppContext) {
    const { shell } = ctx;
    this.store = new SpaceStore(ctx.storage);

    shell.setSidebarView({
      title: "Knowledge Spaces",
      actions: [
        { icon: icons.newFile, title: "New Knowledge Space", commandId: `${APP_ID}.newSpace` },
        { icon: icons.upload, title: "Import from JSON…", commandId: `${APP_ID}.import` },
        { icon: icons.sparkle, title: "Copy AI Prompt for Generating a Space", commandId: `${APP_ID}.copyPrompt` },
      ],
      render: (el) => {
        this.listEl = document.createElement("div");
        this.listEl.className = "ks-space-list";
        this.listEl.setAttribute("role", "list");
        this.libraryEl = document.createElement("div");
        this.folderEl = document.createElement("div");
        el.append(
          this.sectionHeader("spaces", "My spaces"),
          this.listEl,
          this.sectionHeader("library", "Library", "Maps kept in the Workbench library (a copy of the Project's knowledge-spaces folder)"),
          this.libraryEl,
          this.sectionHeader("folder", "Local folder", "Knowledge-space files in a folder on this computer"),
          this.folderEl,
        );
        this.renderList();
        this.renderLibrary();
        this.renderFolder();
      },
    });
    this.collapsed = new Set(ctx.storage.get<string[]>("sidebarCollapsed", []));
    this.opened = new Set(ctx.storage.get<string[]>("sidebarOpened", []));
    this.store.onChange(() => {
      this.renderList();
      this.renderLibrary();
      this.renderFolder();
    });
    void LocalFolder.remembered().then(async (f) => {
      if (!f) return;
      this.localFolder = f;
      if (await f.hasPermission()) await f.scan().catch(() => {});
      this.renderFolder();
    });

    this.status = {
      size: shell.createStatusItem({ align: "right", priority: 30 }),
      states: shell.createStatusItem({ align: "right", priority: 20, tooltip: "Knowledge states: combinations of mastered concepts that respect every prerequisite" }),
      mode: shell.createStatusItem({ align: "right", priority: 40, commandId: `${APP_ID}.toggleMode`, tooltip: "Toggle Design / Explore" }),
    };

    this.registerCommands();
    shell.registerAIExport({ exportForAI: () => workspaceSection(this.store.list()) });
    this.restoreTabs();
  }

  private get active(): Designer | undefined {
    return this.activeId ? this.designers.get(this.activeId) : undefined;
  }

  // ------------------------------------------------------------ sidebar

  private renderList(): void {
    if (!this.listEl) return;
    this.listEl.replaceChildren();
    const spaces = this.store.list();
    if (spaces.length === 0) {
      const empty = document.createElement("div");
      empty.className = "ks-list-empty";
      empty.innerHTML = "<p>No knowledge spaces yet.</p>";
      const btn = document.createElement("button");
      btn.className = "wb-button primary";
      btn.textContent = "New Knowledge Space";
      btn.addEventListener("click", () => void this.newSpace());
      empty.append(btn);
      this.listEl.append(empty);
      return;
    }
    for (const s of spaces) {
      const row = document.createElement("div");
      row.className = "ks-space-row" + (s.id === this.activeId ? " active" : "");
      row.setAttribute("role", "listitem");
      row.tabIndex = 0;
      row.title = s.description || s.title;
      row.append(iconEl(icons.graph, "icon ks-space-icon"));
      const text = document.createElement("span");
      text.className = "ks-space-text";
      const name = document.createElement("span");
      name.className = "ks-space-name";
      name.textContent = s.title || "Untitled";
      const meta = document.createElement("span");
      meta.className = "ks-space-meta";
      meta.textContent = sizeText(s);
      text.append(name, meta);
      const actions = document.createElement("span");
      actions.className = "ks-space-actions";
      const act = (icon: string, title: string, fn: () => void) => {
        const b = document.createElement("button");
        b.className = "wb-icon-btn";
        b.title = title;
        b.setAttribute("aria-label", `${title} ${s.title}`);
        b.append(iconEl(icon));
        b.addEventListener("click", (e) => {
          e.stopPropagation();
          fn();
        });
        return b;
      };
      actions.append(
        act(icons.edit, "Rename", () => void this.renameSpace(s.id)),
        act(icons.sparkle, "Export for AI", () => void this.exportForAI(s)),
        act(icons.download, "Export to JSON", () => this.exportSpace(s)),
        act(icons.trash, "Delete", () => void this.deleteSpace(s.id)),
      );
      row.append(text, actions);
      row.addEventListener("click", () => this.open(s.id));
      row.addEventListener("keydown", (e) => {
        if (e.key === "Enter") this.open(s.id);
      });
      this.listEl.append(row);
    }
  }

  // ------------------------------------------------------------ library and local folder

  private toggleCollapsed(key: string): void {
    if (this.collapsed.has(key)) this.collapsed.delete(key);
    else this.collapsed.add(key);
    this.ctx.storage.set("sidebarCollapsed", [...this.collapsed]);
  }

  /** Big folders start collapsed until opened; after that the user's choice is remembered. */
  private static readonly AUTO_COLLAPSE = 8;
  private folderCollapsed(key: string, count: number): boolean {
    if (this.collapsed.has(key)) return true;
    return count > KnowledgeSpaceApp.AUTO_COLLAPSE && !this.opened.has(key);
  }

  private toggleFolder(key: string, count: number): void {
    if (this.folderCollapsed(key, count)) {
      this.collapsed.delete(key);
      if (count > KnowledgeSpaceApp.AUTO_COLLAPSE) this.opened.add(key);
    } else {
      this.collapsed.add(key);
      this.opened.delete(key);
    }
    this.ctx.storage.set("sidebarCollapsed", [...this.collapsed]);
    this.ctx.storage.set("sidebarOpened", [...this.opened]);
  }

  /** A foldable sidebar section heading. */
  private sectionHeader(key: string, label: string, tooltip?: string): HTMLElement {
    const head = document.createElement("button");
    head.className = "ks-side-section";
    if (tooltip) head.title = tooltip;
    const paint = () => {
      const open = !this.collapsed.has(`section:${key}`);
      head.replaceChildren(iconEl(open ? icons.chevronDown : icons.chevronRight, "icon"), document.createTextNode(label));
      head.setAttribute("aria-expanded", String(open));
      head.nextElementSibling?.toggleAttribute("hidden", !open);
    };
    head.addEventListener("click", () => {
      this.toggleCollapsed(`section:${key}`);
      paint();
    });
    queueMicrotask(paint);
    return head;
  }

  /** How a file relates to the user's spaces: not added, already added, or a different version. */
  private entryState(e: LibraryEntry): "new" | "same" | "different" {
    const mine = e.id ? this.store.get(e.id) : undefined;
    if (!mine) return "new";
    return e.contentKey === contentKey(mine) ? "same" : "different";
  }

  /** A folder tree of knowledge-space files. */
  private renderTree(host: HTMLElement, entries: LibraryEntry[], prefix: string, from: string): void {
    const tree = document.createElement("div");
    tree.className = "ks-tree";
    tree.setAttribute("role", "tree");
    const shown = new Set<string>();
    const counts = new Map<string, number>();
    for (const e of entries) e.folders.forEach((_, d) => {
      const path = e.folders.slice(0, d + 1).join("/");
      counts.set(path, (counts.get(path) ?? 0) + 1);
    });
    for (const e of entries) {
      // Folder rows for any folders not shown yet.
      let hidden = false;
      e.folders.forEach((name, depth) => {
        const path = e.folders.slice(0, depth + 1).join("/");
        const key = `${prefix}:${path}`;
        if (!shown.has(path) && !hidden) {
          shown.add(path);
          const row = document.createElement("button");
          row.className = "ks-tree-folder";
          row.style.paddingLeft = `${14 + depth * 14}px`;
          const count = counts.get(path) ?? 0;
          const open = !this.folderCollapsed(key, count);
          row.setAttribute("aria-expanded", String(open));
          row.append(iconEl(open ? icons.chevronDown : icons.chevronRight, "icon"), iconEl(open ? icons.folderOpen : icons.folder, "icon"), document.createTextNode(name));
          if (!open) {
            const n = document.createElement("span");
            n.className = "ks-tree-count";
            n.textContent = String(count);
            row.append(n);
          }
          row.title = `${count} map${count === 1 ? "" : "s"}`;
          row.addEventListener("click", () => {
            this.toggleFolder(key, count);
            if (prefix === "lib") this.renderLibrary();
            else this.renderFolder();
          });
          tree.append(row);
        }
        if (this.folderCollapsed(key, counts.get(path) ?? 0)) hidden = true;
      });
      if (hidden) continue;
      const state = this.entryState(e);
      const row = document.createElement("button");
      row.className = "ks-tree-file";
      row.setAttribute("role", "treeitem");
      row.style.paddingLeft = `${14 + e.folders.length * 14}px`;
      row.title = `${e.description || e.title}\n${e.path}`;
      const text = document.createElement("span");
      text.className = "ks-space-text";
      const name = document.createElement("span");
      name.className = "ks-space-name";
      name.textContent = e.title;
      const meta = document.createElement("span");
      meta.className = "ks-space-meta";
      meta.textContent = `${e.fileName} · ${e.concepts} items`;
      text.append(name, meta);
      row.append(iconEl(icons.graph, "icon ks-space-icon"), text);
      if (state !== "new") {
        const badge = document.createElement("span");
        badge.className = "ks-tree-badge" + (state === "different" ? " differs" : "");
        badge.textContent = state === "same" ? "Added" : "Differs";
        badge.title = state === "same" ? "Already in your spaces" : "Your copy differs from this file";
        row.append(badge);
      }
      row.addEventListener("click", () => void this.openEntry(e, from));
      tree.append(row);
    }
    host.append(tree);
  }

  private renderLibrary(): void {
    if (!this.libraryEl) return;
    this.libraryEl.replaceChildren();
    if (!LIBRARY.length) {
      this.libraryEl.append(this.sideNote("The library is empty."));
      return;
    }
    this.renderTree(this.libraryEl, LIBRARY, "lib", "the library");
  }

  private renderFolder(): void {
    if (!this.folderEl) return;
    this.folderEl.replaceChildren();
    const f = this.localFolder;
    if (!f) {
      this.folderEl.append(this.sideNote("Open a folder on this computer to browse its knowledge-space files."));
      const btn = document.createElement("button");
      btn.className = "wb-button ks-side-btn";
      btn.textContent = "Open Folder…";
      btn.addEventListener("click", () => void this.openFolder());
      this.folderEl.append(btn);
      return;
    }
    const bar = document.createElement("div");
    bar.className = "ks-folder-bar";
    const name = document.createElement("span");
    name.className = "ks-folder-name";
    name.append(iconEl(icons.folderOpen, "icon"), document.createTextNode(f.name));
    const tool = (icon: string, title: string, fn: () => void) => {
      const b = document.createElement("button");
      b.className = "wb-icon-btn";
      b.title = title;
      b.setAttribute("aria-label", title);
      b.append(iconEl(icon));
      b.addEventListener("click", fn);
      return b;
    };
    bar.append(
      name,
      tool(icons.refresh, "Refresh", () => void this.refreshFolder()),
      tool(icons.folder, "Open a Different Folder…", () => void this.openFolder()),
      tool(icons.close, "Close Folder", () => void this.closeFolder()),
    );
    this.folderEl.append(bar);
    void f.hasPermission().then((ok) => {
      if (ok) {
        if (!f.entries.length) this.folderEl.append(this.sideNote(f.skipped ? `No knowledge-space files found (${f.skipped} other JSON file${f.skipped === 1 ? "" : "s"} skipped).` : "No knowledge-space files found."));
        else this.renderTree(this.folderEl, f.entries, "dir", `"${f.name}"`);
      } else {
        const btn = document.createElement("button");
        btn.className = "wb-button ks-side-btn";
        btn.textContent = "Reconnect Folder";
        btn.title = "The browser needs your permission again to read this folder";
        btn.addEventListener("click", async () => {
          if (await f.requestPermission()) await this.refreshFolder();
        });
        this.folderEl.append(btn);
      }
    });
  }

  private sideNote(text: string): HTMLElement {
    const p = document.createElement("p");
    p.className = "ks-side-note";
    p.textContent = text;
    return p;
  }

  private async openFolder(): Promise<void> {
    try {
      const f = await LocalFolder.pick();
      if (!f) return;
      this.localFolder = f;
      this.collapsed.delete("section:folder");
      this.renderFolder();
      this.ctx.shell.revealApp();
      this.ctx.shell.notify(`Opened "${f.name}": ${f.entries.length} knowledge space${f.entries.length === 1 ? "" : "s"} found.${canPickDirectory ? "" : " This browser can't remember folders, so open it again after reloading."}`);
    } catch (err) {
      this.ctx.shell.notify(`Couldn't open the folder: ${(err as Error).message}`, "error");
    }
  }

  private async refreshFolder(): Promise<void> {
    if (!this.localFolder) return;
    try {
      await this.localFolder.scan();
    } catch (err) {
      this.ctx.shell.notify(`Couldn't read the folder: ${(err as Error).message}`, "error");
    }
    this.renderFolder();
  }

  private async closeFolder(): Promise<void> {
    await this.localFolder?.forget();
    this.localFolder = null;
    this.renderFolder();
  }

  /** Open a library or folder file: open the matching space, or bring the file in. */
  private async openEntry(e: LibraryEntry, from: string): Promise<void> {
    if (this.entryState(e) === "same") {
      this.ctx.shell.revealApp();
      this.open(e.id!);
      return;
    }
    try {
      await this.bringIn(await e.read(), e.fileName, from);
    } catch (err) {
      this.ctx.shell.notify(`Couldn't open ${e.fileName}: ${(err as Error).message}`, "error");
    }
  }

  private async pickFromLibrary(): Promise<void> {
    const sources: { entry: LibraryEntry; from: string }[] = [
      ...LIBRARY.map((entry) => ({ entry, from: "the library" })),
      ...(this.localFolder?.entries ?? []).map((entry) => ({ entry, from: `"${this.localFolder!.name}"` })),
    ];
    if (!sources.length) {
      this.ctx.shell.notify("The library is empty, and no local folder is open.");
      return;
    }
    const picked = await this.ctx.shell.quickPick({
      placeholder: "Open a knowledge space from the library or local folder",
      items: sources.map((x) => {
        const state = this.entryState(x.entry);
        return {
          label: x.entry.title,
          description: x.from === "the library" ? `Library · ${x.entry.path}` : `${this.localFolder!.name} · ${x.entry.path}`,
          detail: state === "same" ? "Already in your spaces" : state === "different" ? "Your copy differs from this file" : x.entry.description,
          value: x,
        };
      }),
    });
    if (picked) await this.openEntry(picked.entry, picked.from);
  }

  // ------------------------------------------------------------ tabs

  private restoreTabs(): void {
    const open = this.ctx.storage.get<string[]>("openSpaces", []).filter((id) => this.store.get(id));
    const active = this.ctx.storage.get<string | null>("activeSpace", null);
    if (!open.length) return;
    this.restoring = true;
    for (const id of open) this.open(id, { background: true });
    this.restoring = false;
    if (active && open.includes(active)) this.open(active);
    this.persistOpen();
  }

  private persistOpen(): void {
    if (this.restoring) return;
    const ids = this.ctx.shell.listTabs().map((t) => t.id.slice(APP_ID.length + 1)).filter((id) => this.designers.has(id));
    this.ctx.storage.set("openSpaces", ids);
  }

  open(id: string, opts: { background?: boolean } = {}): void {
    const space = this.store.get(id);
    if (!space) return;
    this.ctx.shell.openTab({
      id: `${APP_ID}:${id}`,
      title: space.title || "Untitled",
      description: space.description || space.title,
      background: opts.background,
      render: (el, tab) => {
        const designer = new Designer(this.ctx, this.store, space, el, tab, () => this.updateStatus());
        this.designers.set(id, designer);
        return {
          sidePanel: {
            title: "Side Panel",
            get visible() {
              return designer.inspectorVisible;
            },
            setVisible: (v: boolean) => designer.setInspectorVisible(v),
          },
          onShow: () => {
            this.activeId = id;
            this.ctx.storage.set("activeSpace", id);
            designer.onShow();
            this.renderList();
          },
          onHide: () => {
            if (this.activeId === id) this.activeId = null;
            this.renderList();
          },
          dispose: () => {
            designer.dispose();
            this.designers.delete(id);
            this.persistOpen();
          },
        };
      },
    });
    this.persistOpen();
  }

  private updateStatus(): void {
    const d = this.active;
    if (!d) return;
    const s = d.space;
    this.status.size.text = sizeText(s);
    const st = d.stats();
    this.status.states.text = `${st.capped ? st.states.toLocaleString() + "+" : st.states.toLocaleString()} states`;
    this.status.mode.text = { design: "Design", explore: "Explore", practice: "Practice", matrix: "Matrix", glossary: "Glossary", storyboard: "Storyboard" }[d.mode];
  }

  // ------------------------------------------------------------ space operations

  private async newSpace(): Promise<void> {
    const title = await this.ctx.shell.prompt({
      title: "New knowledge space",
      value: "Untitled space",
      validate: (v) => (v.trim() ? null : "A title is required."),
    });
    if (title == null) return;
    const s = this.store.create(title.trim());
    this.ctx.shell.revealApp();
    this.open(s.id);
  }

  private async renameSpace(id: string): Promise<void> {
    const s = this.store.get(id);
    if (!s) return;
    const title = await this.ctx.shell.prompt({
      title: "Rename knowledge space",
      value: s.title,
      validate: (v) => (v.trim() ? null : "A title is required."),
    });
    if (title == null) return;
    this.store.rename(id, title.trim());
    const tab = this.ctx.shell.getTab(`${APP_ID}:${id}`);
    if (tab) tab.title = title.trim();
    if (this.active?.space.id === id) this.active.onShow();
  }

  private async deleteSpace(id: string): Promise<void> {
    const s = this.store.get(id);
    if (!s) return;
    const choice = await this.ctx.shell.dialog({
      title: `Delete "${s.title}"?`,
      message: `Its ${s.items.length} concepts and ${s.edges.length} links will be deleted. This can't be undone, so export it first if you might want it back.`,
      buttons: [
        { id: "delete", label: "Delete", primary: true },
        { id: "cancel", label: "Cancel" },
      ],
    });
    if (choice !== "delete") return;
    await this.ctx.shell.getTab(`${APP_ID}:${id}`)?.close(true);
    this.store.delete(id);
  }

  private exportSpace(s: KsSpace): void {
    const json = spaceJson(s);
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(s.title || "knowledge-space").replace(/[\\/:*?"<>|]+/g, "-")}.json`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  private async exportForAI(s: KsSpace): Promise<void> {
    this.store.flush();
    await this.ctx.shell.shareText({
      title: `Export "${s.title}" for an AI session`,
      message: "Paste it into any AI chat and say what you want to change. Import the JSON it returns to update this space.",
      text: spacePackage(s),
      filename: `${(s.title || "knowledge-space").replace(/[\\/:*?"<>|]+/g, "-")} (for AI).md`,
      mimeType: "text/markdown",
    });
  }

  private async copyPrompt(): Promise<void> {
    try {
      await navigator.clipboard.writeText(GENERATE_PROMPT);
      this.ctx.shell.notify("AI prompt copied. Fill in the Brief, paste it into any AI model, save the reply as .json, then import it.");
    } catch {
      // Clipboard can be blocked (permissions, insecure context): offer a download instead.
      const url = URL.createObjectURL(new Blob([GENERATE_PROMPT], { type: "text/plain;charset=utf-8" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = "knowledge-space-ai-prompt.txt";
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.ctx.shell.notify("Couldn't access the clipboard, so the prompt was downloaded as a text file.");
    }
  }

  private importSpace(): void {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,.txt,application/json,text/plain";
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        await this.bringIn(await file.text(), file.name, "the file");
      } catch (err) {
        this.ctx.shell.notify(`Couldn't import ${file.name}: ${(err as Error).message}`, "error");
      }
    });
    input.click();
  }

  /**
   * Bring a knowledge space in from a file, the library or a local folder.
   * If the user already has a space with the same id, they choose: open theirs, replace it, or keep both.
   */
  private async bringIn(text: string, fileName: string, from: string): Promise<void> {
    const { space, warnings, sourceId } = parseSpace(text, uid("s"));
    const existing = sourceId ? this.store.get(sourceId) : undefined;
    let replaced = false;
    if (existing) {
      if (contentKey(existing) === contentKey(space)) {
        this.ctx.shell.revealApp();
        this.open(existing.id);
        this.ctx.shell.notify(`"${existing.title}" is already in your spaces and matches ${from}.`);
        return;
      }
      const choice = await this.ctx.shell.dialog({
        title: `Update "${existing.title}"?`,
        message: `You already have a version of this knowledge space (${existing.items.length} concepts now, ${space.items.length} in ${from}). Replace yours with this version, keep both, or open yours unchanged?`,
        buttons: [
          { id: "replace", label: "Replace (undoable)", primary: true },
          { id: "copy", label: "Import as Copy" },
          { id: "open", label: "Open Mine" },
          { id: "cancel", label: "Cancel" },
        ],
      });
      if (choice === null || choice === "cancel") return;
      if (choice === "open") {
        this.ctx.shell.revealApp();
        this.open(existing.id);
        return;
      }
      if (choice === "replace") {
        this.ctx.shell.revealApp();
        this.open(existing.id);
        this.designers.get(existing.id)?.replaceContent(space);
        replaced = true;
      } else {
        space.title = `${space.title} (copy)`;
      }
    }
    if (!replaced) {
      // A first import keeps the file's id, so importing a later version of the same file offers Replace.
      if (!existing && sourceId) space.id = sourceId;
      this.store.add(space);
      this.ctx.shell.revealApp();
      this.open(space.id);
    }
    this.ctx.shell.notify(`${replaced ? "Updated" : "Imported"} "${space.title}" from ${from === "the file" ? fileName : from} (${space.items.length} concepts, ${space.edges.length} links).${replaced ? " Press Ctrl+Z to undo." : ""}`);
    for (const w of warnings) this.ctx.shell.log(`Import (${fileName}): ${w}`);
    if (warnings.length) this.ctx.shell.notify(`${warnings.length} import note${warnings.length === 1 ? "" : "s"}; see the Output panel (Ctrl+J).`);
  }

  // ------------------------------------------------------------ commands

  private registerCommands(): void {
    const { shell } = this.ctx;
    const cat = "Knowledge Space";
    const withActive = (fn: (d: Designer) => void) => () => {
      const d = this.active;
      if (d) fn(d);
      else shell.notify("Open a knowledge space first.");
    };
    const notTyping = () => !isTextInput(document.activeElement);

    shell.registerCommand({ id: `${APP_ID}.newSpace`, title: "New Knowledge Space…", category: cat, run: () => this.newSpace() });
    shell.registerCommand({ id: `${APP_ID}.import`, title: "Import from JSON…", category: cat, run: () => this.importSpace() });
    shell.registerCommand({ id: `${APP_ID}.openFromLibrary`, title: "Open from Library…", category: cat, keybinding: "Alt+O", run: () => this.pickFromLibrary() });
    shell.registerCommand({ id: `${APP_ID}.openFolder`, title: "Open Local Folder…", category: cat, run: () => this.openFolder() });
    shell.registerCommand({ id: `${APP_ID}.refreshFolder`, title: "Refresh Local Folder", category: cat, run: () => this.refreshFolder() });
    shell.registerCommand({ id: `${APP_ID}.copyPrompt`, title: "Copy AI Prompt for Generating a Space", category: cat, run: () => this.copyPrompt() });
    shell.registerCommand({ id: `${APP_ID}.exportForAI`, title: "Export for AI Session…", category: cat, run: withActive((d) => void this.exportForAI(d.space)) });
    shell.registerCommand({ id: `${APP_ID}.export`, title: "Export to JSON", category: cat, run: withActive((d) => this.exportSpace(d.space)) });
    shell.registerCommand({ id: `${APP_ID}.addConcept`, title: "Add Concept", category: cat, keybinding: "Alt+A", whenAppActive: true, run: withActive((d) => d.addItem()) });
    shell.registerCommand({
      id: `${APP_ID}.deleteSelection`, title: "Delete Selected Concept or Link", category: cat, keybinding: "Delete, Backspace",
      whenAppActive: true, when: () => !!this.active?.canvasFocused,
      run: withActive((d) => d.deleteSelection()),
    });
    shell.registerCommand({ id: `${APP_ID}.undo`, title: "Undo", category: cat, keybinding: "Mod+Z", whenAppActive: true, when: notTyping, run: withActive((d) => d.undo()) });
    shell.registerCommand({ id: `${APP_ID}.redo`, title: "Redo", category: cat, keybinding: "Mod+Shift+Z, Mod+Y", whenAppActive: true, when: notTyping, run: withActive((d) => d.redo()) });
    shell.registerCommand({ id: `${APP_ID}.autoLayout`, title: "Auto Layout", category: cat, keybinding: "Alt+L", whenAppActive: true, run: withActive((d) => d.autoLayout()) });
    shell.registerCommand({ id: `${APP_ID}.removeRedundant`, title: "Remove Redundant Links", category: cat, run: withActive((d) => d.removeRedundant()) });
    shell.registerCommand({
      id: `${APP_ID}.toggleMode`, title: "Toggle Design / Explore Mode", category: cat, keybinding: "Alt+E", whenAppActive: true,
      run: withActive((d) => d.setMode(d.mode === "design" ? "explore" : "design")),
    });
    shell.registerCommand({ id: `${APP_ID}.toggleDirection`, title: "Switch Direction (Left→Right / Top→Bottom)", category: cat, keybinding: "Alt+R", whenAppActive: true, run: withActive((d) => d.toggleOrientation()) });
    shell.registerCommand({ id: `${APP_ID}.groupSelected`, title: "Group Selected Concepts…", category: cat, keybinding: "Mod+G", whenAppActive: true, when: notTyping, run: withActive((d) => void d.groupSelection()) });
    shell.registerCommand({ id: `${APP_ID}.foldAll`, title: "Fold All Groups", category: cat, run: withActive((d) => d.foldAll(true)) });
    shell.registerCommand({ id: `${APP_ID}.unfoldAll`, title: "Unfold All Groups", category: cat, run: withActive((d) => d.foldAll(false)) });
    shell.registerCommand({ id: `${APP_ID}.matrix`, title: "Open Dependency Structure Matrix", category: cat, keybinding: "Alt+M", whenAppActive: true, run: withActive((d) => d.setMode("matrix")) });
    shell.registerCommand({ id: `${APP_ID}.optimizeSections`, title: "Optimize Sequence: Keep Sections Together", category: cat, run: withActive((d) => d.optimize("sections")) });
    shell.registerCommand({ id: `${APP_ID}.optimizeGaps`, title: "Optimize Sequence: Shortest Gaps", category: cat, run: withActive((d) => d.optimize("gaps")) });
    shell.registerCommand({ id: `${APP_ID}.optimizeBalanced`, title: "Optimize Sequence: Balanced", category: cat, run: withActive((d) => d.optimize("balanced")) });
    shell.registerCommand({ id: `${APP_ID}.practice`, title: "Practice (Answer Challenges)", category: cat, keybinding: "Alt+P", whenAppActive: true, run: withActive((d) => d.setMode("practice")) });
    shell.registerCommand({ id: `${APP_ID}.glossary`, title: "Open Glossary", category: cat, keybinding: "Alt+G", whenAppActive: true, run: withActive((d) => d.openGlossary()) });
    shell.registerCommand({ id: `${APP_ID}.defineSelection`, title: "Define Selected Text (Glossary)…", category: cat, run: withActive((d) => void d.defineSelection()) });
    shell.registerCommand({ id: `${APP_ID}.storyboard`, title: "Open Storyboard (Presentation Scenes)", category: cat, keybinding: "Alt+S", whenAppActive: true, run: withActive((d) => d.setMode("storyboard")) });
    shell.registerCommand({ id: `${APP_ID}.toggleSceneList`, title: "Storyboard: Show or Hide the Scene List", category: cat, keybinding: "Alt+B", whenAppActive: true, run: withActive((d) => d.toggleSceneList()) });
    shell.registerCommand({ id: `${APP_ID}.generatePresentation`, title: "Generate or Update Presentation Draft", category: cat, run: withActive((d) => d.generatePresentation()) });
    shell.registerCommand({ id: `${APP_ID}.play`, title: "Play Presentation (Scenes)", category: cat, keybinding: "Shift+F5", whenAppActive: true, run: withActive((d) => d.playPresentation()) });
    shell.registerCommand({ id: `${APP_ID}.exportVideo`, title: "Export Presentation Video (MP4)…", category: cat, run: withActive((d) => d.makeVideo()) });
    shell.registerCommand({ id: `${APP_ID}.present`, title: "Present", category: cat, keybinding: "F5", whenAppActive: true, run: withActive((d) => d.present()) });
    shell.registerCommand({ id: `${APP_ID}.rename`, title: "Rename Knowledge Space…", category: cat, run: withActive((d) => void this.renameSpace(d.space.id)) });
    shell.registerCommand({ id: `${APP_ID}.delete`, title: "Delete Knowledge Space…", category: cat, run: withActive((d) => void this.deleteSpace(d.space.id)) });
  }
}
