import type {
  AIExportProvider,
  AppContext,
  ShareTextOptions,
  Command,
  ShellAPI,
  SidebarView,
  SidePanelControl,
  StatusItem,
  StatusItemOptions,
  SubApp,
  TabHandle,
  TabLifecycle,
  TabOptions,
  Theme,
} from "./types";
import { createScopedStorage } from "./storage";
import { icons, iconEl } from "./icons";
import { eventToBinding, formatBinding, parseBindings } from "./keys";
import { Overlays } from "./overlays";

const SHELL_ID = "shell";

interface AppRecord {
  app: SubApp;
  ctx: AppContext;
  sidebarView?: SidebarView;
  sidebarEl: HTMLElement;
  activityBtn: HTMLButtonElement;
}

interface RegisteredCommand extends Command {
  appId: string;
  bindings: string[];
}

interface LayoutState {
  activeApp: string | null;
  sidebarVisible: boolean;
  sidebarWidth: number;
  panelVisible: boolean;
  panelHeight: number;
}

class TabImpl implements TabHandle {
  lifecycle: TabLifecycle = {};
  readonly tabEl: HTMLDivElement;
  readonly bodyEl: HTMLDivElement;
  private titleEl: HTMLSpanElement;
  private _title = "";
  private _description = "";
  private _dirty = false;

  constructor(
    private shell: Shell,
    readonly id: string,
    readonly appId: string,
    options: TabOptions,
  ) {
    this.tabEl = document.createElement("div");
    this.tabEl.className = "wb-tab";
    this.tabEl.setAttribute("role", "tab");
    this.tabEl.tabIndex = -1;
    this.titleEl = document.createElement("span");
    this.titleEl.className = "wb-tab-title";
    const closeBtn = document.createElement("button");
    closeBtn.className = "wb-tab-close";
    closeBtn.title = "Close";
    closeBtn.setAttribute("aria-label", "Close tab");
    closeBtn.append(iconEl(icons.close));
    this.tabEl.append(this.titleEl, closeBtn);

    this.tabEl.addEventListener("mousedown", (e) => {
      if (e.button === 1) {
        e.preventDefault();
        void this.close();
      } else if (e.button === 0 && !(e.target as HTMLElement).closest(".wb-tab-close")) {
        this.focus();
      }
    });
    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      void this.close();
    });

    this.bodyEl = document.createElement("div");
    this.bodyEl.className = "wb-tab-body";
    this.bodyEl.setAttribute("role", "tabpanel");
    this.bodyEl.hidden = true;

    this.title = options.title;
    this.description = options.description ?? "";
  }

  get title() {
    return this._title;
  }
  set title(v: string) {
    this._title = v;
    this.titleEl.textContent = v;
  }
  get description() {
    return this._description;
  }
  set description(v: string) {
    this._description = v;
    this.tabEl.title = v || this._title;
  }
  get dirty() {
    return this._dirty;
  }
  set dirty(v: boolean) {
    this._dirty = v;
    this.tabEl.classList.toggle("dirty", v);
  }
  focus() {
    this.shell.activateTab(this.id);
  }
  close(force = false) {
    return this.shell.closeTab(this.id, force);
  }
}

class StatusItemImpl implements StatusItem {
  readonly el: HTMLElement;
  private _text = "";
  private _visible = true;
  constructor(
    private shell: Shell,
    readonly appId: string,
    readonly options: StatusItemOptions,
  ) {
    this.el = document.createElement(options.commandId ? "button" : "span");
    this.el.className = "wb-status-item";
    if (options.tooltip) this.el.title = options.tooltip;
    if (options.commandId) {
      const id = options.commandId;
      this.el.addEventListener("click", () => this.shell.executeCommand(id));
    }
  }
  get text() {
    return this._text;
  }
  set text(v: string) {
    this._text = v;
    this.el.textContent = v;
    this.shell.refreshStatus();
  }
  get visible() {
    return this._visible;
  }
  set visible(v: boolean) {
    this._visible = v;
    this.shell.refreshStatus();
  }
}

/**
 * The shell owns layout, tabs, commands, the status bar, the output panel and modal UI.
 * Sub-apps never touch these DOM elements directly; they go through ShellAPI.
 */
export class Shell {
  private apps = new Map<string, AppRecord>();
  private commands = new Map<string, RegisteredCommand>();
  private tabs: TabImpl[] = [];
  private activeTabId: string | null = null;
  private tabHistory: string[] = [];
  private statusItems: StatusItemImpl[] = [];
  private themeListeners: ((t: Theme) => void)[] = [];
  private aiExporters: { appId: string; provider: AIExportProvider }[] = [];
  private storage = createScopedStorage(SHELL_ID);
  private overlays: Overlays;
  private layout: LayoutState;
  private theme: Theme;

  // DOM
  private root: HTMLElement;
  private activityTop!: HTMLElement;
  private sidebarTitle!: HTMLElement;
  private sidebarActions!: HTMLElement;
  private sidebarBody!: HTMLElement;
  private tabStrip!: HTMLElement;
  private layoutBtns!: { left: HTMLButtonElement; bottom: HTMLButtonElement; right: HTMLButtonElement };
  private tabBodies!: HTMLElement;
  private watermark!: HTMLElement;
  private outputEl!: HTMLElement;
  private statusLeft!: HTMLElement;
  private statusRight!: HTMLElement;

  constructor(root: HTMLElement) {
    this.root = root;
    this.layout = {
      activeApp: null,
      sidebarVisible: true,
      sidebarWidth: 260,
      panelVisible: false,
      panelHeight: 180,
      ...this.storage.get<Partial<LayoutState>>("layout", {}),
    };
    this.theme = this.storage.get<Theme>("theme", "dark");
    this.buildDom();
    this.overlays = new Overlays(this.root);
    this.applyTheme();
    this.registerShellCommands();
    window.addEventListener("keydown", (e) => this.onKeyDown(e), true);
  }

  // ---------------------------------------------------------------- DOM

  private buildDom(): void {
    const r = this.root;
    r.classList.add("wb");
    r.innerHTML = `
      <div class="wb-main">
        <nav class="wb-activitybar" aria-label="Applications">
          <div class="wb-activity-top"></div>
          <div class="wb-activity-bottom"></div>
        </nav>
        <aside class="wb-sidebar">
          <header class="wb-sidebar-header">
            <h2 class="wb-sidebar-title"></h2>
            <div class="wb-sidebar-actions"></div>
          </header>
          <div class="wb-sidebar-body"></div>
        </aside>
        <div class="wb-sash wb-sash-v" title="Drag to resize"></div>
        <section class="wb-workarea">
          <div class="wb-editor">
            <div class="wb-tabbar">
              <div class="wb-tabstrip" role="tablist"></div>
              <div class="wb-layout-controls" role="group" aria-label="Layout"></div>
            </div>
            <div class="wb-tabbodies"></div>
            <div class="wb-watermark"></div>
          </div>
          <div class="wb-sash wb-sash-h" title="Drag to resize"></div>
          <section class="wb-panel" aria-label="Output">
            <header class="wb-panel-header">
              <span class="wb-panel-title">Output</span>
              <div class="wb-panel-actions"></div>
            </header>
            <div class="wb-output" role="log"></div>
          </section>
        </section>
      </div>
      <footer class="wb-statusbar">
        <div class="wb-status-left"></div>
        <div class="wb-status-right"></div>
      </footer>`;
    const q = <T extends HTMLElement>(sel: string) => r.querySelector(sel) as T;
    this.activityTop = q(".wb-activity-top");
    this.sidebarTitle = q(".wb-sidebar-title");
    this.sidebarActions = q(".wb-sidebar-actions");
    this.sidebarBody = q(".wb-sidebar-body");
    this.tabStrip = q(".wb-tabstrip");
    this.buildLayoutControls(q(".wb-layout-controls"));
    this.tabBodies = q(".wb-tabbodies");
    this.watermark = q(".wb-watermark");
    this.outputEl = q(".wb-output");
    this.statusLeft = q(".wb-status-left");
    this.statusRight = q(".wb-status-right");

    const bottom = q(".wb-activity-bottom");
    bottom.append(
      this.activityButton(icons.home, "Welcome", () => this.showWelcome()),
      this.activityButton(icons.settings, "Command Palette (" + formatBinding("Mod+Shift+P") + ")", () =>
        this.showCommandPalette(),
      ),
    );

    const panelActions = q(".wb-panel-actions");
    const clearBtn = this.iconButton(icons.trash, "Clear Output", () => (this.outputEl.innerHTML = ""));
    const closeBtn = this.iconButton(icons.close, "Close Panel", () => this.setPanelVisible(false));
    panelActions.append(clearBtn, closeBtn);

    this.tabStrip.addEventListener("wheel", (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) this.tabStrip.scrollLeft += e.deltaY;
    }, { passive: true });

    this.setupSash(q(".wb-sash-v"), "x");
    this.setupSash(q(".wb-sash-h"), "y");
    this.applyLayout();
  }

  /** VS Code-style buttons at the right of the tab bar: sidebar, Output panel and the active tab's side panel. */
  private buildLayoutControls(host: HTMLElement): void {
    const mk = (icon: string, cmd: string) => {
      const b = this.iconButton(icon, "", () => this.executeCommand(cmd));
      b.classList.add("wb-layout-btn");
      return b;
    };
    this.layoutBtns = {
      left: mk(icons.layoutLeft, "shell.toggleSidebar"),
      bottom: mk(icons.layoutBottom, "shell.togglePanel"),
      right: mk(icons.layoutRight, "shell.toggleSidePanel"),
    };
    host.append(this.layoutBtns.left, this.layoutBtns.bottom, this.layoutBtns.right);
  }

  /** The active tab's side panel, if it has one. */
  private activeSidePanel(): SidePanelControl | undefined {
    return this.tabs.find((t) => t.id === this.activeTabId)?.lifecycle.sidePanel;
  }

  private refreshLayoutControls(): void {
    if (!this.layoutBtns) return;
    const set = (b: HTMLButtonElement, on: boolean, name: string, key: string) => {
      const title = `${on ? "Hide" : "Show"} ${name} (${formatBinding(key)})`;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
      b.title = title;
      b.setAttribute("aria-label", title);
    };
    set(this.layoutBtns.left, this.layout.sidebarVisible, "Sidebar", "Mod+B");
    set(this.layoutBtns.bottom, this.layout.panelVisible, "Output Panel", "Mod+J");
    const side = this.activeSidePanel();
    this.layoutBtns.right.hidden = !side;
    if (side) set(this.layoutBtns.right, side.visible, side.title ?? "Side Panel", "Mod+Alt+B");
  }

  private activityButton(icon: string, title: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.className = "wb-activity-btn";
    btn.title = title;
    btn.setAttribute("aria-label", title);
    btn.append(iconEl(icon));
    btn.addEventListener("click", onClick);
    return btn;
  }

  private iconButton(icon: string, title: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.className = "wb-icon-btn";
    btn.title = title;
    btn.setAttribute("aria-label", title);
    btn.append(iconEl(icon));
    btn.addEventListener("click", onClick);
    return btn;
  }

  private setupSash(sash: HTMLElement, axis: "x" | "y"): void {
    sash.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      sash.setPointerCapture(e.pointerId);
      sash.classList.add("active");
      const start = axis === "x" ? e.clientX : e.clientY;
      const initial = axis === "x" ? this.layout.sidebarWidth : this.layout.panelHeight;
      const move = (ev: PointerEvent) => {
        if (axis === "x") {
          this.layout.sidebarWidth = clamp(initial + ev.clientX - start, 160, 600);
        } else {
          this.layout.panelHeight = clamp(initial - (ev.clientY - start), 80, window.innerHeight * 0.7);
        }
        this.applyLayout(false);
      };
      const up = () => {
        sash.classList.remove("active");
        sash.removeEventListener("pointermove", move);
        sash.removeEventListener("pointerup", up);
        this.saveLayout();
      };
      sash.addEventListener("pointermove", move);
      sash.addEventListener("pointerup", up);
    });
  }

  private applyLayout(save = true): void {
    this.refreshLayoutControls();
    this.root.style.setProperty("--sidebar-width", `${this.layout.sidebarWidth}px`);
    this.root.style.setProperty("--panel-height", `${this.layout.panelHeight}px`);
    this.root.classList.toggle("sidebar-hidden", !this.layout.sidebarVisible);
    this.root.classList.toggle("panel-hidden", !this.layout.panelVisible);
    for (const [id, rec] of this.apps) {
      const active = id === this.layout.activeApp;
      rec.activityBtn.classList.toggle("active", active && this.layout.sidebarVisible);
      rec.activityBtn.setAttribute("aria-pressed", String(active && this.layout.sidebarVisible));
      rec.sidebarEl.hidden = !active;
    }
    const rec = this.layout.activeApp ? this.apps.get(this.layout.activeApp) : undefined;
    this.sidebarTitle.textContent = rec?.sidebarView?.title ?? rec?.app.title ?? "";
    this.sidebarActions.replaceChildren(
      ...(rec?.sidebarView?.actions ?? []).map((a) =>
        this.iconButton(a.icon, a.title, () => this.executeCommand(a.commandId)),
      ),
    );
    if (save) this.saveLayout();
  }

  private saveLayout(): void {
    this.storage.set("layout", this.layout);
  }

  // ---------------------------------------------------------------- apps

  registerApp(app: SubApp): void {
    if (this.apps.has(app.id)) throw new Error(`App "${app.id}" is already registered`);
    const sidebarEl = document.createElement("div");
    sidebarEl.className = "wb-sidebar-view";
    sidebarEl.dataset.app = app.id;
    sidebarEl.hidden = true;
    this.sidebarBody.append(sidebarEl);
    const activityBtn = this.activityButton(app.icon, app.title, () => this.onActivityClick(app.id));
    this.activityTop.append(activityBtn);
    const record: AppRecord = {
      app,
      sidebarEl,
      activityBtn,
      ctx: { shell: this.createApi(app.id), storage: createScopedStorage(app.id) },
    };
    this.apps.set(app.id, record);
  }

  async boot(): Promise<void> {
    for (const rec of this.apps.values()) {
      try {
        await rec.app.activate(rec.ctx);
        this.log(rec.app.id, `${rec.app.title} activated`);
      } catch (err) {
        this.log(rec.app.id, `Failed to activate: ${String(err)}`);
        this.overlays.toast(`${rec.app.title} failed to start`, "error");
      }
    }
    if (!this.layout.activeApp || !this.apps.has(this.layout.activeApp)) {
      this.layout.activeApp = this.apps.keys().next().value ?? null;
    }
    this.applyLayout();
    if (this.tabs.length === 0) this.showWelcome();
    this.renderWatermark();
    this.refreshStatus();
  }

  private onActivityClick(appId: string): void {
    if (this.layout.activeApp === appId && this.layout.sidebarVisible) {
      this.layout.sidebarVisible = false;
    } else {
      this.layout.activeApp = appId;
      this.layout.sidebarVisible = true;
    }
    this.applyLayout();
  }

  private createApi(appId: string): ShellAPI {
    const shell = this;
    return {
      setSidebarView(view) {
        const rec = shell.apps.get(appId)!;
        rec.sidebarView = view;
        view.render(rec.sidebarEl);
        shell.applyLayout(false);
      },
      revealApp() {
        shell.layout.activeApp = appId;
        shell.layout.sidebarVisible = true;
        shell.applyLayout();
      },
      openTab: (options) => shell.openTab(appId, options),
      getTab: (id) => shell.tabs.find((t) => t.id === id),
      listTabs: () => shell.tabs.filter((t) => t.appId === appId),
      registerCommand: (cmd) => shell.registerCommand(appId, cmd),
      executeCommand: (id) => shell.executeCommand(id),
      createStatusItem: (opts) => shell.createStatusItem(appId, opts),
      log: (msg) => shell.log(appId, msg),
      notify: (msg, kind) => shell.overlays.toast(msg, kind),
      dialog: (opts) => shell.overlays.dialog(opts),
      prompt: (opts) => shell.overlays.prompt(opts),
      quickPick: (opts) => shell.overlays.quickPick(opts),
      shareText: (opts) => shell.shareText(opts),
      registerAIExport: (provider) => shell.aiExporters.push({ appId, provider }),
      get theme() {
        return shell.theme;
      },
      onThemeChange: (fn) => shell.themeListeners.push(fn),
    };
  }

  // ---------------------------------------------------------------- tabs

  openTab(appId: string, options: TabOptions): TabHandle {
    const existing = this.tabs.find((t) => t.id === options.id);
    if (existing) {
      if (!options.background) this.activateTab(existing.id);
      return existing;
    }
    const tab = new TabImpl(this, options.id, appId, options);
    // Insert after the active tab, like VS Code.
    const activeIdx = this.tabs.findIndex((t) => t.id === this.activeTabId);
    if (activeIdx >= 0 && activeIdx < this.tabs.length - 1) {
      this.tabs.splice(activeIdx + 1, 0, tab);
      this.tabStrip.insertBefore(tab.tabEl, this.tabs[activeIdx + 2]?.tabEl ?? null);
    } else {
      this.tabs.push(tab);
      this.tabStrip.append(tab.tabEl);
    }
    this.tabBodies.append(tab.bodyEl);
    try {
      tab.lifecycle = options.render(tab.bodyEl, tab) ?? {};
    } catch (err) {
      tab.bodyEl.textContent = `Failed to render: ${String(err)}`;
      this.log(appId, `Tab "${options.title}" failed to render: ${String(err)}`);
    }
    if (!options.background || !this.activeTabId) this.activateTab(tab.id);
    this.renderWatermark();
    return tab;
  }

  activateTab(id: string): void {
    const tab = this.tabs.find((t) => t.id === id);
    if (!tab) return;
    if (this.activeTabId === id) {
      tab.bodyEl.hidden = false;
      tab.lifecycle.onShow?.();
      return;
    }
    const prev = this.tabs.find((t) => t.id === this.activeTabId);
    if (prev) {
      prev.tabEl.classList.remove("active");
      prev.tabEl.setAttribute("aria-selected", "false");
      prev.bodyEl.hidden = true;
      prev.lifecycle.onHide?.();
    }
    this.activeTabId = id;
    this.tabHistory = [id, ...this.tabHistory.filter((h) => h !== id)];
    tab.tabEl.classList.add("active");
    tab.tabEl.setAttribute("aria-selected", "true");
    tab.bodyEl.hidden = false;
    tab.tabEl.scrollIntoView({ block: "nearest", inline: "nearest" });
    // On narrow screens the sidebar floats over the editor; get it out of the way.
    if (this.layout.sidebarVisible && window.matchMedia("(max-width: 700px)").matches) {
      this.layout.sidebarVisible = false;
      this.applyLayout();
    }
    tab.lifecycle.onShow?.();
    this.refreshStatus();
  }

  async closeTab(id: string, force = false): Promise<boolean> {
    const tab = this.tabs.find((t) => t.id === id);
    if (!tab) return false;
    if (!force && tab.lifecycle.canClose) {
      if (this.activeTabId !== id) this.activateTab(id);
      const ok = await tab.lifecycle.canClose();
      if (!ok) return false;
    }
    if (!this.tabs.includes(tab)) return true; // closed while awaiting
    const wasActive = this.activeTabId === id;
    if (wasActive) tab.lifecycle.onHide?.();
    tab.lifecycle.dispose?.();
    tab.tabEl.remove();
    tab.bodyEl.remove();
    this.tabs = this.tabs.filter((t) => t !== tab);
    this.tabHistory = this.tabHistory.filter((h) => h !== id);
    if (wasActive) {
      this.activeTabId = null;
      const next = this.tabHistory[0];
      if (next) this.activateTab(next);
    }
    this.renderWatermark();
    this.refreshStatus();
    return true;
  }

  private async closeAllTabs(): Promise<void> {
    for (const tab of [...this.tabs]) {
      const closed = await tab.close();
      if (!closed) break;
    }
  }

  private cycleTab(delta: number): void {
    if (this.tabs.length < 2) return;
    const idx = this.tabs.findIndex((t) => t.id === this.activeTabId);
    const next = this.tabs[(idx + delta + this.tabs.length) % this.tabs.length];
    this.activateTab(next.id);
  }

  private renderWatermark(): void {
    const empty = this.tabs.length === 0;
    this.watermark.hidden = !empty;
    if (!empty) return;
    const rows = [
      ["Show All Commands", "Mod+Shift+P"],
      ["Toggle Sidebar", "Mod+B"],
      ["Toggle Output Panel", "Mod+J"],
    ];
    for (const cmd of this.commands.values()) {
      if (cmd.appId !== SHELL_ID && cmd.bindings.length && rows.length < 6 && !cmd.hidden) {
        rows.push([cmd.title, cmd.bindings[0]]);
      }
    }
    this.watermark.innerHTML = "";
    const dl = document.createElement("dl");
    for (const [label, key] of rows) {
      const dt = document.createElement("dt");
      dt.textContent = label;
      const dd = document.createElement("dd");
      const kbd = document.createElement("kbd");
      kbd.textContent = formatBinding(key);
      dd.append(kbd);
      dl.append(dt, dd);
    }
    this.watermark.append(dl);
  }

  private showWelcome(): void {
    this.openTab(SHELL_ID, {
      id: "shell:welcome",
      title: "Welcome",
      render: (el) => {
        el.classList.add("wb-welcome");
        const h1 = document.createElement("h1");
        h1.textContent = "Workbench";
        const sub = document.createElement("p");
        sub.className = "wb-welcome-sub";
        sub.textContent = "A home for small apps. Pick one to get started.";
        const grid = document.createElement("div");
        grid.className = "wb-welcome-apps";
        for (const rec of this.apps.values()) {
          const card = document.createElement("button");
          card.className = "wb-welcome-card";
          card.append(iconEl(rec.app.icon));
          const name = document.createElement("strong");
          name.textContent = rec.app.title;
          const desc = document.createElement("span");
          desc.textContent = rec.app.description;
          card.append(name, desc);
          card.addEventListener("click", () => rec.ctx.shell.revealApp());
          grid.append(card);
        }
        const tips = document.createElement("p");
        tips.className = "wb-welcome-tips";
        tips.innerHTML = `Press <kbd>${formatBinding("Mod+Shift+P")}</kbd> or <kbd>F1</kbd> to see every command.`;
        const exportBtn = document.createElement("button");
        exportBtn.className = "wb-button";
        exportBtn.textContent = "Export workspace for an AI session…";
        exportBtn.addEventListener("click", () => this.executeCommand("shell.exportForAI"));
        const exportRow = document.createElement("p");
        exportRow.className = "wb-welcome-tips";
        exportRow.append(exportBtn);
        el.append(h1, sub, grid, tips, exportRow);
      },
    });
  }

  // ---------------------------------------------------------------- commands

  registerCommand(appId: string, cmd: Command): void {
    if (this.commands.has(cmd.id)) {
      console.warn(`Command "${cmd.id}" registered twice; keeping the latest.`);
    }
    this.commands.set(cmd.id, { ...cmd, appId, bindings: parseBindings(cmd.keybinding) });
  }

  executeCommand(id: string): void {
    const cmd = this.commands.get(id);
    if (!cmd) {
      this.overlays.toast(`Unknown command: ${id}`, "error");
      return;
    }
    Promise.resolve()
      .then(() => cmd.run())
      .catch((err) => {
        this.log(cmd.appId, `Command "${cmd.title}" failed: ${String(err)}`);
        this.overlays.toast(`${cmd.title} failed`, "error");
      });
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (e.isComposing || ["Control", "Shift", "Alt", "Meta"].includes(e.key)) return;
    if (this.overlays.isOpen) return; // modals handle their own keys
    const binding = eventToBinding(e);
    const activeApp = this.tabs.find((t) => t.id === this.activeTabId)?.appId;
    for (const cmd of this.commands.values()) {
      if (!cmd.bindings.includes(binding)) continue;
      if (cmd.whenAppActive && cmd.appId !== activeApp) continue;
      if (cmd.when && !cmd.when()) continue;
      e.preventDefault();
      e.stopPropagation();
      this.executeCommand(cmd.id);
      return;
    }
  }

  private async showCommandPalette(): Promise<void> {
    const items = [...this.commands.values()]
      .filter((c) => !c.hidden)
      .sort((a, b) => (a.category ?? "").localeCompare(b.category ?? "") || a.title.localeCompare(b.title))
      .map((c) => ({
        label: c.category ? `${c.category}: ${c.title}` : c.title,
        description: this.apps.get(c.appId)?.app.title,
        detail: c.bindings[0] ? formatBinding(c.bindings[0]) : undefined,
        value: c.id,
      }));
    const id = await this.overlays.quickPick({ placeholder: "Type a command", items });
    if (id) this.executeCommand(id);
  }

  private registerShellCommands(): void {
    const reg = (cmd: Command) => this.registerCommand(SHELL_ID, cmd);
    reg({ id: "shell.commandPalette", title: "Show All Commands", category: "View", keybinding: "Mod+Shift+P, F1", run: () => this.showCommandPalette() });
    reg({ id: "shell.toggleSidebar", title: "Toggle Sidebar", category: "View", keybinding: "Mod+B", run: () => {
      this.layout.sidebarVisible = !this.layout.sidebarVisible;
      this.applyLayout();
    } });
    reg({ id: "shell.togglePanel", title: "Toggle Output Panel", category: "View", keybinding: "Mod+J", run: () => this.setPanelVisible(!this.layout.panelVisible) });
    reg({ id: "shell.toggleSidePanel", title: "Toggle Side Panel", category: "View", keybinding: "Mod+Alt+B",
      when: () => !!this.activeSidePanel(),
      run: () => {
        const side = this.activeSidePanel();
        if (!side) return this.overlays.toast("This tab has no side panel.");
        side.setVisible(!side.visible);
        this.refreshLayoutControls();
      } });
    reg({ id: "shell.toggleTheme", title: "Toggle Light/Dark Theme", category: "Preferences", run: () => this.setTheme(this.theme === "dark" ? "light" : "dark") });
    reg({ id: "shell.closeTab", title: "Close Tab", category: "View", keybinding: "Alt+W", run: async () => {
      if (this.activeTabId) await this.closeTab(this.activeTabId);
    } });
    reg({ id: "shell.closeAllTabs", title: "Close All Tabs", category: "View", run: () => this.closeAllTabs() });
    reg({ id: "shell.nextTab", title: "Next Tab", category: "View", keybinding: "Alt+PageDown", run: () => this.cycleTab(1) });
    reg({ id: "shell.prevTab", title: "Previous Tab", category: "View", keybinding: "Alt+PageUp", run: () => this.cycleTab(-1) });
    reg({ id: "shell.exportForAI", title: "Export Workspace for AI Session…", category: "File", run: () => this.exportWorkspaceForAI() });
    reg({ id: "shell.welcome", title: "Show Welcome", category: "Help", run: () => this.showWelcome() });
    reg({ id: "shell.clearOutput", title: "Clear Output", category: "View", run: () => { this.outputEl.innerHTML = ""; } });
    for (let i = 1; i <= 9; i++) {
      reg({ id: `shell.focusApp${i}`, title: `Open App ${i}`, keybinding: `Mod+Shift+${i}`, hidden: true, run: () => {
        const id = [...this.apps.keys()][i - 1];
        if (id) this.apps.get(id)!.ctx.shell.revealApp();
      } });
    }
  }

  // ---------------------------------------------------------------- sharing & AI export

  async shareText(opts: ShareTextOptions): Promise<"copied" | "downloaded" | null> {
    const kb = Math.max(1, Math.round(new Blob([opts.text]).size / 1024));
    const choice = await this.overlays.dialog({
      title: opts.title,
      message: (opts.message ? opts.message + " " : "") + `(${kb} KB)`,
      buttons: [
        { id: "copy", label: "Copy to Clipboard", primary: true },
        { id: "download", label: `Download ${opts.filename}` },
        { id: "cancel", label: "Cancel" },
      ],
    });
    if (choice === "copy") {
      try {
        await navigator.clipboard.writeText(opts.text);
        this.overlays.toast("Copied to the clipboard.");
        return "copied";
      } catch {
        this.overlays.toast("Couldn't use the clipboard, so the file was downloaded instead.", "error");
        downloadText(opts.text, opts.filename, opts.mimeType);
        return "downloaded";
      }
    }
    if (choice === "download") {
      downloadText(opts.text, opts.filename, opts.mimeType);
      return "downloaded";
    }
    return null;
  }

  private async exportWorkspaceForAI(): Promise<void> {
    const sections: string[] = [];
    for (const { appId, provider } of this.aiExporters) {
      const title = this.apps.get(appId)?.app.title ?? appId;
      try {
        const body = (await provider.exportForAI()).trim();
        if (body) sections.push(`# ${title}\n\n${body}`);
      } catch (err) {
        this.log(appId, `AI export failed: ${String(err)}`);
      }
    }
    if (!sections.length) {
      this.overlays.toast("There's nothing to export yet.");
      return;
    }
    const date = new Date().toLocaleDateString("en-CA");
    const text = [
      "# Workbench export for an AI session",
      "",
      `Exported ${date}. Workbench is my browser-based workspace (a VS Code–style shell with sub-apps). Below is my work from each app, with instructions for how to help me continue it. Read everything first, then wait for my request. When you change something, return it in the format that section asks for, so I can import it back into Workbench.`,
      "",
      ...sections.flatMap((s) => ["---", "", s, ""]),
    ].join("\n");
    await this.shareText({
      title: "Export workspace for an AI session",
      message: "Paste this into any AI chat, then tell it what you'd like to do next.",
      text,
      filename: `workbench-ai-export-${date}.md`,
      mimeType: "text/markdown",
    });
  }

  // ---------------------------------------------------------------- panel, status, theme

  private setPanelVisible(v: boolean): void {
    this.layout.panelVisible = v;
    this.applyLayout();
  }

  log(appId: string, message: string): void {
    const line = document.createElement("div");
    line.className = "wb-output-line";
    const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const source = this.apps.get(appId)?.app.title ?? "Shell";
    line.textContent = `[${time}] [${source}] ${message}`;
    this.outputEl.append(line);
    this.outputEl.scrollTop = this.outputEl.scrollHeight;
  }

  private createStatusItem(appId: string, options: StatusItemOptions): StatusItem {
    const item = new StatusItemImpl(this, appId, options);
    this.statusItems.push(item);
    this.refreshStatus();
    return item;
  }

  refreshStatus(): void {
    this.refreshLayoutControls();
    if (!this.statusLeft) return;
    const activeApp = this.tabs.find((t) => t.id === this.activeTabId)?.appId;
    const visible = this.statusItems
      .filter((i) => i.visible && i.text && (i.options.global || i.appId === activeApp))
      .sort((a, b) => (b.options.priority ?? 0) - (a.options.priority ?? 0));
    this.statusLeft.replaceChildren(...visible.filter((i) => i.options.align === "left").map((i) => i.el));
    this.statusRight.replaceChildren(...visible.filter((i) => i.options.align === "right").map((i) => i.el).reverse());
  }

  private setTheme(theme: Theme): void {
    this.theme = theme;
    this.storage.set("theme", theme);
    this.applyTheme();
    for (const fn of this.themeListeners) fn(theme);
  }

  private applyTheme(): void {
    this.root.dataset.theme = this.theme;
    document.documentElement.style.colorScheme = this.theme;
  }
}

function downloadText(text: string, filename: string, mimeType = "text/plain"): void {
  const url = URL.createObjectURL(new Blob([text], { type: `${mimeType};charset=utf-8` }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}
