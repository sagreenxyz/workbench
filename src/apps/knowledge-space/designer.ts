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
  outerFringe,
  redundantEdges,
  Relations,
  removeWithDependents,
  uid,
  type KsSpace,
  type StructureStats,
} from "./model";
import type { SpaceStore } from "./store";
import { Presenter } from "./presenter";

export type Mode = "design" | "explore";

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
  private modeButtons: Record<Mode, HTMLButtonElement>;
  private undoBtn!: HTMLButtonElement;
  private redoBtn!: HTMLButtonElement;
  private presenter: Presenter | null = null;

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
    };
    seg.append(this.modeButtons.design, this.modeButtons.explore);

    const left = h("div", "ks-toolbar-group");
    left.append(
      seg,
      h("span", "ks-toolbar-sep"),
      this.toolButton("Add concept", icons.newFile, () => this.addItem()),
      this.toolButton("Add digression", icons.sparkle, () => this.addItem(undefined, undefined, "digression")),
      this.toolButton("Auto layout", icons.collapse, () => this.autoLayout()),
      this.toolButton("Fit", null, () => this.canvas.fit()),
    );
    this.undoBtn = this.toolButton("Undo", null, () => this.undo());
    this.redoBtn = this.toolButton("Redo", null, () => this.redo());
    left.append(this.undoBtn, this.redoBtn);

    const present = this.toolButton("Present", icons.presentation, () => this.present());
    present.classList.add("primary");
    toolbar.append(left, present);

    const body = h("div", "ks-body");
    this.canvas = new GraphCanvas({
      editable: true,
      showSequence: true,
      callbacks: {
        onSelect: (sel) => this.select(sel),
        onNodeClick: (id) => {
          if (this.mode !== "explore") return false;
          this.toggleMastered(id);
          return true;
        },
        onNodeActivate: (id) => {
          if (this.mode !== "design") return;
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
    body.append(this.canvas.el, this.inspector);
    host.append(toolbar, body);

    this.setMode("design");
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
    this.store.replace(this.space, JSON.parse(json));
    this.tab.title = this.space.title;
    this.validateSelection();
    this.mastered = new Set([...this.mastered].filter((id) => this.space.items.some((i) => i.id === id)));
    this.refresh();
    this.updateUndoButtons();
  }

  /** Save, re-derive the sequence and redraw. Call after mutating `this.space`. */
  private commit({ structural = true, inspector = true } = {}): void {
    if (structural) this.space.sequence = normalizeSequence(this.space);
    this.store.save(this.space, { notify: structural });
    this.refresh(inspector);
    this.updateUndoButtons();
  }

  private refresh(inspector = true): void {
    const highlight =
      this.mode === "explore"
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
    if (inspector) this.renderInspector();
    this.onStatsChange();
  }

  private validateSelection(): void {
    const s = this.selection;
    if (s.kind === "item" && !this.space.items.some((i) => i.id === s.id)) this.selection = { kind: "none" };
    if (s.kind === "edge" && !this.space.edges.some((e) => e.from === s.from && e.to === s.to)) this.selection = { kind: "none" };
  }

  setMode(mode: Mode): void {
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
    };
    this.space.items.push(item);
    if (anchor) this.space.edges.push({ from: anchor.id, to: item.id });
    this.selection = { kind: "item", id: item.id };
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
    else if (s.kind === "edge") this.deleteEdge(s.from, s.to);
  }

  private deleteItem(id: string): void {
    this.snapshot();
    this.space.items = this.space.items.filter((i) => i.id !== id);
    this.space.edges = this.space.edges.filter((e) => e.from !== id && e.to !== id);
    this.mastered.delete(id);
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
    autoLayout(this.space);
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
    this.presenter = new Presenter(this.host, this.space, () => (this.presenter = null));
    this.presenter.start();
  }

  // ------------------------------------------------------------ inspector

  private renderInspector(): void {
    const scroll = this.inspector.scrollTop;
    this.inspector.replaceChildren();
    if (this.mode === "explore") this.renderExplore();
    else if (this.selection.kind === "item") this.renderItem(this.selection.id);
    else if (this.selection.kind === "edge") this.renderEdge(this.selection.from, this.selection.to);
    else this.renderOverview();
    this.inspector.scrollTop = scroll;
  }

  private section(title: string): HTMLElement {
    const s = h("section", "ks-section");
    s.append(h("h3", "", title));
    this.inspector.append(s);
    return s;
  }

  private label(id: string): string {
    return this.space.items.find((i) => i.id === id)?.label || "Untitled";
  }

  /** A text field bound to a property. Takes one undo snapshot per editing session. */
  private field(
    labelText: string,
    value: string,
    onInput: (v: string) => void,
    opts: { multiline?: boolean; className?: string; placeholder?: string } = {},
  ): HTMLElement {
    const wrap = h("label", "ks-field");
    wrap.append(h("span", "ks-field-label", labelText));
    const input = opts.multiline ? h("textarea") : h("input");
    input.className = "wb-input " + (opts.className ?? "");
    input.value = value;
    if (opts.placeholder) input.placeholder = opts.placeholder;
    if (input instanceof HTMLTextAreaElement) input.rows = 7;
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
    const about = this.section("Knowledge space");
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
    );

    const stats = this.stats();
    const sum = this.section("Structure");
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

    const seqSec = this.section("Instruction sequence");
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

    const tips = this.section("How to edit");
    tips.append(h("ul", "ks-tips"));
    tips.lastElementChild!.innerHTML = `
      <li>Double-click the canvas to add a concept.</li>
      <li>Select a concept and click <em>Add digression</em> to attach optional enrichment to it.</li>
      <li>Drag from the dot on a concept's right edge to a concept that <em>requires</em> it.</li>
      <li>Click a concept or link to edit it; press Delete to remove it.</li>
      <li>Drag the background to pan; scroll to zoom.</li>`;
  }

  private renderItem(id: string): void {
    const item = this.space.items.find((i) => i.id === id);
    if (!item) return this.renderOverview();
    const rel = new Relations(this.space);
    const sec = this.section("Concept");
    sec.append(
      this.field("Name", item.label, (v) => {
        item.label = v;
        this.store.save(this.space);
        this.canvas.render();
      }, { className: "ks-label-input" }),
      this.field("Notes", item.notes, (v) => {
        item.notes = v;
        this.store.save(this.space);
      }, { multiline: true, placeholder: "What should a learner know or be able to do? Shown on this concept's slide.\n\nStart lines with - for bullets." }),
    );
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

    const req = this.section("Requires (prerequisites)");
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

    const by = this.section("Required by");
    const deps = rel.dependents.get(id) ?? [];
    const depChips = h("div", "ks-chips");
    for (const d of deps) depChips.append(this.chip(d, () => this.deleteEdge(id, d)));
    if (!deps.length) depChips.append(h("span", "ks-help", "Nothing yet."));
    by.append(depChips);
    const allPrereqs = rel.ancestors(id).size;
    if (allPrereqs > prereqs.length) {
      by.append(h("p", "ks-help", `Counting indirect prerequisites, this concept builds on ${allPrereqs} others.`));
    }

    const danger = this.section("");
    if (!isDigression(item)) {
      const addDig = h("button", "wb-button", "Add a digression from this concept");
      addDig.addEventListener("click", () => this.addItem(undefined, undefined, "digression"));
      danger.append(addDig, document.createTextNode(" "));
    }
    const del = h("button", "wb-button ks-danger", isDigression(item) ? "Delete digression" : "Delete concept");
    del.addEventListener("click", () => this.deleteItem(id));
    danger.append(del);
  }

  private renderEdge(from: string, to: string): void {
    const sec = this.section("Prerequisite link");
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

  private renderExplore(): void {
    const s = this.space;
    const sec = this.section("Explore knowledge states");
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
      const sub = this.section(title);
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

    const legend = this.section("Legend");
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
