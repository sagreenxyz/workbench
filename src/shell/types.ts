/**
 * THE PLUGIN CONTRACT
 * -------------------
 * Everything a sub-app is allowed to know about the shell lives in this file.
 * Sub-apps import types from here and nothing else from `src/shell/`.
 * If a sub-app needs something new from the shell, add it here first
 * (and record the decision in docs/decisions.md).
 */

/** A sub-application that lives inside the shell. */
export interface SubApp {
  /** Stable unique id, e.g. "text-editor". Used for storage namespacing. */
  id: string;
  /** Human-readable name, shown in tooltips and the welcome tab. */
  title: string;
  /** One-line description for the welcome tab. */
  description: string;
  /** Inline SVG markup (24×24 viewBox, stroke="currentColor"). */
  icon: string;
  /**
   * Called once when the shell boots. Register commands, the sidebar view,
   * status items, and restore any open tabs here.
   */
  activate(ctx: AppContext): void | Promise<void>;
  /** Optional cleanup (not called yet; reserved for unloading apps). */
  deactivate?(): void;
}

export interface AppContext {
  shell: ShellAPI;
  /** Key/value storage namespaced to this app. Safe to call; never throws. */
  storage: ScopedStorage;
}

export interface ShellAPI {
  /** Provide the content of this app's sidebar view. Called once. */
  setSidebarView(view: SidebarView): void;
  /** Make this app the active one in the activity bar and show its sidebar. */
  revealApp(): void;

  /** Open a tab in the shared editor area (or focus it if `id` is already open). */
  openTab(options: TabOptions): TabHandle;
  getTab(id: string): TabHandle | undefined;
  /** Tabs this app currently has open, in display order. */
  listTabs(): TabHandle[];

  registerCommand(command: Command): void;
  executeCommand(id: string): void;

  /** Status bar item, visible only while one of this app's tabs is active (or always, if `global`). */
  createStatusItem(options: StatusItemOptions): StatusItem;

  /** Append a line to the Output panel under this app's name. */
  log(message: string): void;
  /** Brief toast message. */
  notify(message: string, kind?: "info" | "error"): void;
  /** Modal dialog with buttons. Resolves to the chosen button's id, or null if dismissed. */
  dialog(options: DialogOptions): Promise<string | null>;
  /** Modal text prompt. Resolves to the entered string, or null if cancelled. */
  prompt(options: PromptOptions): Promise<string | null>;
  /** Filterable picker (the same UI as the command palette). Resolves to the chosen value, or null. */
  quickPick<T>(options: QuickPickOptions<T>): Promise<T | null>;

  /**
   * Offer text to the user to copy to the clipboard or download as a file.
   * Resolves to what happened.
   */
  shareText(options: ShareTextOptions): Promise<"copied" | "downloaded" | null>;
  /**
   * Contribute this app's section to "Export Workspace for AI Session".
   * The shell adds a heading with the app's title; return "" to skip.
   */
  registerAIExport(provider: AIExportProvider): void;

  readonly theme: Theme;
  onThemeChange(listener: (theme: Theme) => void): void;
}

export type Theme = "dark" | "light";

export interface SidebarView {
  title: string;
  /** Small icon buttons shown in the sidebar header. */
  actions?: { icon: string; title: string; commandId: string }[];
  /** Render into `el`. The element persists while the app is hidden. */
  render(el: HTMLElement): void;
}

export interface TabOptions {
  /** Unique across the whole shell; prefix with your app id, e.g. "text-editor:notes.md". */
  id: string;
  title: string;
  /** Tooltip, e.g. the full path. */
  description?: string;
  /** Render the tab content into `el`. Called once, when the tab is first opened. */
  render(el: HTMLElement, tab: TabHandle): TabLifecycle | void;
  /** Open in the background without focusing. */
  background?: boolean;
}

export interface TabLifecycle {
  /** Tab became the active tab. */
  onShow?(): void;
  /** Tab stopped being the active tab. */
  onHide?(): void;
  /** Return false to keep the tab open (e.g. user cancelled on unsaved changes). */
  canClose?(): boolean | Promise<boolean>;
  /** Tab was closed; release resources. */
  dispose?(): void;
  /**
   * A side panel on the right of the tab (an inspector, properties…). When given, the shell shows a
   * "Toggle Side Panel" button beside the tabs and enables its command (Mod+Alt+B) while this tab is active.
   */
  sidePanel?: SidePanelControl;
}

export interface SidePanelControl {
  /** Whether the panel is showing now. The shell reads this whenever it redraws the button. */
  readonly visible: boolean;
  /** Show or hide the panel. */
  setVisible(visible: boolean): void;
  /** Name used in the button's tooltip, e.g. "Inspector". Defaults to "Side Panel". */
  title?: string;
}

export interface TabHandle {
  readonly id: string;
  readonly appId: string;
  title: string;
  description: string;
  /** Shows a dot instead of the close button, like VS Code's unsaved marker. */
  dirty: boolean;
  focus(): void;
  /** Close, honouring canClose unless `force` is true. Resolves true if closed. */
  close(force?: boolean): Promise<boolean>;
}

export interface Command {
  /** Globally unique, prefix with your app id: "text-editor.save". */
  id: string;
  title: string;
  /** Shown before the title in the command palette, e.g. "File". */
  category?: string;
  /**
   * e.g. "Mod+S", "Mod+Shift+N", "Alt+Z", "F2". "Mod" is Ctrl (Cmd on Mac).
   * Several bindings may be comma-separated: "Mod+Shift+P, F1".
   * Avoid combos the browser reserves (Ctrl+N, Ctrl+T, Ctrl+W, Ctrl+Tab).
   */
  keybinding?: string;
  /** When true, the keybinding only fires while one of this app's tabs is active. */
  whenAppActive?: boolean;
  /** Extra condition checked before the keybinding fires (the palette ignores it). */
  when?(): boolean;
  /** Hide from the command palette (keybinding still works). */
  hidden?: boolean;
  run(): void | Promise<void>;
}

export interface StatusItemOptions {
  align: "left" | "right";
  /** Higher numbers sit closer to the edge. */
  priority?: number;
  global?: boolean;
  commandId?: string;
  tooltip?: string;
}

export interface StatusItem {
  text: string;
  visible: boolean;
}

export interface DialogOptions {
  title: string;
  message?: string;
  buttons: { id: string; label: string; primary?: boolean }[];
}

export interface PromptOptions {
  title: string;
  value?: string;
  placeholder?: string;
  /** Return an error message to block submission, or null if valid. */
  validate?(value: string): string | null;
}

export interface QuickPickOptions<T> {
  placeholder?: string;
  items: { label: string; description?: string; detail?: string; value: T }[];
}

export interface ShareTextOptions {
  title: string;
  message?: string;
  text: string;
  /** File name used for the download option, e.g. "notes.md". */
  filename: string;
  mimeType?: string;
}

export interface AIExportProvider {
  /** Markdown describing this app's work, including any instructions an AI needs to continue it. */
  exportForAI(): string | Promise<string>;
}

export interface ScopedStorage {
  get<T>(key: string, fallback: T): T;
  set(key: string, value: unknown): void;
  remove(key: string): void;
}
