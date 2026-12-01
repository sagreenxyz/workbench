import type { AppContext, StatusItem, SubApp } from "../../shell/types";
import { icons, iconEl } from "../../shell/icons";
import { isDigression, uid, type KsSpace } from "./model";
import { SpaceStore, parseSpace } from "./store";
import { Designer } from "./designer";
import "./knowledge-space.css";
import { GENERATE_PROMPT, spaceJson, spacePackage, workspaceSection } from "./ai-export";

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
        el.append(this.listEl);
        this.renderList();
      },
    });
    this.store.onChange(() => this.renderList());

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
    this.status.mode.text = { design: "Design", explore: "Explore", matrix: "Matrix", glossary: "Glossary" }[d.mode];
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
        const { space, warnings, sourceId } = parseSpace(await file.text(), uid("s"));
        const existing = sourceId ? this.store.get(sourceId) : undefined;
        let replaced = false;
        if (existing) {
          const choice = await this.ctx.shell.dialog({
            title: `Update "${existing.title}"?`,
            message: `This file is a version of a knowledge space you already have (${existing.items.length} concepts now, ${space.items.length} in the file). Replace it with the file's version, or keep both?`,
            buttons: [
              { id: "replace", label: "Replace (undoable)", primary: true },
              { id: "copy", label: "Import as Copy" },
              { id: "cancel", label: "Cancel" },
            ],
          });
          if (choice === null || choice === "cancel") return;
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
        this.ctx.shell.notify(`${replaced ? "Updated" : "Imported"} "${space.title}" (${space.items.length} concepts, ${space.edges.length} links).${replaced ? " Press Ctrl+Z to undo." : ""}`);
        for (const w of warnings) this.ctx.shell.log(`Import: ${w}`);
        if (warnings.length) this.ctx.shell.notify(`${warnings.length} import note${warnings.length === 1 ? "" : "s"}; see the Output panel (Ctrl+J).`);
      } catch (err) {
        this.ctx.shell.notify(`Couldn't import ${file.name}: ${(err as Error).message}`, "error");
      }
    });
    input.click();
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
    shell.registerCommand({ id: `${APP_ID}.glossary`, title: "Open Glossary", category: cat, keybinding: "Alt+G", whenAppActive: true, run: withActive((d) => d.openGlossary()) });
    shell.registerCommand({ id: `${APP_ID}.defineSelection`, title: "Define Selected Text (Glossary)…", category: cat, run: withActive((d) => void d.defineSelection()) });
    shell.registerCommand({ id: `${APP_ID}.present`, title: "Present", category: cat, keybinding: "F5", whenAppActive: true, run: withActive((d) => d.present()) });
    shell.registerCommand({ id: `${APP_ID}.rename`, title: "Rename Knowledge Space…", category: cat, run: withActive((d) => void this.renameSpace(d.space.id)) });
    shell.registerCommand({ id: `${APP_ID}.delete`, title: "Delete Knowledge Space…", category: cat, run: withActive((d) => void this.deleteSpace(d.space.id)) });
  }
}
