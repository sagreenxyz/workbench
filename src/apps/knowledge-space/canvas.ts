import { NODE_HEIGHT, isDigression, type KsItem, type KsSpace } from "./model";

const SVG_NS = "http://www.w3.org/2000/svg";

export type CanvasSelection =
  | { kind: "none" }
  | { kind: "item"; id: string }
  | { kind: "edge"; from: string; to: string };

export interface Highlight {
  mastered?: Set<string>;
  ready?: Set<string>;
  recent?: Set<string>;
  current?: string | null;
  /** Fade items that are neither mastered, ready nor current. */
  dimOthers?: boolean;
}

export interface CanvasCallbacks {
  onSelect?(sel: CanvasSelection): void;
  /** Return true to stop the default (select) behaviour. */
  onNodeClick?(id: string): boolean;
  onNodeActivate?(id: string): void;
  onMoveStart?(): void;
  onMoveEnd?(): void;
  onConnect?(from: string, to: string): void;
  onAddAt?(x: number, y: number): void;
}

export interface CanvasOptions {
  editable: boolean;
  /** Re-fit the whole map whenever the canvas is resized. */
  autoFit?: boolean;
  /** Show each item's position in the instruction sequence. */
  showSequence?: boolean;
  callbacks?: CanvasCallbacks;
}

let measureCtx: CanvasRenderingContext2D | null = null;
function textWidth(text: string): number {
  measureCtx ??= document.createElement("canvas").getContext("2d");
  if (!measureCtx) return text.length * 7;
  measureCtx.font = "500 13px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
  return measureCtx.measureText(text).width;
}

const MIN_W = 96;
const MAX_W = 210;

export function nodeWidth(label: string): number {
  return Math.round(Math.max(MIN_W, Math.min(MAX_W, textWidth(label || " ") + 34)));
}

function truncate(label: string, width: number): string {
  if (textWidth(label) + 34 <= width) return label;
  let s = label;
  while (s.length > 1 && textWidth(s + "…") + 34 > width) s = s.slice(0, -1);
  return s + "…";
}

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

export const edgeKey = (from: string, to: string) => `${from}>${to}`;

/** SVG view of a knowledge map. Pan by dragging the background, zoom with the wheel. */
export class GraphCanvas {
  readonly el: HTMLDivElement;
  private svg: SVGSVGElement;
  private viewport: SVGGElement;
  private edgesG: SVGGElement;
  private nodesG: SVGGElement;
  private temp: SVGPathElement;
  private emptyHint: HTMLDivElement;
  private view = { x: 0, y: 0, k: 1 };
  private space: KsSpace | null = null;
  private redundant = new Set<string>();
  private highlight: Highlight = {};
  private selection: CanvasSelection = { kind: "none" };
  private widths = new Map<string, number>();
  private needsFit = true;
  private cb: CanvasCallbacks;

  constructor(private opts: CanvasOptions) {
    this.cb = opts.callbacks ?? {};
    this.el = document.createElement("div");
    this.el.className = "ks-canvas" + (opts.editable ? " editable" : "");
    this.svg = el("svg", { class: "ks-svg" });
    this.svg.setAttribute("tabindex", opts.editable ? "0" : "-1");
    this.svg.setAttribute("role", "application");
    this.svg.setAttribute("aria-label", "Knowledge map");
    this.viewport = el("g");
    this.edgesG = el("g", { class: "ks-edges" });
    this.nodesG = el("g", { class: "ks-nodes" });
    this.temp = el("path", { class: "ks-temp-edge" });
    this.temp.style.display = "none";
    this.viewport.append(this.edgesG, this.temp, this.nodesG);
    this.svg.append(this.viewport);
    this.emptyHint = document.createElement("div");
    this.emptyHint.className = "ks-empty-hint";
    this.emptyHint.textContent = opts.editable ? "Double-click anywhere to add a concept" : "This map is empty";
    this.el.append(this.svg, this.emptyHint);

    this.setupPointer();
    new ResizeObserver(() => {
      if (this.el.clientWidth === 0) return;
      if (this.needsFit || this.opts.autoFit) this.fit();
    }).observe(this.el);
  }

  focus(): void {
    this.svg.focus({ preventScroll: true });
  }

  get hasFocus(): boolean {
    return document.activeElement === this.svg;
  }

  setData(space: KsSpace, extra: { redundant?: Set<string>; highlight?: Highlight; selection?: CanvasSelection } = {}): void {
    this.space = space;
    if (extra.redundant) this.redundant = extra.redundant;
    if (extra.highlight) this.highlight = extra.highlight;
    if (extra.selection) this.selection = extra.selection;
    this.render();
  }

  setHighlight(h: Highlight): void {
    this.highlight = h;
    this.render();
  }

  setSelection(sel: CanvasSelection): void {
    this.selection = sel;
    this.render();
  }

  // ------------------------------------------------------------ rendering

  render(): void {
    const space = this.space;
    this.edgesG.replaceChildren();
    this.nodesG.replaceChildren();
    if (!space) return;
    this.emptyHint.hidden = space.items.length > 0;
    const byId = new Map(space.items.map((it) => [it.id, it]));
    this.widths.clear();
    for (const it of space.items) this.widths.set(it.id, nodeWidth(it.label));
    const h = this.highlight;
    const sel = this.selection;
    // Step numbers count core concepts only; digressions get a "+" badge.
    const seqIndex = new Map<string, string>();
    let step = 0;
    for (const id of space.sequence) seqIndex.set(id, isDigression(byId.get(id)) ? "+" : String(++step));

    for (const e of space.edges) {
      const a = byId.get(e.from), b = byId.get(e.to);
      if (!a || !b) continue;
      const d = this.edgePath(a, b);
      const g = el("g", { class: "ks-edge" });
      const key = edgeKey(e.from, e.to);
      if (this.redundant.has(key)) g.classList.add("redundant");
      if (isDigression(b)) g.classList.add("to-digression");
      if (sel.kind === "edge" && sel.from === e.from && sel.to === e.to) g.classList.add("selected");
      if (h.mastered?.has(e.from) && (h.mastered?.has(e.to) || h.current === e.to || h.ready?.has(e.to))) g.classList.add("lit");
      if (h.dimOthers && !(h.mastered?.has(e.to) || h.current === e.to)) g.classList.add("dim");
      const x2 = b.x, y2 = b.y + NODE_HEIGHT / 2;
      g.append(
        el("path", { class: "ks-edge-hit", d }),
        el("path", { class: "ks-edge-line", d }),
        el("path", { class: "ks-edge-arrow", d: `M${x2 - 9},${y2 - 5} L${x2},${y2} L${x2 - 9},${y2 + 5} z` }),
      );
      g.dataset.from = e.from;
      g.dataset.to = e.to;
      this.edgesG.append(g);
    }

    for (const it of space.items) {
      const w = this.widths.get(it.id)!;
      const g = el("g", { class: "ks-node", transform: `translate(${it.x},${it.y})` });
      g.dataset.id = it.id;
      if (sel.kind === "item" && sel.id === it.id) g.classList.add("selected");
      if (isDigression(it)) g.classList.add("digression");
      if (h.mastered?.has(it.id)) g.classList.add("mastered");
      if (h.ready?.has(it.id)) g.classList.add("ready");
      if (h.recent?.has(it.id)) g.classList.add("recent");
      if (h.current === it.id) g.classList.add("current");
      if (h.dimOthers && !(h.mastered?.has(it.id) || h.current === it.id || h.ready?.has(it.id))) g.classList.add("dim");
      const title = el("title");
      title.textContent = it.label;
      g.append(title, el("rect", { class: "ks-node-box", width: w, height: NODE_HEIGHT, rx: 8 }));
      const text = el("text", { class: "ks-node-label", x: w / 2, y: NODE_HEIGHT / 2 + 4.5, "text-anchor": "middle" });
      text.textContent = truncate(it.label || "Untitled", w);
      g.append(text);
      if (this.opts.showSequence && seqIndex.has(it.id)) {
        const badge = el("g", { class: "ks-seq", transform: "translate(0,0)" });
        badge.append(el("circle", { r: 9 }));
        const t = el("text", { y: 3.5, "text-anchor": "middle" });
        t.textContent = seqIndex.get(it.id)!;
        badge.append(t);
        g.append(badge);
      }
      if (this.opts.editable) {
        const port = el("circle", { class: "ks-port", cx: w, cy: NODE_HEIGHT / 2, r: 6 });
        const portTitle = el("title");
        portTitle.textContent = "Drag to an item that requires this one";
        port.append(portTitle);
        g.append(port);
      }
      this.nodesG.append(g);
    }
    this.applyView();
  }

  private edgePath(a: KsItem, b: KsItem): string {
    const x1 = a.x + (this.widths.get(a.id) ?? nodeWidth(a.label));
    const y1 = a.y + NODE_HEIGHT / 2;
    const x2 = b.x, y2 = b.y + NODE_HEIGHT / 2;
    const dx = Math.max(40, Math.abs(x2 - x1) / 2);
    return `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2 - 2},${y2}`;
  }

  private applyView(): void {
    const { x, y, k } = this.view;
    this.viewport.setAttribute("transform", `translate(${x},${y}) scale(${k})`);
  }

  /** Items to frame when fitting; null frames the whole map. */
  private focusIds: Set<string> | null = null;

  /** Frame only these items on later fits (e.g. a concept and its neighbours). */
  setFocus(ids: Iterable<string> | null): void {
    this.focusIds = ids ? new Set(ids) : null;
  }

  /** Zoom and pan so the whole map (or the focused items) is visible. */
  fit(maxScale = 1.25): void {
    const space = this.space;
    const W = this.el.clientWidth, H = this.el.clientHeight;
    if (!space || W === 0 || H === 0) {
      this.needsFit = true;
      return;
    }
    this.needsFit = false;
    if (space.items.length === 0) {
      this.view = { x: 0, y: 0, k: 1 };
      this.applyView();
      return;
    }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const framed = this.focusIds ? space.items.filter((it) => this.focusIds!.has(it.id)) : space.items;
    for (const it of framed.length ? framed : space.items) {
      const w = this.widths.get(it.id) ?? nodeWidth(it.label);
      minX = Math.min(minX, it.x - 14);
      minY = Math.min(minY, it.y - 14);
      maxX = Math.max(maxX, it.x + w + 10);
      maxY = Math.max(maxY, it.y + NODE_HEIGHT + 4);
    }
    const pad = 32;
    const k = Math.min(maxScale, (W - pad * 2) / (maxX - minX), (H - pad * 2) / (maxY - minY));
    this.view = {
      k,
      x: (W - (maxX - minX) * k) / 2 - minX * k,
      y: (H - (maxY - minY) * k) / 2 - minY * k,
    };
    this.applyView();
  }

  zoomBy(factor: number, cx = this.el.clientWidth / 2, cy = this.el.clientHeight / 2): void {
    const k = Math.max(0.2, Math.min(3, this.view.k * factor));
    const f = k / this.view.k;
    this.view = { k, x: cx - (cx - this.view.x) * f, y: cy - (cy - this.view.y) * f };
    this.applyView();
  }

  /** Convert client (screen) coordinates to map coordinates. */
  toWorld(clientX: number, clientY: number): { x: number; y: number } {
    const r = this.svg.getBoundingClientRect();
    return { x: (clientX - r.left - this.view.x) / this.view.k, y: (clientY - r.top - this.view.y) / this.view.k };
  }

  /** Map coordinates of the centre of the visible area. */
  centre(): { x: number; y: number } {
    const r = this.svg.getBoundingClientRect();
    return this.toWorld(r.left + r.width / 2, r.top + r.height / 2);
  }

  // ------------------------------------------------------------ interaction

  private setupPointer(): void {
    const svg = this.svg;
    svg.addEventListener("wheel", (e) => {
      e.preventDefault();
      const r = svg.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey || !this.opts.editable || Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        this.zoomBy(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
      } else {
        this.view.x -= e.deltaX;
        this.applyView();
      }
    }, { passive: false });

    svg.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const target = e.target as Element;
      const nodeEl = target.closest<SVGGElement>(".ks-node");
      const edgeEl = target.closest<SVGGElement>(".ks-edge");
      const startX = e.clientX, startY = e.clientY;
      let moved = false;
      svg.setPointerCapture(e.pointerId);
      if (this.opts.editable) this.focus();

      const onUp = (fn: (ev: PointerEvent) => void, onMove: (ev: PointerEvent) => void) => {
        const up = (ev: PointerEvent) => {
          svg.removeEventListener("pointermove", onMove);
          svg.removeEventListener("pointerup", up);
          svg.removeEventListener("pointercancel", up);
          fn(ev);
        };
        svg.addEventListener("pointermove", onMove);
        svg.addEventListener("pointerup", up);
        svg.addEventListener("pointercancel", up);
      };
      const passed = (ev: PointerEvent) => Math.hypot(ev.clientX - startX, ev.clientY - startY) > 3;

      // Drag from a port: create a prerequisite link.
      if (this.opts.editable && target.classList.contains("ks-port") && nodeEl) {
        e.preventDefault();
        const from = nodeEl.dataset.id!;
        const item = this.space!.items.find((i) => i.id === from)!;
        const x1 = item.x + (this.widths.get(from) ?? MIN_W), y1 = item.y + NODE_HEIGHT / 2;
        this.temp.style.display = "";
        onUp(
          (ev) => {
            this.temp.style.display = "none";
            const under = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<SVGGElement>(".ks-node");
            const to = under?.dataset.id;
            if (to && to !== from) this.cb.onConnect?.(from, to);
          },
          (ev) => {
            const p = this.toWorld(ev.clientX, ev.clientY);
            const dx = Math.max(30, Math.abs(p.x - x1) / 2);
            this.temp.setAttribute("d", `M${x1},${y1} C${x1 + dx},${y1} ${p.x - dx},${p.y} ${p.x},${p.y}`);
          },
        );
        return;
      }

      // Drag a node (editable) or click it.
      if (nodeEl) {
        const id = nodeEl.dataset.id!;
        const item = this.space!.items.find((i) => i.id === id)!;
        const start = this.toWorld(e.clientX, e.clientY);
        const ox = item.x, oy = item.y;
        onUp(
          () => {
            if (moved) {
              this.cb.onMoveEnd?.();
              return;
            }
            if (this.cb.onNodeClick?.(id)) return;
            this.cb.onSelect?.({ kind: "item", id });
          },
          (ev) => {
            if (!this.opts.editable) return;
            if (!moved && !passed(ev)) return;
            if (!moved) {
              moved = true;
              this.cb.onMoveStart?.();
            }
            const p = this.toWorld(ev.clientX, ev.clientY);
            item.x = Math.round(ox + p.x - start.x);
            item.y = Math.round(oy + p.y - start.y);
            this.render();
          },
        );
        return;
      }

      if (edgeEl && this.opts.editable) {
        onUp(() => {
          if (!moved) this.cb.onSelect?.({ kind: "edge", from: edgeEl.dataset.from!, to: edgeEl.dataset.to! });
        }, (ev) => { if (passed(ev)) moved = true; });
        return;
      }

      // Background: pan.
      const vx = this.view.x, vy = this.view.y;
      this.el.classList.add("panning");
      onUp(
        () => {
          this.el.classList.remove("panning");
          if (!moved) this.cb.onSelect?.({ kind: "none" });
        },
        (ev) => {
          if (!moved && !passed(ev)) return;
          moved = true;
          this.view.x = vx + ev.clientX - startX;
          this.view.y = vy + ev.clientY - startY;
          this.applyView();
        },
      );
    });

    svg.addEventListener("dblclick", (e) => {
      const nodeEl = (e.target as Element).closest<SVGGElement>(".ks-node");
      if (nodeEl) this.cb.onNodeActivate?.(nodeEl.dataset.id!);
      else if (this.opts.editable && !(e.target as Element).closest(".ks-edge")) {
        const p = this.toWorld(e.clientX, e.clientY);
        this.cb.onAddAt?.(p.x, p.y);
      }
    });
  }
}
