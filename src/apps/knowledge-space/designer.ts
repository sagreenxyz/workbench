import type { AppContext, TabHandle } from "../../shell/types";
import { icons, iconEl } from "../../shell/icons";
import { GraphCanvas, edgeKey, type CanvasSelection } from "./canvas";
import {
  analyzeStructure,
  autoLayout,
  canSwap,
  closeDown,
  coreSpace,
  digressionProblem,
  edgeProblem,
  isDigression,
  innerFringe,
  normalizeSequence,
  orderedGroups,
  rationaleGaps,
  sectionLinks,
  orientationOf,
  outerFringe,
  setOrientation,
  tidyGroups,
  redundantEdges,
  Relations,
  removeWithDependents,
  uid,
  type ChallengePlacement,
  type ChallengeType,
  type KsChallenge,
  type KsItem,
  type KsSpace,
  type StructureStats,
} from "./model";
import type { SpaceStore } from "./store";
import { Presenter } from "./presenter";
import { MatrixView, type MatrixLevel } from "./matrix-view";
import { GlossaryView } from "./glossary-view";
import { PracticeView } from "./practice";
import { StoryboardView } from "./storyboard";
import { ScenePlayer } from "./player";
import { nodeSize } from "./measure";
import { entryIssues, glossaryAIPrompt, glossaryBuildPrompt, glossaryUsage, GlossaryMatcher, mergeGlossary, parseGlossaryText, suggestTerms } from "./glossary";
import { challengeBuildPrompt, challengeIssues, CHALLENGE_TYPES, convertChallenge, itemsWithoutChallenges, mergeChallenges, newChallenge, renderChallenge, typeLabel } from "./challenges";
import { formatDuration, generatePresentation, presentationStats, sceneStatuses, sceneTitle } from "./presentation";
import { GOALS, optimizeSequence, planSessions, sectionMatrix, sequenceMetrics, type Goal, type SequenceMetrics } from "./dsm";

/** Real box sizes (wrapped labels) for layout. */
const boxSize = (it: { label: string }) => nodeSize(it.label);

/** Side-panel tabs, in the order they appear. */
const TAB_ORDER = ["Map", "Sections", "Sequence", "Concept", "Links", "Challenges", "Presentation", "Group", "Concepts", "Matrix", "Optimize", "Sessions", "Terms", "AI", "Suggested", "Add", "Scene", "Narration", "Voiceover", "Video", "Export", "Settings"];

export type Mode = "design" | "explore" | "practice" | "matrix" | "glossary" | "storyboard";

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
};

/** One open knowledge space: toolbar, map canvas and inspector. */
export class Designer {
  readonly space: KsSpace;
  mode: Mode = "design";
  private selection: CanvasSelection = { kind: "none" };
  private mastered = new Set<string>();
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private textSnapshotTaken = false;
  private statsCache: { key: string; stats: StructureStats } | null = null;
  private canvas: GraphCanvas;
  private inspector: HTMLElement;
  private body!: HTMLElement;
  /** Whether the side panel (inspector) is showing; toggled from the shell's layout button or Ctrl+Alt+B. */
  private inspectorShown = true;
  private modeButtons: Record<Mode, HTMLButtonElement>;
  private undoBtn!: HTMLButtonElement;
  private redoBtn!: HTMLButtonElement;
  private presenter: Presenter | null = null;
  private player: ScenePlayer | null = null;
  private playBtn: HTMLButtonElement;
  private dirBtn!: HTMLButtonElement;
  private matrix: MatrixView;
  private glossary: GlossaryView;
  private practice: PracticeView;
  private storyboard!: StoryboardView;
  /** Challenges answered correctly (Practice mode); saved per browser with the knowledge state. */
  private correct = new Set<string>();
  private savedProgress = "";
  /** Last selection in the concept notes field, for "Define selected text". */
  private notesSelection = "";
  /** The challenge whose editor is open in the side panel, and the one being previewed. */
  private openChallenge: string | null = null;
  private previewChallenge: string | null = null;
  private matrixLevel: MatrixLevel = "concepts";
  /** An optimized order waiting to be applied (previewed in the matrix). */
  private proposal: { goal: Goal; order: string[] } | null = null;

  constructor(
    private ctx: AppContext,
    private store: SpaceStore,
    space: KsSpace,
    private host: HTMLElement,
    private tab: TabHandle,
    private onStatsChange: () => void,
  ) {
    this.space = space;
    host.classList.add("ks-host");

    const toolbar = h("div", "ks-toolbar");
    const seg = h("div", "ks-segmented");
    seg.setAttribute("role", "group");
    seg.setAttribute("aria-label", "Mode");
    this.modeButtons = {
      design: this.toolButton("Design", null, () => this.setMode("design")),
      explore: this.toolButton("Explore states", null, () => this.setMode("explore")),
      practice: this.toolButton("Practice", null, () => this.setMode("practice")),
      matrix: this.toolButton("Matrix (DSM)", null, () => this.setMode("matrix")),
      glossary: this.toolButton("Glossary", null, () => this.setMode("glossary")),
      storyboard: this.toolButton("Storyboard", null, () => this.setMode("storyboard")),
    };
    seg.append(this.modeButtons.design, this.modeButtons.explore, this.modeButtons.practice, this.modeButtons.matrix, this.modeButtons.glossary, this.modeButtons.storyboard);
    this.modeButtons.storyboard.title = "Scenes, narration script and cues for the presentation (Alt+S)";
    this.modeButtons.practice.title = "Answer challenges for the concepts you're ready to learn (Alt+P)";

    const left = h("div", "ks-toolbar-group");
    left.append(
      seg,
      h("span", "ks-toolbar-sep"),
      this.toolButton("Add concept", icons.newFile, () => this.addItem()),
      this.toolButton("Add digression", icons.sparkle, () => this.addItem(undefined, undefined, "digression")),
      this.toolButton("Auto layout", icons.collapse, () => this.autoLayout()),
      this.toolButton("Fit", null, () => this.canvas.fit()),
    );
    this.dirBtn = this.toolButton("", null, () => this.toggleOrientation());
    this.dirBtn.title = "Switch between left-to-right and top-to-bottom";
    left.append(this.dirBtn);
    this.undoBtn = this.toolButton("Undo", null, () => this.undo());
    this.redoBtn = this.toolButton("Redo", null, () => this.redo());
    left.append(this.undoBtn, this.redoBtn);

    const present = this.toolButton("Present", icons.presentation, () => this.present());
    present.classList.add("primary");
    present.title = "Preview the presentation design as slides (F5)";
    this.playBtn = this.toolButton("▶ Play", null, () => this.playPresentation());
    this.playBtn.title = "Play the presentation's scenes with narration and cues (Shift+F5)";
    const right = h("div", "ks-toolbar-group");
    right.append(this.playBtn, present);
    toolbar.append(left, right);

    const body = h("div", "ks-body");
    this.canvas = new GraphCanvas({
      editable: true,
      showSequence: true,
      callbacks: {
        onSelect: (sel) => this.select(sel),
        onToggleSelect: (id) => this.toggleInSelection(id),
        onGroupToggle: (gid) => this.toggleFold(gid),
        onNodeClick: (id) => {
          if (this.mode === "practice") return true;
          if (this.mode !== "explore") return false;
          this.toggleMastered(id);
          return true;
        },
        onNodeActivate: (id) => {
          if (this.mode !== "design") return;
          this.inspectorTabs.set("design:item", "Concept");
          this.select({ kind: "item", id });
          requestAnimationFrame(() => this.inspector.querySelector<HTMLInputElement>(".ks-label-input")?.select());
        },
        onMoveStart: () => this.snapshot(),
        onMoveEnd: () => this.commit({ structural: false }),
        onConnect: (from, to) => this.connect(from, to),
        onAddAt: (x, y) => this.mode === "design" && this.addItem(x, y),
      },
    });
    this.inspector = h("aside", "ks-inspector");
    this.inspector.setAttribute("aria-label", "Inspector");
    const sash = h("div", "ks-inspector-sash");
    sash.title = "Drag to resize; double-click to reset";
    this.setupInspectorSash(sash);
    this.matrix = new MatrixView((id) => {
      this.setMode("design");
      this.select({ kind: "item", id });
    });
    const designer = this;
    this.glossary = new GlossaryView({
      get space() {
        return designer.space;
      },
      beginEdit: () => this.snapshot(),
      changed: (panel) => {
        this.store.save(this.space);
        if (panel) this.renderInspector();
      },
      selectConcept: (cid) => {
        this.setMode("design");
        this.select({ kind: "item", id: cid });
      },
    });
    this.practice = new PracticeView({
      get space() {
        return designer.space;
      },
      getMastered: () => this.mastered,
      setMastered: (ids) => {
        this.mastered = ids;
        this.refresh(false);
      },
      getCorrect: () => this.correct,
      setCorrect: (ids) => {
        this.correct = ids;
        this.saveProgress();
      },
      changed: () => this.renderInspector(),
    });
    this.storyboard = new StoryboardView({
      get space() {
        return designer.space;
      },
      beginEdit: () => this.snapshot(),
      changed: (panel) => {
        this.store.save(this.space);
        this.updatePlayButton();
        if (panel) this.renderInspector();
      },
      selectionChanged: () => this.renderInspector(),
      notify: (m, k) => this.ctx.shell.notify(m, k),
      generate: () => this.generatePresentation(),
      play: (id) => this.playPresentation(id),
      sidePanelVisible: () => this.inspectorShown,
      // Through the shell's command, so its layout button stays in step.
      setSidePanelVisible: (v) => {
        if (v !== this.inspectorShown) this.ctx.shell.executeCommand("shell.toggleSidePanel");
      },
      pref: (k, f) => this.ctx.storage.get(k, f),
      setPref: (k, v) => this.ctx.storage.set(k, v),
      share: (o) => void this.ctx.shell.shareText(o),
      log: (m) => this.ctx.shell.log(m),
    });
    this.loadProgress();
    body.append(this.practice.el, this.canvas.el, this.matrix.el, this.glossary.el, this.storyboard.el, sash, this.inspector);
    this.body = body;
    // On narrow screens the panel floats over the map, so it starts hidden there (not remembered).
    const narrow = window.matchMedia("(max-width: 760px)").matches;
    this.setInspectorVisible(narrow ? false : this.ctx.storage.get("inspectorVisible", true), false);
    host.append(toolbar, body);

    this.setMode("design");
  }

  get inspectorVisible(): boolean {
    return this.inspectorShown;
  }

  /** Show or hide the side panel. The map keeps its view; the choice is remembered on wide screens. */
  setInspectorVisible(visible: boolean, save = true): void {
    this.inspectorShown = visible;
    this.storyboard?.renderPaneToggles();
    this.body.classList.toggle("ks-no-inspector", !visible);
    if (save && !window.matchMedia("(max-width: 760px)").matches) this.ctx.storage.set("inspectorVisible", visible);
    if (visible && save) this.renderInspector();
  }

  /** The side panel can be dragged wider or narrower; the width is remembered. */
  private setupInspectorSash(sash: HTMLElement): void {
    const apply = (w: number) => {
      const avail = this.host.clientWidth;
      const max = avail > 500 ? Math.max(260, Math.min(900, avail - 240)) : 900;
      const width = Math.round(Math.max(220, Math.min(max, w)));
      this.inspector.style.width = `${width}px`;
      return width;
    };
    apply(this.ctx.storage.get("inspectorWidth", 300));
    sash.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      sash.setPointerCapture(e.pointerId);
      sash.classList.add("active");
      const startX = e.clientX;
      const startW = this.inspector.getBoundingClientRect().width;
      let last = startW;
      const move = (ev: PointerEvent) => (last = apply(startW - (ev.clientX - startX)));
      const up = () => {
        sash.classList.remove("active");
        sash.removeEventListener("pointermove", move);
        sash.removeEventListener("pointerup", up);
        this.ctx.storage.set("inspectorWidth", last);
      };
      sash.addEventListener("pointermove", move);
      sash.addEventListener("pointerup", up);
    });
    sash.addEventListener("dblclick", () => this.ctx.storage.set("inspectorWidth", apply(300)));
  }

  private toolButton(label: string, icon: string | null, onClick: () => void): HTMLButtonElement {
    const b = h("button", "ks-tool");
    if (icon) b.append(iconEl(icon));
    b.append(h("span", "", label));
    b.addEventListener("click", onClick);
    return b;
  }

  // ------------------------------------------------------------ lifecycle

  onShow(): void {
    this.canvas.render();
    this.onStatsChange();
  }

  dispose(): void {
    this.presenter?.stop();
    this.store.flush();
  }

  get canvasFocused(): boolean {
    return this.canvas.hasFocus;
  }

  stats(): StructureStats {
    const key = this.space.items.map((i) => i.id + (isDigression(i) ? "*" : "")).join(",") + "|" + this.space.edges.map((e) => edgeKey(e.from, e.to)).join(",");
    // Goal statistics use the trace on the core concepts; digressions are optional.
    if (this.statsCache?.key !== key) this.statsCache = { key, stats: analyzeStructure(coreSpace(this.space)) };
    return this.statsCache.stats;
  }

  // ------------------------------------------------------------ state changes

  private snapshot(): void {
    this.undoStack.push(JSON.stringify(this.space));
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack = [];
    this.updateUndoButtons();
  }

  private updateUndoButtons(): void {
    this.undoBtn.disabled = this.undoStack.length === 0;
    this.redoBtn.disabled = this.redoStack.length === 0;
  }

  undo(): void {
    const prev = this.undoStack.pop();
    if (!prev) return;
    this.redoStack.push(JSON.stringify(this.space));
    this.restore(prev);
  }

  redo(): void {
    const next = this.redoStack.pop();
    if (!next) return;
    this.undoStack.push(JSON.stringify(this.space));
    this.restore(next);
  }

  /** Replace the whole space with imported content (one undo step). */
  replaceContent(data: KsSpace): void {
    this.snapshot();
    this.restore(JSON.stringify({ ...data, id: this.space.id }));
    requestAnimationFrame(() => this.canvas.fit());
  }

  private restore(json: string): void {
    this.proposal = null;
    this.store.replace(this.space, JSON.parse(json));
    this.tab.title = this.space.title;
    this.validateSelection();
    this.mastered = new Set([...this.mastered].filter((id) => this.space.items.some((i) => i.id === id)));
    this.refresh();
    this.updateUndoButtons();
  }

  /** Save, re-derive the sequence and redraw. Call after mutating `this.space`. */
  private commit({ structural = true, inspector = true } = {}): void {
    if (structural) this.proposal = null;
    if (structural) this.space.sequence = normalizeSequence(this.space);
    this.store.save(this.space, { notify: structural });
    this.refresh(inspector);
    this.updateUndoButtons();
  }

  private loadProgress(): void {
    const p = this.ctx.storage.get<{ mastered?: string[]; correct?: string[] } | null>(`progress:${this.space.id}`, null);
    const ids = new Set(this.space.items.map((i) => i.id));
    this.mastered = closeDown(this.space, (p?.mastered ?? []).filter((id) => ids.has(id)));
    this.correct = new Set(p?.correct ?? []);
    this.savedProgress = JSON.stringify({ mastered: [...this.mastered], correct: [...this.correct] });
  }

  /** Remember the learner's knowledge state and correct answers for this space (per browser). */
  private saveProgress(): void {
    const json = JSON.stringify({ mastered: [...this.mastered], correct: [...this.correct] });
    if (json === this.savedProgress) return;
    this.savedProgress = json;
    if (!this.mastered.size && !this.correct.size) this.ctx.storage.remove(`progress:${this.space.id}`);
    else this.ctx.storage.set(`progress:${this.space.id}`, JSON.parse(json));
  }

  private refresh(inspector = true): void {
    this.updatePlayButton();
    this.saveProgress();
    const highlight =
      this.mode === "explore" || this.mode === "practice"
        ? {
            mastered: this.mastered,
            ready: new Set(outerFringe(this.space, this.mastered)),
            recent: new Set(innerFringe(this.space, this.mastered)),
          }
        : {};
    this.canvas.setData(this.space, {
      redundant: new Set(redundantEdges(this.space).map((e) => edgeKey(e.from, e.to))),
      highlight,
      selection: this.mode === "design" ? this.selection : { kind: "none" },
    });
    if (this.mode === "glossary") this.glossary.render();
    if (this.mode === "storyboard") this.storyboard.render();
    if (this.mode === "practice" && inspector) this.practice.render();
    if (this.mode === "matrix") this.matrix.render(this.space, this.proposal?.order ?? this.space.sequence, this.matrixLevel, !!this.proposal);
    if (inspector) this.renderInspector();
    this.dirBtn.textContent = orientationOf(this.space) === "tb" ? "↓ Top to bottom" : "→ Left to right";
    this.onStatsChange();
  }

  private validateSelection(): void {
    const s = this.selection;
    if (s.kind === "item" && !this.space.items.some((i) => i.id === s.id)) this.selection = { kind: "none" };
    if (s.kind === "edge" && !this.space.edges.some((e) => e.from === s.from && e.to === s.to)) this.selection = { kind: "none" };
    if (s.kind === "group" && !this.space.groups?.some((g) => g.id === s.id)) this.selection = { kind: "none" };
    if (s.kind === "items") {
      const ids = s.ids.filter((id) => this.space.items.some((i) => i.id === id));
      this.selection = ids.length > 1 ? { kind: "items", ids } : ids.length ? { kind: "item", id: ids[0] } : { kind: "none" };
    }
  }

  /** Shift+click: add a concept to, or remove it from, a multi-selection. */
  private toggleInSelection(id: string): void {
    if (this.mode !== "design") return;
    const s = this.selection;
    const current = s.kind === "item" ? [s.id] : s.kind === "items" ? s.ids : [];
    const ids = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
    this.selection = ids.length > 1 ? { kind: "items", ids } : ids.length ? { kind: "item", id: ids[0] } : { kind: "none" };
    this.refresh();
  }

  /** Ids of the selected concepts (one or many). */
  get selectedIds(): string[] {
    const s = this.selection;
    return s.kind === "item" ? [s.id] : s.kind === "items" ? s.ids : [];
  }

  // ------------------------------------------------------------ direction, groups, folding

  toggleOrientation(): void {
    this.snapshot();
    setOrientation(this.space, orientationOf(this.space) === "tb" ? "lr" : "tb");
    this.commit({ structural: false });
    requestAnimationFrame(() => this.canvas.fit());
  }

  /** Fold state is a view preference: saved, but not an undo step. */
  toggleFold(groupId: string, value?: boolean): void {
    const g = this.space.groups?.find((x) => x.id === groupId);
    if (!g) return;
    const collapsed = value ?? !g.collapsed;
    if (collapsed) g.collapsed = true;
    else delete g.collapsed;
    this.store.save(this.space);
    this.refresh();
  }

  foldAll(collapsed: boolean): void {
    if (!this.space.groups?.length) {
      this.ctx.shell.notify("This map has no groups yet. Select concepts with Shift+click, then group them.");
      return;
    }
    for (const g of this.space.groups) {
      if (collapsed) g.collapsed = true;
      else delete g.collapsed;
    }
    this.store.save(this.space);
    this.refresh();
    requestAnimationFrame(() => this.canvas.fit());
  }

  /** Put concepts into a new group (prompting for its name). */
  async groupSelection(ids = this.selectedIds): Promise<void> {
    if (!ids.length) {
      this.ctx.shell.notify("Select one or more concepts first (Shift+click to select several).");
      return;
    }
    const label = await this.ctx.shell.prompt({
      title: `Group ${ids.length} concept${ids.length === 1 ? "" : "s"}`,
      value: "New group",
      validate: (v) => (v.trim() ? null : "A name is required."),
    });
    if (label == null) return;
    this.snapshot();
    const id = uid("g");
    (this.space.groups ??= []).push({ id, label: label.trim() });
    for (const it of this.space.items) if (ids.includes(it.id)) it.group = id;
    tidyGroups(this.space);
    this.selection = { kind: "group", id };
    this.commit({ structural: false });
  }

  private setGroup(ids: string[], groupId: string | null): void {
    this.snapshot();
    for (const it of this.space.items) {
      if (!ids.includes(it.id)) continue;
      if (groupId) it.group = groupId;
      else delete it.group;
    }
    tidyGroups(this.space);
    this.commit({ structural: false });
  }

  private ungroup(groupId: string): void {
    this.snapshot();
    for (const it of this.space.items) if (it.group === groupId) delete it.group;
    tidyGroups(this.space);
    this.selection = { kind: "none" };
    this.commit({ structural: false });
  }

  private deleteItems(ids: string[]): void {
    this.snapshot();
    this.space.items = this.space.items.filter((i) => !ids.includes(i.id));
    this.space.edges = this.space.edges.filter((e) => !ids.includes(e.from) && !ids.includes(e.to));
    for (const id of ids) this.mastered.delete(id);
    tidyGroups(this.space);
    this.selection = { kind: "none" };
    this.commit();
  }

  // ------------------------------------------------------------ dependency structure matrix

  /** Run the optimizer for a goal and preview the result. */
  optimize(goal: Goal): void {
    if (this.mode !== "matrix") this.setMode("matrix");
    const order = optimizeSequence(this.space, goal);
    const same = order.every((id, i) => id === this.space.sequence[i]);
    this.proposal = same ? null : { goal, order };
    if (same) this.ctx.shell.notify("The current sequence is already the best found for that goal.");
    this.refresh();
  }

  private applyProposal(): void {
    if (!this.proposal) return;
    const rearrange = this.ctx.storage.get<boolean>("applyRearranges", true);
    this.snapshot();
    this.space.sequence = this.proposal.order;
    this.proposal = null;
    // Make Design and Explore reflect the new order: section lanes and the stacking
    // inside each column follow the teaching sequence.
    if (rearrange) autoLayout(this.space, { followSequence: true, size: boxSize });
    this.commit({ structural: false });
    requestAnimationFrame(() => this.canvas.fit());
    this.ctx.shell.notify(`Instruction sequence updated${rearrange ? " and the map rearranged to follow it" : ""}. Press Ctrl+Z to undo.`);
    if (this.space.rationale || this.space.items.some((i) => i.placement) || this.space.groups?.some((g) => g.placement)) {
      this.ctx.shell.log(`${this.space.title}: the teaching order changed. Review the "Why it comes here" notes on sections and concepts so they match the new order.`);
    }
  }

  private renderMatrixPanel(): void {
    const s = this.space;
    const intro = this.section("Dependency structure matrix", "Matrix");
    intro.append(h("p", "ks-help", "Rows and columns are concepts in teaching order. A mark means the row requires the column. Every mark sits below the diagonal because each concept comes after its prerequisites; marks far from the diagonal are prerequisites taught long before they're used. Shaded blocks are sections."));
    const seg = h("div", "ks-segmented ks-kind");
    for (const [lvl, text] of [["concepts", "Concepts"], ["sections", "Sections"]] as const) {
      const b = h("button", "ks-tool" + (this.matrixLevel === lvl ? " active" : ""), text);
      b.addEventListener("click", () => {
        this.matrixLevel = lvl;
        this.refresh();
      });
      seg.append(b);
    }
    intro.append(seg);
    intro.append(h("ul", "ks-legend ks-dsm-legend"));
    intro.lastElementChild!.innerHTML = this.matrixLevel === "concepts"
      ? `<li><span class="sw dsm-near"></span>Prerequisite taught just before</li><li><span class="sw dsm-far"></span>Taught long before (bigger gap)</li><li><span class="sw dsm-block"></span>Section block</li>`
      : `<li><span class="sw dsm-count"></span>Links from one section to another</li><li><span class="sw dsm-feedback"></span>Backward: relies on a later section</li>`;

    // Metrics: current vs proposed.
    const cur = sequenceMetrics(s, s.sequence);
    const prop = this.proposal ? sequenceMetrics(s, this.proposal.order) : null;
    const secCur = sectionMatrix(s, s.sequence).feedback;
    const secProp = this.proposal ? sectionMatrix(s, this.proposal.order).feedback : null;
    const q = this.section("Sequence quality", "Matrix");
    const table = h("table", "ks-metrics");
    const head = h("tr");
    head.append(h("th", "", ""), h("th", "", "Current"));
    if (prop) head.append(h("th", "", "Proposed"));
    table.append(head);
    const row = (label: string, tip: string, a: number | string, b?: number | string, lowerIsBetter = true) => {
      const tr = h("tr");
      const th = h("th", "", label);
      th.title = tip;
      tr.append(th, h("td", "", String(a)));
      if (b !== undefined) {
        const td = h("td", "", String(b));
        const na = Number(a), nb = Number(b);
        if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) td.classList.add((nb < na) === lowerIsBetter ? "better" : "worse");
        tr.append(td);
      }
      table.append(tr);
    };
    const fmt = (m: SequenceMetrics) => m.avgGap.toFixed(1);
    row("Average gap", "Mean number of steps between teaching a prerequisite and using it", fmt(cur), prop ? fmt(prop) : undefined);
    row("Longest gap", "The prerequisite taught longest before it's needed", cur.maxGap, prop?.maxGap);
    row("Section switches", "How often the sequence moves to a different section", cur.switches, prop?.switches);
    row("Split sections", "Sections taught in more than one block", cur.splitSections, prop?.splitSections);
    row("Backward section links", "Links where a section relies on a section taught later", secCur, secProp ?? undefined);
    row("Minimum stages", "The longest chain of prerequisites: no order can use fewer steps of depth", cur.stages, prop ? prop.stages : undefined);
    q.append(table);
    const worst = (prop ?? cur).maxGapEdge;
    if (worst) {
      const lab = (id: string) => s.items.find((i) => i.id === id)?.label ?? id;
      q.append(h("p", "ks-help", `Longest gap${prop ? " (proposed)" : ""}: "${lab(worst.from)}" is taught ${(prop ?? cur).maxGap} steps before "${lab(worst.to)}" uses it.`));
    }

    // Optimizer.
    const opt = this.section("Optimize the sequence", "Optimize");
    opt.append(h("p", "ks-help", "Finds a teaching order that respects every prerequisite and scores better for the goal you choose. Nothing changes until you apply it."));
    const list = h("div", "ks-goal-list");
    for (const g of Object.keys(GOALS) as Goal[]) {
      const b = h("button", "ks-goal" + (this.proposal?.goal === g ? " active" : ""));
      b.append(h("strong", "", GOALS[g].label), h("span", "", GOALS[g].help));
      b.addEventListener("click", () => this.optimize(g));
      list.append(b);
    }
    opt.append(list);
    if (this.proposal) {
      const moved = this.proposal.order.filter((id, i) => s.sequence[i] !== id).length;
      opt.append(h("p", "ks-note", `Previewing "${GOALS[this.proposal.goal].label}": ${moved} of ${s.sequence.length} positions change. The matrix shows the proposed order.`));
      const r = h("div", "ks-row");
      const re = h("label", "ks-inline ks-apply-opt");
      const reBox = h("input");
      reBox.type = "checkbox";
      reBox.checked = this.ctx.storage.get<boolean>("applyRearranges", true);
      reBox.addEventListener("change", () => this.ctx.storage.set("applyRearranges", reBox.checked));
      re.append(reBox, h("span", "", "Also rearrange the map to follow the new order"));
      opt.append(re);
      const apply = h("button", "wb-button primary", "Apply to instruction sequence");
      apply.addEventListener("click", () => this.applyProposal());
      const discard = h("button", "wb-button", "Discard");
      discard.addEventListener("click", () => {
        this.proposal = null;
        this.refresh();
      });
      r.append(apply, discard);
      opt.append(r);
    }

    // Session roadmap.
    const order = this.proposal?.order ?? s.sequence;
    const size = this.ctx.storage.get<number>("sessionSize", 6);
    const breakAt = this.ctx.storage.get<boolean>("sessionBreakAtSections", true);
    const sess = this.section(`Session roadmap${this.proposal ? " (proposed order)" : ""}`, "Sessions");
    const controls = h("div", "ks-session-controls");
    const sizeLabel = h("label", "ks-inline");
    const sizeInput = h("input", "wb-input");
    sizeInput.type = "number";
    sizeInput.min = "1";
    sizeInput.max = "50";
    sizeInput.value = String(size);
    sizeInput.addEventListener("change", () => {
      this.ctx.storage.set("sessionSize", Math.max(1, Math.min(50, Number(sizeInput.value) || 6)));
      this.renderInspector();
    });
    sizeLabel.append(h("span", "", "Concepts per session"), sizeInput);
    const breakLabel = h("label", "ks-inline");
    const cb = h("input");
    cb.type = "checkbox";
    cb.checked = breakAt;
    cb.addEventListener("change", () => {
      this.ctx.storage.set("sessionBreakAtSections", cb.checked);
      this.renderInspector();
    });
    breakLabel.append(cb, h("span", "", "New session at each section"));
    controls.append(sizeLabel, breakLabel);
    sess.append(controls);
    const sessions = planSessions(s, order, size, breakAt);
    const labelOf = (id: string) => s.items.find((i) => i.id === id)?.label ?? id;
    const groupOf = (id: string) => s.groups?.find((g) => g.id === s.items.find((i) => i.id === id)?.group)?.label;
    const ol = h("ol", "ks-sessions");
    sessions.forEach((se) => {
      const li = h("li");
      const sections = [...new Set(se.items.map(groupOf).filter(Boolean))];
      li.append(h("strong", "", `${se.items.length} concept${se.items.length === 1 ? "" : "s"}${sections.length ? ` · ${sections.join(", ")}` : ""}`));
      li.append(h("span", "", se.items.map((id) => labelOf(id) + (isDigression(s.items.find((i) => i.id === id)) ? " (optional)" : "")).join(" → ")));
      ol.append(li);
    });
    sess.append(ol);
    const copy = h("button", "wb-button", "Copy roadmap…");
    copy.addEventListener("click", () => {
      const md = [
        `# Roadmap: ${s.title}`,
        "",
        `${sessions.length} sessions, up to ${size} concepts each${breakAt ? ", starting a new session at each section" : ""}.`,
        "",
        ...sessions.flatMap((se, i) => {
          const sections = [...new Set(se.items.map(groupOf).filter(Boolean))];
          return [`## Session ${i + 1}${sections.length ? `: ${sections.join(", ")}` : ""}`, "", ...se.items.map((id) => `- ${labelOf(id)}${isDigression(s.items.find((x) => x.id === id)) ? " (optional digression)" : ""}`), ""];
        }),
      ].join("\n");
      void this.ctx.shell.shareText({ title: "Copy session roadmap", text: md, filename: `${s.title || "roadmap"} - roadmap.md`, mimeType: "text/markdown" });
    });
    sess.append(copy);
  }

  // ------------------------------------------------------------ glossary

  openGlossary(termId?: string): void {
    this.setMode("glossary");
    if (termId) requestAnimationFrame(() => this.glossary.focusEntry(termId));
  }

  /** Add the text selected in a concept's notes as a glossary term. */
  async defineSelection(): Promise<void> {
    const term = this.notesSelection.replace(/\s+/g, " ").trim();
    if (!term) {
      this.ctx.shell.notify("Select a word or phrase in the notes first.");
      return;
    }
    const existing = this.space.glossary?.find((g) => g.term.toLowerCase() === term.toLowerCase() || g.aliases?.some((a) => a.toLowerCase() === term.toLowerCase()));
    if (existing) {
      this.openGlossary(existing.id);
      this.ctx.shell.notify(`"${existing.term}" is already in the glossary.`);
      return;
    }
    const definition = await this.ctx.shell.prompt({
      title: `Define "${term}"`,
      placeholder: "Definition shown on hover in Present mode",
      validate: (v) => (v.trim() ? null : "Enter a definition (you can refine it later in Glossary mode)."),
    });
    if (definition == null) return;
    this.snapshot();
    mergeGlossary(this.space, [{ term, definition: definition.trim() }]);
    this.commit({ structural: false });
    this.ctx.shell.notify(`Added "${term}" to the glossary.`);
  }

  private renderGlossaryPanel(): void {
    const s = this.space;
    const list = s.glossary ?? [];
    const usage = glossaryUsage(s);
    const issues = list.map((e) => entryIssues(s, e, usage));
    const count = (label: string) => issues.filter((i) => i.includes(label)).length;

    const sum = this.section("Glossary", "Terms");
    sum.append(h("p", "ks-help", "Terms defined here are underlined in Present mode wherever they appear in concept notes; hovering, tapping or tabbing to one shows its definition. Only the first mention on each slide is marked."));
    const dl = h("dl", "ks-stats");
    const add = (k: string, v: number) => dl.append(h("dt", "", k), h("dd", "", String(v)));
    add("Terms", list.length);
    add("Missing definition", count("No definition"));
    add("Not used in any notes", count("Not used in any notes"));
    add("Duplicates", count("Duplicate term"));
    sum.append(dl);
    const rules = h("details", "ks-details");
    rules.append(h("summary", "", "How terms are matched"));
    rules.append(h("ul", "ks-tips"));
    rules.lastElementChild!.innerHTML = `
      <li>Whole words only: "plasmin" doesn't match inside "plasminogen".</li>
      <li>Case is ignored, except for abbreviations with two or more capitals (INR, vWF), which match exactly.</li>
      <li>Use <em>Also matches</em> for other forms: an abbreviation, an expansion or a plural.</li>
      <li>Longer terms win: "prothrombin time" is matched before "prothrombin".</li>`;
    sum.append(rules);

    // Build the whole glossary with AI.
    const gen = this.section(list.length ? "Find more terms with AI" : "Generate the glossary with AI", "AI");
    gen.append(h("p", "ks-help", list.length
      ? "Copies a prompt with all of this map's concept names and notes. Any AI model finds the technical terms and abbreviations not yet defined and returns them as JSON. Paste the reply into Bulk add below."
      : "Copies a prompt with all of this map's concept names and notes. Any AI model finds the technical terms and abbreviations and defines them. Paste the reply into Bulk add below."));
    const genBtn = h("button", "wb-button" + (list.length ? "" : " primary"), list.length ? "Copy prompt to find more terms…" : "Copy prompt to generate the glossary…");
    genBtn.addEventListener("click", () => void this.ctx.shell.shareText({
      title: "Copy AI prompt to build the glossary",
      message: "Paste it into any AI chat, then paste the JSON it returns into Bulk add (Glossary mode, side panel).",
      text: glossaryBuildPrompt(s),
      filename: `${s.title || "glossary"} - glossary build prompt.txt`,
    }));
    gen.append(genBtn);

    // Suggestions.
    const suggestions = suggestTerms(s);
    const sug = this.section(`Suggested terms (${suggestions.length})`, "Suggested");
    sug.append(h("p", "ks-help", "Abbreviations and technical-looking words used in your notes that aren't in the glossary yet."));
    if (suggestions.length) {
      const chips = h("div", "ks-chips");
      for (const t of suggestions) {
        const c = h("button", "ks-chip ks-suggest", `+ ${t.term}`);
        c.title = `Used ${t.count}×: "${t.example}"`;
        c.addEventListener("click", () => this.glossary.addEntry(t.term));
        chips.append(c);
      }
      sug.append(chips);
    } else {
      sug.append(h("p", "ks-help", "No suggestions right now."));
    }

    // AI help.
    const undefinedTerms = list.filter((e) => e.term.trim() && !e.definition.trim()).map((e) => {
      const it = s.items.find((i) => (usage.get(e.id) ?? []).includes(i.id));
      return { term: e.term, example: (it?.notes.split("\n").find((l) => l.toLowerCase().includes(e.term.toLowerCase())) ?? it?.label ?? "").slice(0, 120) };
    });
    const toDefine = [...undefinedTerms, ...suggestions.map((t) => ({ term: t.term, example: t.example }))];
    const ai = this.section("Define terms with AI", "AI");
    ai.append(h("p", "ks-help", `Copies a prompt asking any AI model to define ${toDefine.length ? `${toDefine.length} term${toDefine.length === 1 ? "" : "s"} (undefined entries and suggestions)` : "terms"}. Paste its reply into Bulk add below.`));
    const aiBtn = h("button", "wb-button", "Copy AI prompt…");
    aiBtn.disabled = !toDefine.length;
    aiBtn.addEventListener("click", () => void this.ctx.shell.shareText({
      title: "Copy AI prompt for glossary definitions",
      message: "Paste it into any AI chat, then paste the JSON it returns into Bulk add.",
      text: glossaryAIPrompt(s, toDefine),
      filename: `${s.title || "glossary"} - glossary prompt.txt`,
    }));
    ai.append(aiBtn);

    // Bulk add.
    const bulk = this.section("Bulk add", "Add");
    bulk.append(h("p", "ks-help", "Paste one term per line (\"Term: definition\", \"Term - definition\" or tab-separated), or a JSON list of { term, definition, aliases }. Existing terms are updated."));
    const ta = h("textarea", "wb-input ks-bulk");
    ta.rows = 6;
    ta.placeholder = "INR: International normalized ratio, a standardized PT result\nTFPI - Tissue factor pathway inhibitor";
    const bulkBtn = h("button", "wb-button primary", "Add to glossary");
    bulkBtn.addEventListener("click", () => {
      const { entries, skipped } = parseGlossaryText(ta.value);
      if (!entries.length) {
        this.ctx.shell.notify("Nothing to add: no \"term: definition\" lines or JSON entries found.", "error");
        return;
      }
      this.snapshot();
      const { added, updated } = mergeGlossary(s, entries);
      this.commit({ structural: false });
      // Terms that don't appear anywhere won't be underlined; say so (they're also flagged in the table).
      const used = glossaryUsage(s);
      const unused = entries.map((e) => s.glossary?.find((g) => g.term.toLowerCase() === e.term.toLowerCase())).filter((g) => g && !(used.get(g.id) ?? []).length);
      for (const g of unused) this.ctx.shell.log(`Glossary: "${g!.term}" doesn't appear word-for-word in any concept, so it won't be underlined. Fix the wording or add an alias.`);
      for (const line of skipped) this.ctx.shell.log(`Glossary bulk add skipped: ${line}`);
      this.ctx.shell.notify(`Glossary: ${added} added, ${updated} updated${skipped.length ? `, ${skipped.length} line${skipped.length === 1 ? "" : "s"} skipped` : ""}${unused.length ? `, ${unused.length} not found in the text` : ""}${skipped.length || unused.length ? " (see Output)" : ""}.`);
      ta.value = "";
    });
    bulk.append(ta, bulkBtn);

    // Export.
    const ex = this.section("Export", "Export");
    const exBtn = h("button", "wb-button", "Copy glossary…");
    exBtn.disabled = !list.length;
    exBtn.addEventListener("click", () => {
      const md = [`# Glossary: ${s.title}`, "", ...[...list].sort((a, b) => a.term.localeCompare(b.term)).map((g) => `- **${g.term}**${g.aliases?.length ? ` (${g.aliases.join(", ")})` : ""}: ${g.definition}`)].join("\n");
      void this.ctx.shell.shareText({ title: "Copy glossary", text: md, filename: `${s.title || "glossary"} - glossary.md`, mimeType: "text/markdown" });
    });
    ex.append(exBtn, h("p", "ks-help", "The glossary is also saved inside the knowledge space's JSON export and the Export for AI package."));
  }

  setMode(mode: Mode): void {
    if (mode !== "matrix") this.proposal = null;
    if (this.mode === "storyboard" && mode !== "storyboard") this.storyboard.stopSpeaking();
    this.mode = mode;
    this.host.dataset.mode = mode;
    for (const [m, b] of Object.entries(this.modeButtons)) {
      b.classList.toggle("active", m === mode);
      b.setAttribute("aria-pressed", String(m === mode));
    }
    this.refresh();
  }

  select(sel: CanvasSelection): void {
    if (this.mode !== "design") return;
    this.selection = sel;
    this.refresh();
  }

  addItem(x?: number, y?: number, kind: "core" | "digression" = "core"): void {
    if (this.mode !== "design") this.setMode("design");
    this.snapshot();
    // A new digression hangs off the selected concept, if any.
    const anchor = kind === "digression" && this.selection.kind === "item"
      ? this.space.items.find((i) => i.id === (this.selection as { id: string }).id)
      : undefined;
    const c = x !== undefined ? { x, y: y! } : anchor ? { x: anchor.x + 60, y: anchor.y + 110 } : this.canvas.centre();
    const n = this.space.items.length + 1;
    const item = {
      id: uid(),
      label: kind === "digression" ? `Digression ${n}` : `Concept ${n}`,
      notes: "",
      x: Math.round(anchor ? c.x : c.x - 50),
      y: Math.round(anchor ? c.y : c.y - 22),
      ...(kind === "digression" ? { kind } : {}),
      // A digression joins the group of the concept it extends.
      ...(anchor?.group ? { group: anchor.group } : {}),
    };
    this.space.items.push(item);
    if (anchor) this.space.edges.push({ from: anchor.id, to: item.id });
    this.selection = { kind: "item", id: item.id };
    this.inspectorTabs.set("design:item", "Concept");
    this.commit();
    requestAnimationFrame(() => {
      const input = this.inspector.querySelector<HTMLInputElement>(".ks-label-input");
      input?.focus();
      input?.select();
    });
  }

  deleteSelection(): void {
    const s = this.selection;
    if (s.kind === "item") this.deleteItem(s.id);
    else if (s.kind === "items") this.deleteItems(s.ids);
    else if (s.kind === "edge") this.deleteEdge(s.from, s.to);
    else if (s.kind === "group") this.ungroup(s.id);
  }

  private deleteItem(id: string): void {
    this.snapshot();
    this.space.items = this.space.items.filter((i) => i.id !== id);
    this.space.edges = this.space.edges.filter((e) => e.from !== id && e.to !== id);
    this.mastered.delete(id);
    tidyGroups(this.space);
    this.selection = { kind: "none" };
    this.commit();
  }

  private deleteEdge(from: string, to: string): void {
    this.snapshot();
    this.space.edges = this.space.edges.filter((e) => !(e.from === from && e.to === to));
    this.selection = { kind: "none" };
    this.commit();
  }

  connect(from: string, to: string): void {
    const problem = edgeProblem(this.space, from, to);
    if (problem) {
      this.ctx.shell.notify(problem, "error");
      return;
    }
    this.snapshot();
    this.space.edges.push({ from, to });
    // Keep mastered set a valid state after the structure changes.
    this.mastered = closeDown(this.space, this.mastered);
    this.commit();
    if (redundantEdges(this.space).some((e) => e.from === from && e.to === to)) {
      this.ctx.shell.notify("That link is already implied by another path, so it's drawn dashed.");
    }
  }

  autoLayout(): void {
    this.snapshot();
    autoLayout(this.space, { size: boxSize });
    this.commit({ structural: false });
    requestAnimationFrame(() => this.canvas.fit());
  }

  removeRedundant(): void {
    const red = new Set(redundantEdges(this.space).map((e) => edgeKey(e.from, e.to)));
    if (red.size === 0) {
      this.ctx.shell.notify("There are no redundant links.");
      return;
    }
    this.snapshot();
    this.space.edges = this.space.edges.filter((e) => !red.has(edgeKey(e.from, e.to)));
    this.validateSelection();
    this.commit();
    this.ctx.shell.notify(`Removed ${red.size} redundant link${red.size === 1 ? "" : "s"}.`);
  }

  private toggleMastered(id: string): void {
    this.mastered = this.mastered.has(id)
      ? removeWithDependents(this.space, this.mastered, id)
      : closeDown(this.space, [...this.mastered, id]);
    this.refresh();
  }

  private setKind(id: string, kind: "core" | "digression"): void {
    const item = this.space.items.find((i) => i.id === id);
    if (!item || (kind === "digression") === isDigression(item)) return;
    if (kind === "digression") {
      const problem = digressionProblem(this.space, id);
      if (problem) return this.ctx.shell.notify(problem, "error");
    } else {
      const byId = new Map(this.space.items.map((i) => [i.id, i]));
      const optionalPrereqs = this.space.edges.filter((e) => e.to === id && isDigression(byId.get(e.from))).map((e) => byId.get(e.from)!.label);
      if (optionalPrereqs.length) {
        return this.ctx.shell.notify(`This builds on digressions (${optionalPrereqs.join(", ")}). Make those core first, or remove the links.`, "error");
      }
    }
    this.snapshot();
    if (kind === "digression") item.kind = "digression";
    else delete item.kind;
    this.commit();
  }

  private moveInSequence(i: number, dir: -1 | 1): void {
    const seq = [...this.space.sequence];
    const a = dir === -1 ? i - 1 : i;
    if (!canSwap(this.space, seq, a)) return;
    this.snapshot();
    [seq[a], seq[a + 1]] = [seq[a + 1], seq[a]];
    this.space.sequence = normalizeSequence(this.space, seq);
    this.commit({ structural: false });
  }

  present(): void {
    if (this.space.items.length === 0) {
      this.ctx.shell.notify("Add some concepts before presenting.");
      return;
    }
    this.store.flush();
    this.presenter = new Presenter(this.host, this.space, () => (this.presenter = null), {
      get: (key, fallback) => this.ctx.storage.get(key, fallback),
      set: (key, value) => this.ctx.storage.set(key, value),
    });
    this.presenter.start();
  }

  private updatePlayButton(): void {
    this.playBtn.hidden = !this.space.presentation?.scenes.length;
  }

  /** Make an MP4 of the whole presentation (Storyboard's side panel offers parts of it). */
  makeVideo(): void {
    if (!this.space.presentation?.scenes.length) {
      this.ctx.shell.notify("This map has no presentation yet. Generate a draft in Storyboard (Alt+S) first.");
      return;
    }
    this.store.flush();
    if (this.mode !== "storyboard") this.setMode("storyboard");
    void this.storyboard.makeVideo("all");
  }

  /** Play the presentation's scenes full screen, from a scene or the start. */
  playPresentation(fromSceneId?: string): void {
    if (!this.space.presentation?.scenes.length) {
      this.ctx.shell.notify("This map has no presentation yet. Generate a draft in Storyboard (Alt+S) first.");
      return;
    }
    this.storyboard.stopSpeaking();
    this.store.flush();
    this.player = new ScenePlayer(this.host, this.space, () => (this.player = null), {
      get: (key, fallback) => this.ctx.storage.get(key, fallback),
      set: (key, value) => this.ctx.storage.set(key, value),
    }, fromSceneId);
    this.player.start();
  }

  // ------------------------------------------------------------ inspector

  private renderInspector(): void {
    const scroll = this.inspector.scrollTop;
    this.inspector.replaceChildren();
    if (this.mode === "explore") this.renderExplore();
    else if (this.mode === "practice") this.renderPracticePanel();
    else if (this.mode === "matrix") this.renderMatrixPanel();
    else if (this.mode === "glossary") this.renderGlossaryPanel();
    else if (this.mode === "storyboard") this.storyboard.renderPanel((t, tab) => this.section(t, tab));
    else if (this.selection.kind === "item") this.renderItem(this.selection.id);
    else if (this.selection.kind === "items") this.renderMulti(this.selection.ids);
    else if (this.selection.kind === "group") this.renderGroup(this.selection.id);
    else if (this.selection.kind === "edge") this.renderEdge(this.selection.from, this.selection.to);
    else this.renderOverview();
    this.tabify();
    this.inspector.scrollTop = scroll;
  }

  /** A side-panel section. Sections are grouped into tabs by `tab` (see tabify). */
  private section(title: string, tab = title): HTMLElement {
    const s = h("section", "ks-section");
    s.dataset.tab = tab;
    if (title) s.append(h("h3", "", title));
    this.inspector.append(s);
    return s;
  }

  /** The tab chosen in each kind of side panel (mode, and in Design what's selected), for this session. */
  private inspectorTabs = new Map<string, string>();

  /**
   * Turn the side panel's sections into tabs when they fall into two or more groups: a tab strip at
   * the top, and only the chosen tab's sections shown. The choice is kept per kind of panel.
   */
  private tabify(): void {
    const key = this.mode === "design" ? `design:${this.selection.kind}` : this.mode;
    const secs = [...this.inspector.querySelectorAll<HTMLElement>(":scope > .ks-section")];
    const seen = [...new Set(secs.map((s) => s.dataset.tab ?? ""))];
    if (seen.length < 2) return;
    // A steady order (the panels build some sections out of order); unknown tabs keep theirs, after.
    const rank = (t: string) => (TAB_ORDER.includes(t) ? TAB_ORDER.indexOf(t) : TAB_ORDER.length + seen.indexOf(t));
    const tabs = [...seen].sort((a, b) => rank(a) - rank(b));
    let active = this.inspectorTabs.get(key);
    if (!active || !tabs.includes(active)) active = tabs[0];
    const strip = h("div", "ks-insp-tabs");
    strip.setAttribute("role", "tablist");
    strip.setAttribute("aria-label", "Side panel sections");
    const buttons: HTMLButtonElement[] = [];
    const show = (t: string, focus = false) => {
      this.inspectorTabs.set(key, t);
      for (const s of secs) s.hidden = s.dataset.tab !== t;
      for (const b of buttons) {
        const on = b.dataset.tab === t;
        b.classList.toggle("active", on);
        b.setAttribute("aria-selected", String(on));
        b.tabIndex = on ? 0 : -1;
        if (on && focus) b.focus();
      }
    };
    tabs.forEach((t, i) => {
      const b = h("button", "ks-insp-tab", t);
      b.type = "button";
      b.dataset.tab = t;
      b.setAttribute("role", "tab");
      b.addEventListener("click", () => {
        show(t);
        this.inspector.scrollTop = 0;
      });
      b.addEventListener("keydown", (e) => {
        const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
        if (!d) return;
        e.preventDefault();
        show(tabs[(i + d + tabs.length) % tabs.length], true);
      });
      buttons.push(b);
      strip.append(b);
    });
    this.inspector.prepend(strip);
    show(active);
  }

  /** Show the side-panel tab holding a section (when a command needs it on screen). */
  showInspectorTab(tab: string): void {
    const key = this.mode === "design" ? `design:${this.selection.kind}` : this.mode;
    this.inspectorTabs.set(key, tab);
    this.renderInspector();
  }

  private label(id: string): string {
    return this.space.items.find((i) => i.id === id)?.label || "Untitled";
  }

  /** A text field bound to a property. Takes one undo snapshot per editing session. */
  private field(
    labelText: string,
    value: string,
    onInput: (v: string) => void,
    opts: { multiline?: boolean; className?: string; placeholder?: string; rows?: number } = {},
  ): HTMLElement {
    const wrap = h("label", "ks-field");
    wrap.append(h("span", "ks-field-label", labelText));
    const input = opts.multiline ? h("textarea") : h("input");
    input.className = "wb-input " + (opts.className ?? "");
    input.value = value;
    if (opts.placeholder) input.placeholder = opts.placeholder;
    if (input instanceof HTMLTextAreaElement) input.rows = opts.rows ?? 7;
    input.addEventListener("focus", () => (this.textSnapshotTaken = false));
    input.addEventListener("input", () => {
      if (!this.textSnapshotTaken) {
        this.snapshot();
        this.textSnapshotTaken = true;
      }
      onInput(input.value);
    });
    if (!opts.multiline) {
      input.addEventListener("keydown", (e) => {
        if ((e as KeyboardEvent).key === "Enter") {
          e.preventDefault();
          this.canvas.focus();
        }
      });
    }
    wrap.append(input);
    return wrap;
  }

  private chip(id: string, onRemove?: () => void): HTMLElement {
    const c = h("span", "ks-chip");
    const name = h("button", "ks-chip-name", this.label(id));
    name.title = "Select";
    name.addEventListener("click", () => this.select({ kind: "item", id }));
    c.append(name);
    if (onRemove) {
      const x = h("button", "ks-chip-x");
      x.title = "Remove link";
      x.setAttribute("aria-label", `Remove link to ${this.label(id)}`);
      x.append(iconEl(icons.close));
      x.addEventListener("click", onRemove);
      c.append(x);
    }
    return c;
  }

  private renderOverview(): void {
    const s = this.space;
    const about = this.section("Knowledge space", "Map");
    about.append(
      this.field("Title", s.title, (v) => {
        s.title = v;
        this.tab.title = v || "Untitled";
        this.store.save(s, { notify: true });
      }),
      this.field("Description", s.description, (v) => {
        s.description = v;
        this.store.save(s);
      }, { multiline: true, placeholder: "What is this map for? Shown on the title slide." }),
      this.field("Organizing rationale", s.rationale ?? "", (v) => {
        if (v.trim()) s.rationale = v;
        else delete s.rationale;
        this.store.save(s);
      }, { multiline: true, rows: 4, placeholder: "The principle behind the sections and their order, e.g. structure before function, or simple to complex. Shown on the overview slide." }),
    );

    const stats = this.stats();
    const sum = this.section("Structure", "Map");
    const dl = h("dl", "ks-stats");
    const add = (k: string, v: string, tip: string) => {
      const dt = h("dt", "", k);
      dt.title = tip;
      dl.append(dt, h("dd", "", v));
    };
    const nDig = s.items.filter(isDigression).length;
    add("Core concepts", String(s.items.length - nDig), "Concepts a learner must master to reach the goal");
    add("Digressions", String(nDig), "Optional enrichment: outside the goal, never required by a core concept");
    add("Prerequisite links", String(s.edges.length), "Pairs where one item must come before another");
    add("Knowledge states", stats.capped ? `${stats.states.toLocaleString()}+` : stats.states.toLocaleString(), "Combinations of mastered core concepts that respect every prerequisite (digressions excluded)");
    add("Learning paths", stats.paths === null ? "too many to count" : formatBig(stats.paths), "Different orders in which a learner could master every core concept");
    sum.append(dl);
    const red = redundantEdges(s);
    if (red.length) {
      const warn = h("div", "ks-note");
      warn.append(
        h("span", "", `${red.length} link${red.length === 1 ? " is" : "s are"} implied by other paths (dashed). `),
      );
      const btn = h("button", "ks-link-btn", "Remove them");
      btn.addEventListener("click", () => this.removeRedundant());
      warn.append(btn);
      sum.append(warn);
    }

    const grpSec = this.section("Groups", "Sections");
    const groups = orderedGroups(s);
    if (groups.length) {
      const list = h("ul", "ks-group-list");
      for (const g of groups) {
        const count = s.items.filter((i) => i.group === g.id).length;
        const li = h("li");
        const fold = h("button", "wb-icon-btn ks-fold-btn", g.collapsed ? "▸" : "▾");
        fold.title = g.collapsed ? "Unfold" : "Fold";
        fold.setAttribute("aria-label", `${g.collapsed ? "Unfold" : "Fold"} ${g.label}`);
        fold.addEventListener("click", () => this.toggleFold(g.id));
        const name = h("button", "ks-seq-name", g.label);
        name.addEventListener("click", () => this.select({ kind: "group", id: g.id }));
        li.append(fold, name, h("span", "ks-count", String(count)));
        list.append(li);
      }
      const row = h("div", "ks-row");
      const fa = h("button", "wb-button", "Fold all");
      fa.addEventListener("click", () => this.foldAll(true));
      const ua = h("button", "wb-button", "Unfold all");
      ua.addEventListener("click", () => this.foldAll(false));
      row.append(fa, ua);
      grpSec.append(list, row);
      const gaps = rationaleGaps(s);
      const missing: string[] = [];
      if (gaps.overall) missing.push("the organizing rationale (above)");
      if (gaps.groupsNoWhy.length) missing.push(`${gaps.groupsNoWhy.length} section${gaps.groupsNoWhy.length === 1 ? "" : "s"} without "why together"`);
      if (gaps.groupsNoPlace.length) missing.push(`${gaps.groupsNoPlace.length} section${gaps.groupsNoPlace.length === 1 ? "" : "s"} without "why here"`);
      if (gaps.itemsNoPlace.length) missing.push(`${gaps.itemsNoPlace.length} concept${gaps.itemsNoPlace.length === 1 ? "" : "s"} without "why here"`);
      if (missing.length) {
        const warn = h("div", "ks-note ks-rationale-gaps");
        warn.append(h("span", "", `Pedagogical rationale missing: ${missing.join("; ")}. `));
        const first = gaps.groupsNoWhy[0] ?? gaps.groupsNoPlace[0];
        const firstItem = s.sequence.map((id) => gaps.itemsNoPlace.find((i) => i.id === id)).find(Boolean);
        if (first || firstItem) {
          const btn = h("button", "ks-link-btn", "Write the next one");
          btn.addEventListener("click", () => this.select(first ? { kind: "group", id: first.id } : { kind: "item", id: firstItem!.id }));
          warn.append(btn);
        }
        grpSec.append(warn);
      }
    } else {
      grpSec.append(h("p", "ks-help", "Group concepts into sections to structure the map and fold them away. Shift+click several concepts, then choose Group."));
    }

    this.renderChallengeOverview();
    this.renderPresentationOverview();

    const seqSec = this.section("Instruction sequence", "Sequence");
    seqSec.append(h("p", "ks-help", "The order Present mode teaches in. Every step comes after its prerequisites. Digressions (italic) are optional."));
    const ol = h("ol", "ks-seq-list");
    s.sequence.forEach((id, i) => {
      const li = h("li", isDigression(s.items.find((it) => it.id === id)) ? "digression" : "");
      const name = h("button", "ks-seq-name", this.label(id));
      name.addEventListener("click", () => this.select({ kind: "item", id }));
      const up = h("button", "wb-icon-btn ks-seq-move");
      up.innerHTML = "↑";
      up.title = "Move earlier";
      up.disabled = !canSwap(s, s.sequence, i - 1);
      up.addEventListener("click", () => this.moveInSequence(i, -1));
      const down = h("button", "wb-icon-btn ks-seq-move");
      down.innerHTML = "↓";
      down.title = "Move later";
      down.disabled = !canSwap(s, s.sequence, i);
      down.addEventListener("click", () => this.moveInSequence(i, 1));
      li.append(name, up, down);
      ol.append(li);
    });
    if (s.sequence.length === 0) ol.append(h("li", "ks-help", "No concepts yet."));
    seqSec.append(ol);

    const tips = this.section("How to edit", "Map");
    tips.append(h("ul", "ks-tips"));
    tips.lastElementChild!.innerHTML = `
      <li>Double-click the canvas to add a concept.</li>
      <li>Select a concept and click <em>Add digression</em> to attach optional enrichment to it.</li>
      <li>Shift+click several concepts, then group them. Fold a group with its ▾ button.</li>
      <li>Drag from the dot on a concept's right edge to a concept that <em>requires</em> it.</li>
      <li>Click a concept or link to edit it; press Delete to remove it.</li>
      <li>Drag the background to pan; scroll to zoom.</li>`;
  }

  private renderItem(id: string): void {
    const item = this.space.items.find((i) => i.id === id);
    if (!item) return this.renderOverview();
    const rel = new Relations(this.space);
    const sec = this.section("Concept", "Concept");
    sec.append(
      this.field("Name", item.label, (v) => {
        item.label = v;
        this.store.save(this.space);
        this.canvas.render();
      }, { className: "ks-label-input" }),
      this.field("Notes", item.notes, (v) => {
        item.notes = v;
        this.store.save(this.space);
        renderTerms();
      }, { multiline: true, placeholder: "What should a learner know or be able to do? Shown on this concept's slide.\n\nStart lines with - for bullets." }),
    );
    // Glossary terms found in this concept, and a quick way to define more.
    const notesArea = sec.querySelector<HTMLTextAreaElement>("textarea");
    const trackSelection = () => {
      if (!notesArea) return;
      const sel = notesArea.value.slice(notesArea.selectionStart, notesArea.selectionEnd).trim();
      if (sel) this.notesSelection = sel;
    };
    notesArea?.addEventListener("select", trackSelection);
    notesArea?.addEventListener("keyup", trackSelection);
    notesArea?.addEventListener("mouseup", trackSelection);
    this.notesSelection = "";
    const termsWrap = h("div", "ks-field ks-notes-terms");
    const renderTerms = () => {
      const matcher = new GlossaryMatcher(this.space.glossary);
      const ids = matcher.idsIn(`${item.label}\n${item.notes}`);
      termsWrap.replaceChildren(h("span", "ks-field-label", "Glossary terms in these notes"));
      const chips = h("div", "ks-chips");
      for (const g of (this.space.glossary ?? []).filter((x) => ids.has(x.id))) {
        const c = h("button", "ks-chip ks-term-chip", g.term);
        c.title = g.definition || "No definition yet";
        c.addEventListener("click", () => this.openGlossary(g.id));
        chips.append(c);
      }
      if (!ids.size) chips.append(h("span", "ks-help", "None yet."));
      const define = h("button", "wb-button", "Define selected text…");
      define.title = "Select a word or phrase in the notes, then click to add it to the glossary";
      define.addEventListener("mousedown", (e) => e.preventDefault());
      define.addEventListener("click", () => void this.defineSelection());
      termsWrap.append(chips, define);
    };
    renderTerms();
    sec.append(termsWrap);
    sec.append(this.groupPicker([item.id], item.group ?? ""));
    const typeWrap = h("div", "ks-field");
    typeWrap.append(h("span", "ks-field-label", "Type"));
    const seg = h("div", "ks-segmented ks-kind");
    for (const [k, text] of [["core", "Core concept"], ["digression", "Digression"]] as const) {
      const b = h("button", "ks-tool" + ((k === "digression") === isDigression(item) ? " active" : ""), text);
      b.setAttribute("aria-pressed", String((k === "digression") === isDigression(item)));
      b.addEventListener("click", () => this.setKind(id, k));
      seg.append(b);
    }
    typeWrap.append(seg);
    typeWrap.append(h("p", "ks-help", isDigression(item)
      ? "Optional enrichment. Not needed for the goal, so it's left out of states, learning paths and progress."
      : "Needed to reach the goal of the instruction."));
    sec.append(typeWrap);
    const coreSeq = this.space.sequence.filter((sid) => !isDigression(this.space.items.find((i) => i.id === sid)));
    const step = coreSeq.indexOf(id);
    if (step >= 0) sec.append(h("p", "ks-help", `Step ${step + 1} of ${coreSeq.length} in the instruction sequence.`));

    const whySec = this.section("Why it comes here", "Concept");
    const seqPos = this.space.sequence.indexOf(id);
    const prevId = this.space.sequence[seqPos - 1], nextId = this.space.sequence[seqPos + 1];
    whySec.append(
      h("p", "ks-help", [prevId ? `After ${this.label(prevId)}` : "First in the sequence", nextId ? `before ${this.label(nextId)}.` : "and last in the sequence."].join(prevId ? ", " : " ")),
      this.field("Pedagogical rationale", item.placement ?? "", (v) => {
        if (v.trim()) item.placement = v;
        else delete item.placement;
        this.store.save(this.space);
      }, { multiline: true, rows: 3, placeholder: "Why learners are ready for this now, and what it sets up. Shown on this concept's slide." }),
    );

    this.renderChallenges(item);

    const req = this.section("Requires (prerequisites)", "Links");
    const prereqs = rel.prereqs.get(id) ?? [];
    const chips = h("div", "ks-chips");
    for (const p of prereqs) chips.append(this.chip(p, () => this.deleteEdge(p, id)));
    if (!prereqs.length) chips.append(h("span", "ks-help", "None: this can be learned first."));
    req.append(chips);
    const descendants = rel.descendants(id);
    const candidates = this.space.items.filter((i) => i.id !== id && !prereqs.includes(i.id) && !descendants.has(i.id));
    if (candidates.length) {
      const select = h("select", "wb-input ks-add-select");
      select.setAttribute("aria-label", "Add a prerequisite");
      select.append(new Option("Add a prerequisite…", ""));
      for (const c of candidates.sort((a, b) => a.label.localeCompare(b.label))) select.append(new Option(c.label, c.id));
      select.addEventListener("change", () => select.value && this.connect(select.value, id));
      req.append(select);
    }

    const by = this.section("Required by", "Links");
    const deps = rel.dependents.get(id) ?? [];
    const depChips = h("div", "ks-chips");
    for (const d of deps) depChips.append(this.chip(d, () => this.deleteEdge(id, d)));
    if (!deps.length) depChips.append(h("span", "ks-help", "Nothing yet."));
    by.append(depChips);
    const allPrereqs = rel.ancestors(id).size;
    if (allPrereqs > prereqs.length) {
      by.append(h("p", "ks-help", `Counting indirect prerequisites, this concept builds on ${allPrereqs} others.`));
    }

    const danger = this.section("", "Concept");
    if (!isDigression(item)) {
      const addDig = h("button", "wb-button", "Add a digression from this concept");
      addDig.addEventListener("click", () => this.addItem(undefined, undefined, "digression"));
      danger.append(addDig, document.createTextNode(" "));
    }
    const del = h("button", "wb-button ks-danger", isDigression(item) ? "Delete digression" : "Delete concept");
    del.addEventListener("click", () => this.deleteItem(id));
    danger.append(del);
  }

  // ------------------------------------------------------------ challenges

  /** A structural change to a concept's challenges: one undo step, then redraw the panel. */
  private editChallenges(item: KsItem, fn: (list: KsChallenge[]) => void): void {
    this.snapshot();
    const list = item.challenges ?? [];
    fn(list);
    if (list.length) item.challenges = list;
    else delete item.challenges;
    this.store.save(this.space);
    this.renderInspector();
  }

  private renderChallenges(item: KsItem): void {
    const list = item.challenges ?? [];
    const sec = this.section(`Challenges (${list.length})`, "Challenges");
    sec.classList.add("ks-challenges-section");
    sec.append(h("p", "ks-help", list.length
      ? "Questions that check a learner has mastered this concept. They follow its slide in Present mode and drive Practice mode."
      : isDigression(item)
        ? "Optional for digressions. Add a question if you want to check this enrichment too."
        : "No challenges yet. Add a question so learners can check they've mastered this concept (in Present and Practice modes)."));
    list.forEach((c, n) => {
      const issues = challengeIssues(c);
      const open = this.openChallenge === c.id;
      const box = h("div", "ks-ch-edit" + (open ? " open" : ""));
      const head = h("div", "ks-ch-head");
      const toggle = h("button", "ks-ch-toggle");
      toggle.setAttribute("aria-expanded", String(open));
      toggle.append(h("span", "ks-ch-caret", open ? "▾" : "▸"), h("span", "ks-ch-num", `${n + 1}.`), h("span", "ks-ch-kind", typeLabel(c.type)), h("span", "ks-ch-preview", c.prompt.trim() || "(no question yet)"));
      toggle.addEventListener("click", () => {
        this.openChallenge = open ? null : c.id;
        this.renderInspector();
      });
      head.append(toggle);
      if (issues.length) {
        const warn = h("span", "ks-ch-issue", "!");
        warn.title = issues.join("; ");
        warn.setAttribute("aria-label", `Problems: ${issues.join("; ")}`);
        head.append(warn);
      }
      const iconBtn = (label: string, text: string, disabled: boolean, fn: () => void) => {
        const b = h("button", "wb-icon-btn ks-ch-btn", text);
        b.title = label;
        b.setAttribute("aria-label", `${label}: challenge ${n + 1}`);
        b.disabled = disabled;
        b.addEventListener("click", fn);
        return b;
      };
      head.append(
        iconBtn("Move up", "↑", n === 0, () => this.editChallenges(item, (l) => l.splice(n - 1, 0, ...l.splice(n, 1)))),
        iconBtn("Move down", "↓", n === list.length - 1, () => this.editChallenges(item, (l) => l.splice(n + 1, 0, ...l.splice(n, 1)))),
        iconBtn("Delete", "×", false, () => this.editChallenges(item, (l) => l.splice(n, 1))),
      );
      box.append(head);
      if (open) box.append(this.challengeEditor(item, c));
      sec.append(box);
    });
    const add = h("div", "ks-row ks-ch-add");
    const select = h("select", "wb-input");
    select.setAttribute("aria-label", "Challenge type");
    for (const t of CHALLENGE_TYPES) select.append(new Option(t.label, t.type));
    const btn = h("button", "wb-button", "Add challenge");
    btn.addEventListener("click", () => {
      const c = newChallenge(select.value as ChallengeType);
      this.openChallenge = c.id;
      this.editChallenges(item, (l) => l.push(c));
      this.inspector.querySelector<HTMLTextAreaElement>(".ks-ch-edit.open textarea")?.focus();
    });
    add.append(select, btn);
    sec.append(add);
  }

  private challengeEditor(item: KsItem, c: KsChallenge): HTMLElement {
    const body = h("div", "ks-ch-body");
    const save = () => this.store.save(this.space);
    const typeRow = h("label", "ks-field");
    typeRow.append(h("span", "ks-field-label", "Type"));
    const type = h("select", "wb-input");
    for (const t of CHALLENGE_TYPES) type.append(new Option(t.label, t.type));
    type.value = c.type;
    type.addEventListener("change", () => this.editChallenges(item, (l) => {
      const i = l.findIndex((x) => x.id === c.id);
      if (i >= 0) l[i] = convertChallenge(l[i], type.value as ChallengeType);
    }));
    typeRow.append(type);
    body.append(typeRow);
    body.append(this.field(c.type === "case" ? "Scenario" : "Scenario (optional)", c.scenario ?? "", (v) => {
      if (v.trim()) c.scenario = v;
      else delete c.scenario;
      save();
    }, { multiline: true, rows: c.type === "case" ? 4 : 2, placeholder: "A short patient situation: age, setting, findings, what's happening now." }));
    body.append(this.field(c.type === "recall" ? "Front (prompt)" : "Question", c.prompt, (v) => {
      c.prompt = v;
      save();
      const pv = this.inspector.querySelector(".ks-ch-edit.open .ks-ch-preview");
      if (pv) pv.textContent = v.trim() || "(no question yet)";
    }, { multiline: true, rows: 2, placeholder: c.type === "recall" ? "What should the learner recall?" : "What should the learner decide or explain?" }));

    if (c.type === "mcq" || c.type === "sata") {
      const multi = c.type === "sata";
      const wrap = h("div", "ks-field");
      wrap.append(h("span", "ks-field-label", multi ? "Options (tick every correct one)" : "Options (choose the correct one)"));
      const opts = c.options ?? (c.options = []);
      opts.forEach((o, i) => {
        const row = h("div", "ks-ch-opt");
        const mark = h("input");
        mark.type = multi ? "checkbox" : "radio";
        mark.name = `ks-ch-${c.id}`;
        mark.checked = !!o.correct;
        mark.title = "Correct answer";
        mark.setAttribute("aria-label", `Option ${i + 1} is correct`);
        mark.addEventListener("change", () => this.editChallenges(item, () => {
          if (multi) {
            if (mark.checked) o.correct = true;
            else delete o.correct;
          } else {
            for (const x of opts) delete x.correct;
            o.correct = true;
          }
        }));
        const fields = h("div", "ks-ch-opt-fields");
        fields.append(
          this.field(`Option ${"ABCDEFGHIJ"[i] ?? i + 1}`, o.text, (v) => { o.text = v; save(); }, { placeholder: "Answer choice" }),
          this.field("Why (optional)", o.why ?? "", (v) => {
            if (v.trim()) o.why = v;
            else delete o.why;
            save();
          }, { placeholder: o.correct ? "Why this is right" : "Why this is wrong" }),
        );
        const del = h("button", "wb-icon-btn ks-ch-btn", "×");
        del.title = "Remove option";
        del.setAttribute("aria-label", `Remove option ${i + 1}`);
        del.addEventListener("click", () => this.editChallenges(item, () => opts.splice(i, 1)));
        row.append(mark, fields, del);
        wrap.append(row);
      });
      const addOpt = h("button", "wb-button", "Add option");
      addOpt.disabled = opts.length >= 8;
      addOpt.addEventListener("click", () => this.editChallenges(item, () => opts.push({ text: "" })));
      wrap.append(addOpt);
      body.append(wrap);
    } else {
      body.append(this.field(c.type === "case" ? "Model answer" : "Back (answer)", c.answer ?? "", (v) => {
        c.answer = v;
        save();
      }, { multiline: true, rows: 3, placeholder: c.type === "case" ? "What a strong answer includes: priorities, actions and reasons." : "The answer the learner should recall." }));
    }
    body.append(this.field("Explanation (optional)", c.explanation ?? "", (v) => {
      if (v.trim()) c.explanation = v;
      else delete c.explanation;
      save();
    }, { multiline: true, rows: 2, placeholder: "The teaching point shown after answering." }));
    const issues = challengeIssues(c);
    if (issues.length) body.append(h("p", "ks-note", `To fix: ${issues.join("; ")}.`));
    const pv = h("button", "wb-button", this.previewChallenge === c.id ? "Hide preview" : "Preview as a learner");
    pv.addEventListener("click", () => {
      this.previewChallenge = this.previewChallenge === c.id ? null : c.id;
      this.renderInspector();
    });
    body.append(pv);
    if (this.previewChallenge === c.id) {
      const box = h("div", "ks-ch-preview-card");
      box.append(renderChallenge(c, { matcher: new GlossaryMatcher(this.space.glossary) }));
      body.append(box);
    }
    return body;
  }

  /** Overview: challenge coverage, AI generation and pasting AI results. */
  /** Presentation (scenes) summary, with Generate / Update draft. The Storyboard editor comes later. */
  private renderPresentationOverview(): void {
    const s = this.space;
    const sec = this.section("Presentation", "Presentation");
    const stats = presentationStats(s);
    if (!stats) {
      sec.append(h("p", "ks-help", "Turn this map into scenes with a narration script: one scene per step, the notes as narration, bullets revealed as they're spoken, challenges where Present shows them. It's saved in this map's file."));
      const gen = h("button", "wb-button primary", "Generate draft presentation");
      gen.addEventListener("click", () => this.generatePresentation());
      sec.append(gen);
      return;
    }
    sec.append(h("p", "ks-help", `${stats.scenes} scenes · ${stats.beats} narration beats · about ${formatDuration(stats.ms)} at ${s.presentation?.settings?.wpm ?? 150} words a minute.`));
    if (stats.changed || stats.orphaned) {
      const parts = [];
      if (stats.changed) parts.push(`${stats.changed} scene${stats.changed === 1 ? "'s" : "s'"} content changed since it was built`);
      if (stats.orphaned) parts.push(`${stats.orphaned} scene${stats.orphaned === 1 ? " points" : "s point"} to content that's gone`);
      sec.append(h("div", "ks-note", parts.join("; ") + ". Update the draft to rebuild scenes you haven't edited by hand."));
    }
    const row = h("div", "ks-row");
    const upd = h("button", "wb-button" + (stats.changed ? " primary" : ""), "Update draft");
    upd.title = "Rebuild scenes whose content changed (unless edited by hand) and add scenes for new concepts, sections and challenges. Your order, splits, merges and own scenes are kept.";
    upd.addEventListener("click", () => this.generatePresentation());
    const del = h("button", "wb-button", "Remove…");
    del.title = "Delete this map's presentation (undoable)";
    del.addEventListener("click", () => void this.removePresentation());
    row.append(upd, del);
    sec.append(row);
    // The scene list, read-only for now.
    const statuses = sceneStatuses(s);
    const det = h("details", "ks-details");
    det.append(h("summary", "", `Scenes (${stats.scenes})`));
    const ol = h("ol", "ks-scene-list");
    for (const sc of s.presentation!.scenes) {
      const li = h("li", "ks-scene-row");
      const st = statuses.get(sc.id) ?? "ok";
      li.append(h("span", `ks-scene-kind ks-scene-k-${sc.kind}`, sc.kind), h("span", "ks-scene-title", sceneTitle(s, sc)), h("span", "ks-scene-beats", String(sc.script.length)));
      li.title = `${sc.script.length} beat${sc.script.length === 1 ? "" : "s"}` + (st === "changed" ? " · content changed since built" : st === "orphaned" ? " · its content is gone" : "") + (sc.edited ? " · edited by hand" : "");
      if (st !== "ok") li.append(h("span", `ks-scene-flag ks-scene-${st}`, st));
      ol.append(li);
    }
    det.append(ol);
    sec.append(det);
  }

  toggleSceneList(): void {
    if (this.mode !== "storyboard") this.setMode("storyboard");
    this.storyboard.toggleSceneList();
  }

  /** Generate the presentation draft, or bring it up to date (one undo step). */
  generatePresentation(): void {
    const s = this.space;
    const first = !s.presentation;
    const { presentation, report } = generatePresentation(s);
    if (!first && !report.added && !report.rebuilt) {
      const kept = report.keptEdited ? ` ${report.keptEdited} scene${report.keptEdited === 1 ? " was" : "s were"} edited by hand and left as they are.` : "";
      this.ctx.shell.notify(`The presentation is up to date.${kept}`, "info");
      return;
    }
    this.snapshot();
    s.presentation = presentation;
    this.store.save(s, { notify: true });
    const bits = first
      ? [`${presentation.scenes.length} scenes`]
      : [report.added && `${report.added} added`, report.rebuilt && `${report.rebuilt} rebuilt`, report.keptEdited && `${report.keptEdited} edited by hand left as they are`, report.orphaned && `${report.orphaned} orphaned`].filter(Boolean);
    this.ctx.shell.notify(`${first ? "Presentation draft" : "Presentation updated"}: ${bits.join(", ")}.`, "info");
    if (this.mode === "storyboard") this.storyboard.render();
    this.updatePlayButton();
    this.ctx.shell.log(`${s.title}: presentation ${first ? "generated" : "updated"} (${presentation.scenes.length} scenes; added ${report.added}, rebuilt ${report.rebuilt}, unchanged ${report.unchanged}, edited kept ${report.keptEdited}, orphaned ${report.orphaned}).`);
    this.renderInspector();
  }

  private async removePresentation(): Promise<void> {
    const s = this.space;
    if (!s.presentation) return;
    const choice = await this.ctx.shell.dialog({
      title: "Remove the presentation?",
      message: `This deletes the ${s.presentation.scenes.length} scenes and their narration from "${s.title}". The map's content isn't affected. You can undo this.`,
      buttons: [
        { id: "remove", label: "Remove", primary: true },
        { id: "cancel", label: "Cancel" },
      ],
    });
    if (choice !== "remove") return;
    this.snapshot();
    delete s.presentation;
    this.store.save(s, { notify: true });
    this.updatePlayButton();
    if (this.mode === "storyboard") this.storyboard.render();
    this.renderInspector();
  }

  private renderChallengeOverview(): void {
    const s = this.space;
    const sec = this.section("Challenges", "Challenges");
    const total = s.items.reduce((n, i) => n + (i.challenges?.length ?? 0), 0);
    const missing = itemsWithoutChallenges(s.items);
    const core = s.items.filter((i) => !isDigression(i)).length;
    sec.append(h("p", "ks-help", `${total} challenge${total === 1 ? "" : "s"} · ${core - missing.length} of ${core} core concepts covered.`));
    const broken = s.items.flatMap((i) => (i.challenges ?? []).filter((c) => challengeIssues(c).length).map(() => i));
    if (missing.length || broken.length) {
      const warn = h("div", "ks-note");
      const parts = [];
      if (missing.length) parts.push(`${missing.length} core concept${missing.length === 1 ? " has" : "s have"} no challenges`);
      if (broken.length) parts.push(`${broken.length} challenge${broken.length === 1 ? " needs" : "s need"} fixing`);
      warn.append(h("span", "", parts.join("; ") + ". "));
      const firstMissing = s.sequence.map((id) => missing.find((i) => i.id === id)).find(Boolean) ?? broken[0];
      if (firstMissing) {
        const go = h("button", "ks-link-btn", "Go to the next one");
        go.addEventListener("click", () => this.select({ kind: "item", id: firstMissing.id }));
        warn.append(go);
      }
      sec.append(warn);
    }
    // When Present mode shows the challenges.
    const placeWrap = h("div", "ks-field");
    placeWrap.append(h("span", "ks-field-label", "Show challenges in Present"));
    const seg = h("div", "ks-segmented ks-ch-placement");
    seg.setAttribute("role", "group");
    seg.setAttribute("aria-label", "When to show challenges in Present mode");
    const current = s.challengePlacement ?? "concept";
    const choices: [ChallengePlacement, string, string][] = [
      ["concept", "After each concept", "Right after the concept's slide, while it's fresh"],
      ["section", "After each section", "Gathered into a review at the end of each section, so learners retrieve after a short delay"],
      ["end", "At the end", "One final review of the whole map, before the summary"],
    ];
    for (const [value, text, tip] of choices) {
      const b = h("button", "ks-tool" + (value === current ? " active" : ""), text);
      b.title = tip;
      b.setAttribute("aria-pressed", String(value === current));
      b.addEventListener("click", () => {
        if (value === current) return;
        this.snapshot();
        if (value === "concept") delete s.challengePlacement;
        else s.challengePlacement = value;
        this.store.save(s, { notify: true });
        this.renderInspector();
      });
      seg.append(b);
    }
    placeWrap.append(seg, h("p", "ks-help", choices.find((c) => c[0] === current)![2] + "."));
    sec.append(placeWrap);
    const genRow = h("div", "ks-row");
    const per = h("select", "wb-input");
    per.setAttribute("aria-label", "Challenges per concept");
    for (const n of [1, 2, 3]) per.append(new Option(`${n} per concept`, String(n)));
    per.value = "2";
    const gen = h("button", "wb-button" + (total ? "" : " primary"), missing.length && total ? "Copy prompt for missing challenges…" : "Copy prompt to generate challenges…");
    gen.title = "Copies a prompt with this map's concepts and notes. Paste it into any AI chat, then paste the JSON reply below.";
    gen.addEventListener("click", () => void this.ctx.shell.shareText({
      title: "Copy AI prompt to write challenges",
      message: "Paste it into any AI chat, then paste the JSON it returns into Add challenges from AI (Design side panel, with nothing selected).",
      text: challengeBuildPrompt(s, { perConcept: Number(per.value), onlyMissing: !!total && missing.length > 0 }),
      filename: `${s.title || "map"} - challenges prompt.txt`,
    }));
    genRow.append(per, gen);
    sec.append(genRow);
    const paste = h("details", "ks-details");
    paste.append(h("summary", "", "Add challenges from AI"));
    const area = h("textarea", "wb-input");
    area.rows = 5;
    area.placeholder = '{ "challenges": { "concept-id": [ { "type": "mcq", ... } ] } }';
    area.setAttribute("aria-label", "Challenges JSON from AI");
    const apply = h("button", "wb-button", "Add to concepts");
    apply.addEventListener("click", () => {
      if (!area.value.trim()) return;
      const before = JSON.stringify(s);
      let report;
      try {
        report = mergeChallenges(s, area.value);
      } catch (err) {
        this.ctx.shell.notify(`Couldn't read the challenges: ${(err as Error).message}`, "error");
        return;
      }
      if (!report.added) {
        this.ctx.shell.notify("No challenges were added." + (report.warnings[0] ? ` ${report.warnings[0]}` : ""), "info");
        return;
      }
      this.undoStack.push(before);
      this.redoStack = [];
      this.updateUndoButtons();
      this.store.save(s);
      for (const w of report.warnings) this.ctx.shell.log(`${s.title}: ${w}`);
      this.ctx.shell.notify(`Added ${report.added} challenge${report.added === 1 ? "" : "s"} to ${report.concepts} concept${report.concepts === 1 ? "" : "s"}.${report.warnings.length ? ` ${report.warnings.length} note${report.warnings.length === 1 ? "" : "s"} in Output.` : ""}`, "info");
      this.renderInspector();
    });
    paste.append(area, apply);
    sec.append(paste);
  }

  /** A "Group" dropdown: no group, an existing group, or a new one. */
  private groupPicker(ids: string[], current: string): HTMLElement {
    const wrap = h("label", "ks-field");
    wrap.append(h("span", "ks-field-label", "Group"));
    const select = h("select", "wb-input");
    select.append(new Option("No group", ""));
    for (const g of this.space.groups ?? []) select.append(new Option(g.label, g.id));
    select.append(new Option("New group…", "__new__"));
    select.value = current;
    select.addEventListener("change", () => {
      if (select.value === "__new__") void this.groupSelection(ids);
      else this.setGroup(ids, select.value || null);
    });
    wrap.append(select);
    return wrap;
  }

  private renderMulti(ids: string[]): void {
    const sec = this.section(`${ids.length} concepts selected`, "Selection");
    const chips = h("div", "ks-chips");
    for (const id of ids) chips.append(this.chip(id));
    sec.append(chips, h("p", "ks-help", "Shift+click concepts to add or remove them from the selection."));
    const groups = new Set(ids.map((id) => this.space.items.find((i) => i.id === id)?.group ?? ""));
    sec.append(this.groupPicker(ids, groups.size === 1 ? [...groups][0] : ""));
    const row = h("div", "ks-row");
    const grp = h("button", "wb-button primary", "Group these…");
    grp.addEventListener("click", () => void this.groupSelection(ids));
    const del = h("button", "wb-button ks-danger", `Delete ${ids.length} concepts`);
    del.addEventListener("click", () => this.deleteItems(ids));
    row.append(grp, del);
    sec.append(row);
  }

  private renderGroup(id: string): void {
    const g = this.space.groups?.find((x) => x.id === id);
    if (!g) return this.renderOverview();
    const members = this.space.sequence.filter((sid) => this.space.items.find((i) => i.id === sid)?.group === id);
    const sec = this.section("Group", "Group");
    sec.append(this.field("Name", g.label, (v) => {
      g.label = v;
      this.store.save(this.space);
      this.canvas.render();
    }, { className: "ks-label-input" }));
    const row = h("div", "ks-row");
    const fold = h("button", "wb-button primary", g.collapsed ? "Unfold" : "Fold");
    fold.addEventListener("click", () => this.toggleFold(id));
    const ungroup = h("button", "wb-button", "Ungroup");
    ungroup.title = "Remove the group; its concepts stay on the map";
    ungroup.addEventListener("click", () => this.ungroup(id));
    row.append(fold, ungroup);
    sec.append(row);

    const why = this.section("Pedagogical rationale", "Group");
    const all = orderedGroups(this.space);
    const pos = all.findIndex((x) => x.id === id);
    const links = sectionLinks(this.space, id);
    const ctxLine = [
      `Section ${pos + 1} of ${all.length}.`,
      links.buildsOn.length ? `Builds on: ${links.buildsOn.map((x) => x.label).join(", ")}.` : "Needs no other section first.",
      links.feeds.length ? `Leads into: ${links.feeds.map((x) => x.label).join(", ")}.` : "No later section depends on it.",
    ].join(" ");
    why.append(
      h("p", "ks-help", ctxLine),
      this.field("Why these belong together", g.rationale ?? "", (v) => {
        if (v.trim()) g.rationale = v;
        else delete g.rationale;
        this.store.save(this.space);
      }, { multiline: true, rows: 4, placeholder: "The idea, question or skill that unifies these concepts and why learning them as one unit helps (shared schema, one mechanism, one clinical decision…). Shown on the section slide." }),
      this.field("Why it comes here", g.placement ?? "", (v) => {
        if (v.trim()) g.placement = v;
        else delete g.placement;
        this.store.save(this.space);
      }, { multiline: true, rows: 4, placeholder: "What earlier sections make it possible, and what it prepares learners for next. Shown on the section slide." }),
    );
    const mem = this.section(`Concepts (${members.length})`, "Concepts");
    const ol = h("ol", "ks-seq-list");
    for (const mid of members) {
      const li = h("li", isDigression(this.space.items.find((i) => i.id === mid)) ? "digression" : "");
      const name = h("button", "ks-seq-name", this.label(mid));
      name.addEventListener("click", () => this.select({ kind: "item", id: mid }));
      li.append(name);
      ol.append(li);
    }
    mem.append(ol, h("p", "ks-help", "Drag the group's header to move all of its concepts. Folding a group shows it as one node; links to it are combined."));
  }

  private renderEdge(from: string, to: string): void {
    const sec = this.section("Prerequisite link", "Link");
    const p = h("p", "ks-edge-desc");
    p.append(h("strong", "", this.label(from)), document.createTextNode(" must be learned before "), h("strong", "", this.label(to)), document.createTextNode("."));
    sec.append(p);
    if (redundantEdges(this.space).some((e) => e.from === from && e.to === to)) {
      sec.append(h("p", "ks-note", "This link is implied by another path through the map, so it adds no new information."));
    }
    const row = h("div", "ks-row");
    const a = h("button", "wb-button", "Select prerequisite");
    a.addEventListener("click", () => this.select({ kind: "item", id: from }));
    const b = h("button", "wb-button", "Select dependent");
    b.addEventListener("click", () => this.select({ kind: "item", id: to }));
    row.append(a, b);
    const del = h("button", "wb-button ks-danger", "Delete link");
    del.addEventListener("click", () => this.deleteEdge(from, to));
    sec.append(row, del);
  }

  private renderPracticePanel(): void {
    const s = this.space;
    const sec = this.section("Practice", "Practice");
    sec.append(h("p", "ks-help", "Answer challenges for the concepts you're ready to learn. A concept is mastered when all its challenges are answered correctly, which unlocks what builds on it. Progress is saved in this browser and shared with Explore."));
    const core = s.items.filter((i) => !isDigression(i));
    const done = core.filter((i) => this.mastered.has(i.id)).length;
    const meter = h("div", "ks-meter");
    const fill = h("div", "ks-meter-fill");
    fill.style.width = `${core.length ? (done / core.length) * 100 : 0}%`;
    meter.append(fill);
    sec.append(meter, h("p", "ks-meter-label", `${done} of ${core.length} core concepts mastered${core.length && done === core.length ? ": goal reached" : ""}`));
    const { right, wrong } = this.practice.session;
    if (right + wrong) sec.append(h("p", "ks-help", `This session: ${right} correct, ${wrong} to review.`));
    const row = h("div", "ks-row");
    if (this.practice.placing) {
      const stop = h("button", "wb-button", "Stop placement check");
      stop.addEventListener("click", () => this.practice.stopPlacement());
      row.append(stop);
    } else {
      const place = h("button", "wb-button", "Placement check");
      place.title = "Find your starting point: a few questions in the middle of the map, with the rest inferred from the prerequisites. Replaces your current state.";
      place.disabled = !core.some((i) => i.challenges?.length);
      place.addEventListener("click", () => this.practice.startPlacement());
      row.append(place);
    }
    const reset = h("button", "wb-button", "Reset progress");
    reset.addEventListener("click", () => this.practice.resetProgress());
    row.append(reset);
    sec.append(row);
    const missing = core.filter((i) => !i.challenges?.length);
    if (missing.length) {
      sec.append(h("p", "ks-note", `${missing.length} core concept${missing.length === 1 ? " has" : "s have"} no challenges; Practice lets you mark ${missing.length === 1 ? "it" : "them"} mastered yourself. Add challenges in Design mode.`));
    }
    const ready = outerFringe(s, this.mastered);
    const sub = this.section("Ready to learn", "Practice");
    const chips = h("div", "ks-chips");
    for (const id of ready) {
      const it = s.items.find((i) => i.id === id);
      chips.append(h("span", `ks-chip ks-chip-ready${isDigression(it) ? " ks-chip-digression" : ""}`, (it?.label ?? id) + (isDigression(it) ? " (optional)" : "")));
    }
    if (!ready.length) chips.append(h("span", "ks-help", "None."));
    sub.append(chips);
    const legend = this.section("Legend", "Practice");
    legend.innerHTML += `<ul class="ks-legend">
      <li><span class="sw mastered"></span>Mastered</li>
      <li><span class="sw ready"></span>Ready to learn</li>
      <li><span class="sw recent"></span>Most recently learned</li>
    </ul>`;
  }

  private renderExplore(): void {
    const s = this.space;
    const sec = this.section("Explore knowledge states", "Explore");
    sec.append(h("p", "ks-help", "Click concepts on the map to mark them mastered. Prerequisites are added automatically, and removing a concept removes everything built on it, so the selection is always a valid knowledge state."));

    const core = s.items.filter((i) => !isDigression(i));
    const coreDone = core.filter((i) => this.mastered.has(i.id)).length;
    const digDone = this.mastered.size - coreDone;
    const meter = h("div", "ks-meter");
    const fill = h("div", "ks-meter-fill");
    fill.style.width = `${core.length ? (coreDone / core.length) * 100 : 0}%`;
    meter.append(fill);
    const goal = core.length > 0 && coreDone === core.length;
    sec.append(meter, h("p", "ks-meter-label",
      `${coreDone} of ${core.length} core concepts mastered${digDone ? ` · plus ${digDone} digression${digDone === 1 ? "" : "s"}` : ""}${goal ? ": goal reached" : ""}`));

    const row = h("div", "ks-row");
    const next = h("button", "wb-button primary", "Learn next in sequence");
    const nextId = s.sequence.find((id) => !this.mastered.has(id) && !isDigression(s.items.find((i) => i.id === id)));
    next.disabled = !nextId;
    next.addEventListener("click", () => nextId && this.toggleMastered(nextId));
    const reset = h("button", "wb-button", "Reset");
    reset.addEventListener("click", () => {
      this.mastered = new Set();
      this.refresh();
    });
    const all = h("button", "wb-button", "Master all core");
    all.addEventListener("click", () => {
      this.mastered = closeDown(s, core.map((i) => i.id));
      this.refresh();
    });
    row.append(next, reset, all);
    sec.append(row);

    const list = (title: string, help: string, ids: string[], cls: string) => {
      const sub = this.section(title, "Explore");
      sub.append(h("p", "ks-help", help));
      const chips = h("div", "ks-chips");
      for (const id of ids) {
        const dig = isDigression(s.items.find((i) => i.id === id));
        const c = h("button", `ks-chip ks-chip-${cls}${dig ? " ks-chip-digression" : ""}`, this.label(id) + (dig ? " (optional)" : ""));
        c.addEventListener("click", () => this.toggleMastered(id));
        chips.append(c);
      }
      if (!ids.length) chips.append(h("span", "ks-help", "None."));
      sub.append(chips);
    };
    list("Ready to learn (outer fringe)", "Not mastered yet, but every prerequisite is. These are the sensible next lessons.", outerFringe(s, this.mastered), "ready");
    list("Most recently learned (inner fringe)", "Mastered concepts nothing else mastered depends on. Removing one still leaves a valid state.", innerFringe(s, this.mastered), "recent");

    const legend = this.section("Legend", "Explore");
    legend.innerHTML += `<ul class="ks-legend">
      <li><span class="sw mastered"></span>Mastered</li>
      <li><span class="sw ready"></span>Ready to learn</li>
      <li><span class="sw recent"></span>Most recently learned</li>
      <li><span class="sw digression"></span>Digression (optional enrichment)</li>
    </ul>`;
  }
}

function formatBig(n: number): string {
  return n < 1e12 ? n.toLocaleString() : n.toExponential(2).replace("e+", " × 10^");
}
