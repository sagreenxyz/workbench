import { autoLayout, isDigression, orderedGroups, orientationOf, type KsGroup, type KsItem, type KsSpace } from "./model";
import { LINE_HEIGHT, nodeSize, textWidth } from "./measure";

const SVG_NS = "http://www.w3.org/2000/svg";
/** Height of a folded-group node. */
const H = 44;

export type CanvasSelection =
  | { kind: "none" }
  | { kind: "item"; id: string }
  | { kind: "items"; ids: string[] }
  | { kind: "edge"; from: string; to: string }
  | { kind: "group"; id: string };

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
  /** Shift+click on a concept: add it to or remove it from the selection. */
  onToggleSelect?(id: string): void;
  /** Return true to stop the default (select) behaviour. */
  onNodeClick?(id: string): boolean;
  onNodeActivate?(id: string): void;
  /** Fold or unfold a group. */
  onGroupToggle?(groupId: string): void;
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

/** Width of a concept box (boxes size to their full, wrapped label). */
export function nodeWidth(label: string): number {
  return nodeSize(label).w;
}

function truncate(label: string, width: number, pad = 34): string {
  if (textWidth(label) + pad <= width) return label;
  let s = label;
  while (s.length > 1 && textWidth(s + "…") + pad > width) s = s.slice(0, -1);
  return s + "…";
}

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

export const edgeKey = (from: string, to: string) => `${from}>${to}`;
const GROUP_KEY = "g:";

/** A box on the canvas: an item, or a folded group standing in for its members. */
interface ViewNode {
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
  item?: KsItem;
  group?: KsGroup;
  members?: KsItem[];
}

/** SVG view of a knowledge map. Pan by dragging the background, zoom with the wheel. */
export class GraphCanvas {
  readonly el: HTMLDivElement;
  private svg: SVGSVGElement;
  private viewport: SVGGElement;
  private groupsG: SVGGElement;
  /** Group headers sit above edges so their fold buttons stay clickable. */
  private headersG: SVGGElement;
  private edgesG: SVGGElement;
  private nodesG: SVGGElement;
  private temp: SVGPathElement;
  private emptyHint: HTMLDivElement;
  private view = { x: 0, y: 0, k: 1 };
  private space: KsSpace | null = null;
  private redundant = new Set<string>();
  private highlight: Highlight = {};
  private selection: CanvasSelection = { kind: "none" };
  private nodes = new Map<string, ViewNode>();
  private groupBoxes: { x0: number; y0: number; x1: number; y1: number }[] = [];
  private needsFit = true;
  private focusIds: Set<string> | null = null;
  private foldOverride: Set<string> | null = null;
  /** Present's arrangement: the open section laid out compactly, folded sections around it in order. */
  private slideArrange = false;
  private cb: CanvasCallbacks;
  /** Manual double-click detection: re-rendering on the first click replaces the element. */
  private lastClick = { key: "", at: 0 };
  /** The browser's dblclick that follows a node double-click is ignored until this time. */
  private suppressDblUntil = 0;

  constructor(private opts: CanvasOptions) {
    this.cb = opts.callbacks ?? {};
    this.el = document.createElement("div");
    this.el.className = "ks-canvas" + (opts.editable ? " editable" : "");
    this.svg = el("svg", { class: "ks-svg" });
    this.svg.setAttribute("tabindex", opts.editable ? "0" : "-1");
    this.svg.setAttribute("role", "application");
    this.svg.setAttribute("aria-label", "Knowledge map");
    this.viewport = el("g");
    this.groupsG = el("g", { class: "ks-groups" });
    this.headersG = el("g", { class: "ks-group-headers" });
    this.edgesG = el("g", { class: "ks-edges" });
    this.nodesG = el("g", { class: "ks-nodes" });
    this.temp = el("path", { class: "ks-temp-edge" });
    this.temp.style.display = "none";
    this.viewport.append(this.groupsG, this.edgesG, this.headersG, this.temp, this.nodesG);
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

  /** Frame only these items on later fits (e.g. a concept and its neighbours). */
  setFocus(ids: Iterable<string> | null): void {
    this.focusIds = ids ? new Set(ids) : null;
  }

  /** Override which groups are folded (null: use each group's saved state). */
  setFold(groupIds: Iterable<string> | null): void {
    this.foldOverride = groupIds ? new Set(groupIds) : null;
  }

  /**
   * Arrange the map for a slide instead of using the saved positions: concepts of the open
   * section(s) get a compact layout of their own, and folded sections are placed around them
   * in presentation order (earlier sections before, later sections after, in the map's direction).
   */
  setSlideArrangement(on: boolean): void {
    this.slideArrange = on;
  }

  // ------------------------------------------------------------ view graph

  private foldedGroups(space: KsSpace): Set<string> {
    if (this.foldOverride) return this.foldOverride;
    return new Set((space.groups ?? []).filter((g) => g.collapsed).map((g) => g.id));
  }

  /** The node key an item is drawn as: itself, or its folded group. */
  private repOf(space: KsSpace, folded: Set<string>, item: KsItem | undefined): string | null {
    if (!item) return null;
    if (item.group && folded.has(item.group) && space.groups?.some((g) => g.id === item.group)) return GROUP_KEY + item.group;
    return item.id;
  }

  private buildView(space: KsSpace): void {
    const tb = orientationOf(space) === "tb";
    const folded = this.foldedGroups(space);
    const groups = new Map((space.groups ?? []).map((g) => [g.id, g]));
    this.nodes.clear();
    const foldedMembers = new Map<string, KsItem[]>();
    for (const it of space.items) {
      const rep = this.repOf(space, folded, it)!;
      if (rep.startsWith(GROUP_KEY)) {
        const gid = rep.slice(GROUP_KEY.length);
        if (!foldedMembers.has(gid)) foldedMembers.set(gid, []);
        foldedMembers.get(gid)!.push(it);
      } else {
        const sz = nodeSize(it.label);
        this.nodes.set(it.id, { key: it.id, x: it.x, y: it.y, w: sz.w, h: sz.h, item: it });
      }
    }
    for (const [gid, members] of foldedMembers) {
      const g = groups.get(gid)!;
      const w = Math.max(150, Math.min(260, textWidth(g.label, "600 13px system-ui") + 70));
      const avg = (f: (i: KsItem) => number) => members.reduce((s, m) => s + f(m), 0) / members.length;
      const x = tb ? avg((m) => m.x + nodeWidth(m.label) / 2) - w / 2 : Math.min(...members.map((m) => m.x));
      const y = tb ? Math.min(...members.map((m) => m.y)) : avg((m) => m.y);
      this.nodes.set(GROUP_KEY + gid, { key: GROUP_KEY + gid, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: H, group: g, members });
    }
    // Everything folded: lay the section nodes out compactly instead of at their members' spread.
    if (foldedMembers.size > 1 && [...this.nodes.values()].every((n) => n.group)) this.compactFoldedLayout(space, tb);
    else if (this.slideArrange && foldedMembers.size) this.slideLayout(space, tb);
  }

  /** See setSlideArrangement. Moves view nodes only; the saved positions are untouched. */
  private slideLayout(space: KsSpace, tb: boolean): void {
    const open = [...this.nodes.values()].filter((n) => n.item);
    const foldedNodes = [...this.nodes.values()].filter((n) => n.group);
    if (!open.length) return;

    // 1. The open concepts: auto layout on just them and the links among them.
    const ids = new Set(open.map((n) => n.key));
    const gids = new Set(open.map((n) => n.item!.group).filter((g): g is string => !!g));
    const sub: KsSpace = {
      ...space,
      items: open.map((n) => ({ ...n.item! })),
      edges: space.edges.filter((e) => ids.has(e.from) && ids.has(e.to)),
      groups: (space.groups ?? []).filter((g) => gids.has(g.id)),
      sequence: space.sequence.filter((id) => ids.has(id)),
    };
    autoLayout(sub, { size: (it) => nodeSize(it.label) });
    const placed = new Map(sub.items.map((it) => [it.id, it]));
    for (const n of open) {
      const it = placed.get(n.key)!;
      n.x = it.x;
      n.y = it.y;
    }
    // Block extent, including the section box's padding and header.
    const bx0 = Math.min(...open.map((n) => n.x)) - 14, by0 = Math.min(...open.map((n) => n.y)) - 36;
    const bx1 = Math.max(...open.map((n) => n.x + n.w)) + 14, by1 = Math.max(...open.map((n) => n.y + n.h)) + 14;

    // 2. Folded sections in presentation order, split around the open one.
    const rank = new Map(orderedGroups(space).map((g, i) => [g.id, i]));
    const rk = (n: ViewNode) => rank.get(n.group!.id) ?? 0;
    const ownRank = Math.min(...[...gids].map((g) => rank.get(g) ?? Infinity));
    const sorted = [...foldedNodes].sort((a, b) => rk(a) - rk(b));
    const before = sorted.filter((n) => rk(n) < ownRank);
    const after = sorted.filter((n) => rk(n) >= ownRank);

    // Work in flow coordinates: m runs along the prerequisite direction, c across it.
    const em = (n: ViewNode) => (tb ? n.h : n.w);
    const ec = (n: ViewNode) => (tb ? n.w : n.h);
    const block = tb ? { m0: by0, m1: by1, c0: bx0, c1: bx1 } : { m0: bx0, m1: bx1, c0: by0, c1: by1 };
    const groupOf = new Map(space.items.map((it) => [it.id, it.group]));
    /** Layers of sections by the links between them (a section after the latest one it builds on). */
    const layers = (ns: ViewNode[]): ViewNode[][] => {
      const byG = new Map(ns.map((n) => [n.group!.id, n]));
      const preds = new Map(ns.map((n) => [n.group!.id, new Set<string>()]));
      for (const e of space.edges) {
        const a = groupOf.get(e.from), b = groupOf.get(e.to);
        if (a && b && a !== b && byG.has(a) && byG.has(b) && (rank.get(a) ?? 0) < (rank.get(b) ?? 0)) preds.get(b)!.add(a);
      }
      const L = new Map<string, number>();
      for (const n of ns) L.set(n.group!.id, Math.max(-1, ...[...preds.get(n.group!.id)!].map((p) => L.get(p)!)) + 1);
      const out: ViewNode[][] = [];
      for (const n of ns) (out[L.get(n.group!.id)!] ??= []).push(n);
      return out.filter(Boolean);
    };
    const split = <T,>(xs: T[], size: number): T[][] => {
      const out: T[][] = [];
      for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size));
      return out;
    };
    type Spot = { n: ViewNode; m: number; c: number };
    const GAP = 18;
    const blockC = block.c1 - block.c0, blockM = block.m1 - block.m0;

    /** A: sections before and after the open one along the flow, in columns by their links. */
    const inFlow = (): Spot[] => {
      const spots: Spot[] = [];
      const maxPer = Math.max(4, Math.floor((blockC + GAP) / ((tb ? 170 : H) + GAP)));
      const cols = (ns: ViewNode[]) => layers(ns).flatMap((col) => split(col, maxPer));
      const cc = (block.c0 + block.c1) / 2;
      const placeCol = (col: ViewNode[], mStart: number, alignEnd: boolean) => {
        const len = col.reduce((s, n) => s + ec(n), 0) + (col.length - 1) * GAP;
        const depth = Math.max(...col.map(em));
        let c = cc - len / 2;
        for (const n of col) {
          spots.push({ n, m: alignEnd ? mStart + depth - em(n) : mStart, c });
          c += ec(n) + GAP;
        }
        return depth;
      };
      const STEP = tb ? 56 : 64, NEAR = tb ? 60 : 80;
      let m = block.m0 - NEAR;
      for (const col of cols(before).reverse()) {
        const depth = Math.max(...col.map(em));
        m -= depth;
        placeCol(col, m, true);
        m -= STEP;
      }
      m = block.m1 + NEAR;
      for (const col of cols(after)) m += placeCol(col, m, false) + STEP;
      return spots;
    };

    /** B: earlier sections in rows on one side of the open section, later ones on the other. */
    const alongside = (): Spot[] => {
      const spots: Spot[] = [];
      const maxM = Math.max(...foldedNodes.map(em));
      const perRow = Math.max(2, Math.floor((Math.max(blockM, 2 * maxM) + GAP) / (maxM + GAP)));
      const mc = (block.m0 + block.m1) / 2;
      const placeRow = (row: ViewNode[], c: number) => {
        const len = row.reduce((s, n) => s + em(n), 0) + (row.length - 1) * GAP;
        let m = mc - len / 2;
        for (const n of row) {
          spots.push({ n, m, c });
          m += em(n) + GAP;
        }
        return Math.max(...row.map(ec));
      };
      const ROW = 26, NEAR = 44;
      let c = block.c0 - NEAR;
      for (const row of split(before, perRow).reverse()) {
        const h = Math.max(...row.map(ec));
        c -= h;
        placeRow(row, c);
        c -= ROW;
      }
      c = block.c1 + NEAR;
      for (const row of split(after, perRow)) c += placeRow(row, c) + ROW;
      return spots;
    };

    // Keep whichever arrangement can be shown larger in this pane (ties favour the flow).
    const W = this.el.clientWidth || 800, Hp = this.el.clientHeight || 600;
    const scale = (spots: Spot[]) => {
      let m0 = block.m0, m1 = block.m1, c0 = block.c0, c1 = block.c1;
      for (const s of spots) {
        m0 = Math.min(m0, s.m); m1 = Math.max(m1, s.m + em(s.n));
        c0 = Math.min(c0, s.c); c1 = Math.max(c1, s.c + ec(s.n));
      }
      const [w, h] = tb ? [c1 - c0, m1 - m0] : [m1 - m0, c1 - c0];
      return Math.min((W - 64) / w, (Hp - 64) / h);
    };
    const a = inFlow(), b = alongside();
    const best = scale(b) > scale(a) * 1.1 ? b : a;
    for (const s of best) {
      s.n.x = Math.round(tb ? s.c : s.m);
      s.n.y = Math.round(tb ? s.m : s.c);
    }
  }

  /**
   * Layered layout of the folded sections: a section sits one step after the latest earlier
   * section it depends on (links back to earlier sections are ignored, since sections need not
   * be prerequisite-closed).
   */
  private compactFoldedLayout(space: KsSpace, tb: boolean): void {
    const order = orderedGroups(space).map((g) => g.id).filter((id) => this.nodes.has(GROUP_KEY + id));
    const pos = new Map(order.map((id, i) => [id, i]));
    const groupOf = new Map(space.items.map((i) => [i.id, i.group]));
    const preds = new Map(order.map((id) => [id, new Set<string>()]));
    for (const e of space.edges) {
      const a = groupOf.get(e.from), b = groupOf.get(e.to);
      if (a && b && a !== b && pos.has(a) && pos.has(b) && pos.get(a)! < pos.get(b)!) preds.get(b)!.add(a);
    }
    const layer = new Map<string, number>();
    for (const id of order) layer.set(id, Math.max(-1, ...[...preds.get(id)!].map((p) => layer.get(p)!)) + 1);
    const slots = new Map<number, number>();
    for (const id of order) {
      const L = layer.get(id)!;
      const S = slots.get(L) ?? 0;
      slots.set(L, S + 1);
      const n = this.nodes.get(GROUP_KEY + id)!;
      if (tb) {
        n.x = 40 + S * 300;
        n.y = 40 + L * 120;
      } else {
        n.x = 40 + L * 320;
        n.y = 40 + S * 90;
      }
    }
  }

  // ------------------------------------------------------------ rendering

  render(): void {
    const space = this.space;
    this.groupsG.replaceChildren();
    this.headersG.replaceChildren();
    this.edgesG.replaceChildren();
    this.nodesG.replaceChildren();
    if (!space) return;
    this.emptyHint.hidden = space.items.length > 0;
    this.buildView(space);
    const tb = orientationOf(space) === "tb";
    this.el.classList.toggle("tb", tb);
    const byId = new Map(space.items.map((it) => [it.id, it]));
    const folded = this.foldedGroups(space);
    const hl = this.highlight;
    const sel = this.selection;
    const selectedItems = new Set(sel.kind === "item" ? [sel.id] : sel.kind === "items" ? sel.ids : []);

    // Step numbers count core concepts only; digressions get a "+" badge.
    const seqIndex = new Map<string, string>();
    let step = 0;
    for (const id of space.sequence) seqIndex.set(id, isDigression(byId.get(id)) ? "+" : String(++step));

    // Expanded group boxes, drawn behind everything.
    this.groupBoxes = [];
    for (const g of space.groups ?? []) {
      if (folded.has(g.id)) continue;
      const members = space.items.filter((i) => i.group === g.id);
      if (!members.length) continue;
      // From the drawn nodes, which may be arranged for a slide rather than at saved positions.
      const vn = members.map((m) => this.nodes.get(m.id)).filter((n): n is ViewNode => !!n);
      if (!vn.length) continue;
      const x0 = Math.min(...vn.map((n) => n.x)) - 14;
      const y0 = Math.min(...vn.map((n) => n.y)) - 36;
      const x1 = Math.max(...vn.map((n) => n.x + n.w)) + 14;
      const y1 = Math.max(...vn.map((n) => n.y + n.h)) + 14;
      this.groupBoxes.push({ x0, y0, x1, y1 });
      const box = el("g", { class: "ks-group" });
      box.dataset.group = g.id;
      if (sel.kind === "group" && sel.id === g.id) box.classList.add("selected");
      if (hl.dimOthers && !members.some((m) => hl.mastered?.has(m.id) || hl.ready?.has(m.id) || hl.current === m.id)) box.classList.add("dim");
      box.append(el("rect", { class: "ks-group-box", x: x0, y: y0, width: x1 - x0, height: y1 - y0, rx: 10 }));
      const header = el("g", { class: "ks-group-header", transform: `translate(${x0},${y0})` });
      header.dataset.group = g.id;
      header.append(el("rect", { class: "ks-group-header-hit", width: x1 - x0, height: 26, rx: 10 }));
      const toggle = el("g", { class: "ks-group-toggle", transform: "translate(15,14)" });
      toggle.dataset.group = g.id;
      toggle.append(el("circle", { r: 8 }), el("path", { d: "M-3.5,-1.5 L0,2 L3.5,-1.5" }));
      const tTitle = el("title");
      tTitle.textContent = "Fold group";
      toggle.append(tTitle);
      const label = el("text", { class: "ks-group-label", x: 30, y: 18.5 });
      label.textContent = truncate(`${g.label} · ${members.length}`, x1 - x0 - 30, 40);
      header.append(toggle, label);
      if (box.classList.contains("selected")) header.classList.add("selected");
      if (box.classList.contains("dim")) header.classList.add("dim");
      this.headersG.append(header);
      this.groupsG.append(box);
    }

    // Edges between visible nodes; edges into a folded group are merged.
    const drawn = new Set<string>();
    for (const e of space.edges) {
      const a = this.repOf(space, folded, byId.get(e.from));
      const b = this.repOf(space, folded, byId.get(e.to));
      if (!a || !b || a === b) continue;
      const key = edgeKey(a, b);
      if (drawn.has(key)) continue;
      drawn.add(key);
      const na = this.nodes.get(a)!, nb = this.nodes.get(b)!;
      const direct = a === e.from && b === e.to;
      const { d, arrow } = this.edgeGeometry(na, nb, tb);
      const g = el("g", { class: "ks-edge" + (direct ? "" : " merged") });
      if (direct && this.redundant.has(edgeKey(e.from, e.to))) g.classList.add("redundant");
      if (direct && isDigression(byId.get(e.to))) g.classList.add("to-digression");
      if (direct && sel.kind === "edge" && sel.from === e.from && sel.to === e.to) g.classList.add("selected");
      const sa = this.nodeState(a, hl), sb = this.nodeState(b, hl);
      if (sa.mastered && (sb.mastered || sb.current || sb.ready || sb.partial)) g.classList.add("lit");
      if (hl.dimOthers && !(sb.mastered || sb.current || sb.partial)) g.classList.add("dim");
      g.append(el("path", { class: "ks-edge-hit", d }), el("path", { class: "ks-edge-line", d }), el("path", { class: "ks-edge-arrow", d: arrow }));
      if (direct) {
        g.dataset.from = e.from;
        g.dataset.to = e.to;
      }
      this.edgesG.append(g);
    }

    // Nodes.
    for (const n of this.nodes.values()) {
      const g = el("g", { class: "ks-node", transform: `translate(${n.x},${n.y})` });
      const st = this.nodeState(n.key, hl);
      if (st.mastered) g.classList.add("mastered");
      if (st.ready) g.classList.add("ready");
      if (st.recent) g.classList.add("recent");
      if (st.current) g.classList.add("current");
      if (st.partial) g.classList.add("partial");
      if (hl.dimOthers && !(st.mastered || st.current || st.ready || st.partial)) g.classList.add("dim");
      const title = el("title");
      g.append(title);
      if (n.item) {
        const it = n.item;
        g.dataset.id = it.id;
        title.textContent = it.label;
        if (selectedItems.has(it.id)) g.classList.add("selected");
        if (isDigression(it)) g.classList.add("digression");
        g.append(el("rect", { class: "ks-node-box", width: n.w, height: n.h, rx: 8 }));
        // Full label, wrapped onto as many lines as it needs, centred in the box.
        const lines = nodeSize(it.label).lines;
        const text = el("text", { class: "ks-node-label", x: n.w / 2, "text-anchor": "middle" });
        const top = n.h / 2 - ((lines.length - 1) * LINE_HEIGHT) / 2 + 4.5;
        lines.forEach((line, i) => {
          const ts = el("tspan", { x: n.w / 2, y: top + i * LINE_HEIGHT });
          ts.textContent = line;
          text.append(ts);
        });
        g.append(text);
        if (this.opts.showSequence && seqIndex.has(it.id)) {
          const badge = el("g", { class: "ks-seq" });
          badge.append(el("circle", { r: 9 }));
          const t = el("text", { y: 3.5, "text-anchor": "middle" });
          t.textContent = seqIndex.get(it.id)!;
          badge.append(t);
          g.append(badge);
        }
        if (this.opts.editable) {
          const port = el("circle", { class: "ks-port", cx: tb ? n.w / 2 : n.w, cy: tb ? n.h : n.h / 2, r: 6 });
          const portTitle = el("title");
          portTitle.textContent = "Drag to an item that requires this one";
          port.append(portTitle);
          g.append(port);
        }
      } else if (n.group && n.members) {
        const grp = n.group;
        g.classList.add("ks-group-node");
        g.dataset.group = grp.id;
        title.textContent = `${grp.label}: ${n.members.length} concepts (double-click to unfold)`;
        if (sel.kind === "group" && sel.id === grp.id) g.classList.add("selected");
        g.append(
          el("rect", { class: "ks-node-box ks-group-stack", x: 5, y: 5, width: n.w, height: H, rx: 8 }),
          el("rect", { class: "ks-node-box", width: n.w, height: H, rx: 8 }),
        );
        const text = el("text", { class: "ks-node-label ks-group-node-label", x: 14, y: 19 });
        text.textContent = truncate(grp.label, n.w, 40);
        const sub = el("text", { class: "ks-group-node-sub", x: 14, y: 34 });
        const done = n.members.filter((m) => hl.mastered?.has(m.id)).length;
        sub.textContent = hl.mastered ? `${done}/${n.members.length} mastered` : `${n.members.length} concepts · folded`;
        const toggle = el("g", { class: "ks-group-toggle", transform: `translate(${n.w - 16},${H / 2})` });
        toggle.dataset.group = grp.id;
        toggle.append(el("circle", { r: 8 }), el("path", { d: "M-1.5,-3.5 L2,0 L-1.5,3.5" }));
        const tTitle = el("title");
        tTitle.textContent = "Unfold group";
        toggle.append(tTitle);
        g.append(text, sub, toggle);
      }
      this.nodesG.append(g);
    }
    this.applyView();
  }

  private nodeState(key: string, hl: Highlight) {
    const n = this.nodes.get(key);
    const ids = n?.members ? n.members.map((m) => m.id) : [key];
    const mastered = ids.length > 0 && ids.every((id) => hl.mastered?.has(id));
    const some = ids.some((id) => hl.mastered?.has(id));
    return {
      mastered,
      partial: !!n?.members && some && !mastered,
      ready: !mastered && ids.some((id) => hl.ready?.has(id)),
      recent: ids.some((id) => hl.recent?.has(id)),
      current: !!hl.current && ids.includes(hl.current),
    };
  }

  private edgeGeometry(a: ViewNode, b: ViewNode, tb: boolean): { d: string; arrow: string } {
    // Slide arrangements put some sections across the flow (above or beside the open one):
    // a link whose target isn't ahead along the flow leaves and enters across it instead of looping.
    if (this.slideArrange && (tb ? b.y < a.y + a.h + 16 : b.x < a.x + a.w + 16)) return this.crossGeometry(a, b, tb);
    if (tb) {
      const x1 = a.x + a.w / 2, y1 = a.y + a.h;
      const x2 = b.x + b.w / 2, y2 = b.y;
      const dy = Math.max(30, Math.abs(y2 - y1) / 2);
      return {
        d: `M${x1},${y1} C${x1},${y1 + dy} ${x2},${y2 - dy} ${x2},${y2 - 2}`,
        arrow: `M${x2 - 5},${y2 - 9} L${x2},${y2} L${x2 + 5},${y2 - 9} z`,
      };
    }
    const x1 = a.x + a.w, y1 = a.y + a.h / 2;
    const x2 = b.x, y2 = b.y + b.h / 2;
    const dx = Math.max(40, Math.abs(x2 - x1) / 2);
    return {
      d: `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2 - 2},${y2}`,
      arrow: `M${x2 - 9},${y2 - 5} L${x2},${y2} L${x2 - 9},${y2 + 5} z`,
    };
  }

  private crossGeometry(a: ViewNode, b: ViewNode, tb: boolean): { d: string; arrow: string } {
    if (!tb) {
      const down = b.y + b.h / 2 >= a.y + a.h / 2;
      const x1 = a.x + a.w / 2, y1 = down ? a.y + a.h : a.y;
      const x2 = b.x + Math.min(b.w / 2, 40), y2 = down ? b.y : b.y + b.h;
      const s = down ? 1 : -1;
      const dy = Math.max(24, Math.abs(y2 - y1) / 2);
      return {
        d: `M${x1},${y1} C${x1},${y1 + s * dy} ${x2},${y2 - s * dy} ${x2},${y2 - s * 2}`,
        arrow: `M${x2 - 5},${y2 - s * 9} L${x2},${y2} L${x2 + 5},${y2 - s * 9} z`,
      };
    }
    const right = b.x + b.w / 2 >= a.x + a.w / 2;
    const x1 = right ? a.x + a.w : a.x, y1 = a.y + a.h / 2;
    const x2 = right ? b.x : b.x + b.w, y2 = b.y + Math.min(b.h / 2, 22);
    const s = right ? 1 : -1;
    const dx = Math.max(30, Math.abs(x2 - x1) / 2);
    return {
      d: `M${x1},${y1} C${x1 + s * dx},${y1} ${x2 - s * dx},${y2} ${x2 - s * 2},${y2}`,
      arrow: `M${x2 - s * 9},${y2 - 5} L${x2},${y2} L${x2 - s * 9},${y2 + 5} z`,
    };
  }

  private applyView(): void {
    const { x, y, k } = this.view;
    this.viewport.setAttribute("transform", `translate(${x},${y}) scale(${k})`);
  }

  /** Zoom and pan so the whole map (or the focused items) is visible. */
  fit(maxScale = 1.25): void {
    const space = this.space;
    const W = this.el.clientWidth, Hc = this.el.clientHeight;
    if (!space || W === 0 || Hc === 0) {
      this.needsFit = true;
      return;
    }
    this.needsFit = false;
    if (!this.nodes.size) this.buildView(space);
    if (space.items.length === 0) {
      this.view = { x: 0, y: 0, k: 1 };
      this.applyView();
      return;
    }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const add = (x0: number, y0: number, x1: number, y1: number) => {
      minX = Math.min(minX, x0); minY = Math.min(minY, y0);
      maxX = Math.max(maxX, x1); maxY = Math.max(maxY, y1);
    };
    const folded = this.foldedGroups(space);
    const focusKeys = this.focusIds
      ? new Set([...this.focusIds].map((id) => this.repOf(space, folded, space.items.find((i) => i.id === id))).filter((k): k is string => !!k))
      : null;
    for (const n of this.nodes.values()) {
      if (focusKeys && !focusKeys.has(n.key)) continue;
      add(n.x - 14, n.y - 14, n.x + n.w + 12, n.y + n.h + 10);
    }
    if (!focusKeys) for (const b of this.groupBoxes) add(b.x0, b.y0, b.x1, b.y1);
    if (!Number.isFinite(minX)) for (const n of this.nodes.values()) add(n.x - 14, n.y - 14, n.x + n.w + 12, n.y + n.h + 10);
    const pad = 32;
    const k = Math.min(maxScale, (W - pad * 2) / (maxX - minX), (Hc - pad * 2) / (maxY - minY));
    this.view = {
      k,
      x: (W - (maxX - minX) * k) / 2 - minX * k,
      y: (Hc - (maxY - minY) * k) / 2 - minY * k,
    };
    this.applyView();
  }

  zoomBy(factor: number, cx = this.el.clientWidth / 2, cy = this.el.clientHeight / 2): void {
    const k = Math.max(0.15, Math.min(3, this.view.k * factor));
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
      if (e.button !== 0 || !this.space) return;
      const space = this.space;
      const target = e.target as Element;
      const toggleEl = target.closest<SVGGElement>(".ks-group-toggle");
      const headerEl = target.closest<SVGGElement>(".ks-group-header");
      const nodeEl = target.closest<SVGGElement>(".ks-node");
      const edgeEl = target.closest<SVGGElement>(".ks-edge");
      const startX = e.clientX, startY = e.clientY;
      let moved = false;
      svg.setPointerCapture(e.pointerId);
      if (this.opts.editable) this.focus();

      const track = (onEnd: (ev: PointerEvent) => void, onMove: (ev: PointerEvent) => void) => {
        const up = (ev: PointerEvent) => {
          svg.removeEventListener("pointermove", onMove);
          svg.removeEventListener("pointerup", up);
          svg.removeEventListener("pointercancel", up);
          onEnd(ev);
        };
        svg.addEventListener("pointermove", onMove);
        svg.addEventListener("pointerup", up);
        svg.addEventListener("pointercancel", up);
      };
      const passed = (ev: PointerEvent) => Math.hypot(ev.clientX - startX, ev.clientY - startY) > 3;

      // Fold / unfold toggle.
      if (toggleEl) {
        e.preventDefault();
        track(() => this.cb.onGroupToggle?.(toggleEl.dataset.group!), () => {});
        return;
      }

      // Drag from a port: create a prerequisite link.
      if (this.opts.editable && target.classList.contains("ks-port") && nodeEl?.dataset.id) {
        e.preventDefault();
        const from = nodeEl.dataset.id;
        const n = this.nodes.get(from)!;
        const tb = orientationOf(space) === "tb";
        const x1 = tb ? n.x + n.w / 2 : n.x + n.w, y1 = tb ? n.y + n.h : n.y + n.h / 2;
        this.temp.style.display = "";
        track(
          (ev) => {
            this.temp.style.display = "none";
            const under = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<SVGGElement>(".ks-node");
            const to = under?.dataset.id;
            if (to && to !== from) this.cb.onConnect?.(from, to);
          },
          (ev) => {
            const p = this.toWorld(ev.clientX, ev.clientY);
            const dy = Math.max(30, Math.abs(p.y - y1) / 2), dx = Math.max(30, Math.abs(p.x - x1) / 2);
            this.temp.setAttribute("d", tb
              ? `M${x1},${y1} C${x1},${y1 + dy} ${p.x},${p.y - dy} ${p.x},${p.y}`
              : `M${x1},${y1} C${x1 + dx},${y1} ${p.x - dx},${p.y} ${p.x},${p.y}`);
          },
        );
        return;
      }

      // Drag a concept, a folded group, or a group header (moves all its members).
      const groupId = headerEl?.dataset.group ?? nodeEl?.dataset.group;
      const itemId = nodeEl?.dataset.id;
      if (itemId || groupId) {
        const moving = itemId ? space.items.filter((i) => i.id === itemId) : space.items.filter((i) => i.group === groupId);
        const start = this.toWorld(e.clientX, e.clientY);
        const origin = moving.map((i) => ({ i, x: i.x, y: i.y }));
        const shift = e.shiftKey;
        track(
          () => {
            if (moved) return this.cb.onMoveEnd?.();
            const key = itemId ?? GROUP_KEY + groupId;
            const now = performance.now();
            const isDouble = this.lastClick.key === key && now - this.lastClick.at < 400;
            this.lastClick = isDouble ? { key: "", at: 0 } : { key, at: now };
            this.suppressDblUntil = now + 400;
            if (isDouble && !shift) {
              if (itemId) this.cb.onNodeActivate?.(itemId);
              else if (nodeEl?.dataset.group) this.cb.onGroupToggle?.(nodeEl.dataset.group);
              return;
            }
            if (itemId) {
              if (this.cb.onNodeClick?.(itemId)) return;
              if (shift) this.cb.onToggleSelect?.(itemId);
              else this.cb.onSelect?.({ kind: "item", id: itemId });
            } else if (groupId) {
              this.cb.onSelect?.({ kind: "group", id: groupId });
            }
          },
          (ev) => {
            if (!this.opts.editable) return;
            if (!moved && !passed(ev)) return;
            if (!moved) {
              moved = true;
              this.cb.onMoveStart?.();
            }
            const p = this.toWorld(ev.clientX, ev.clientY);
            for (const o of origin) {
              o.i.x = Math.round(o.x + p.x - start.x);
              o.i.y = Math.round(o.y + p.y - start.y);
            }
            this.render();
          },
        );
        return;
      }

      if (edgeEl?.dataset.from && this.opts.editable) {
        track(() => {
          if (!moved) this.cb.onSelect?.({ kind: "edge", from: edgeEl.dataset.from!, to: edgeEl.dataset.to! });
        }, (ev) => { if (passed(ev)) moved = true; });
        return;
      }

      // Background: pan.
      const vx = this.view.x, vy = this.view.y;
      this.el.classList.add("panning");
      track(
        () => {
          this.el.classList.remove("panning");
          if (!moved) {
            this.lastClick = { key: "", at: 0 };
            this.cb.onSelect?.({ kind: "none" });
          }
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
      const t = e.target as Element;
      // Node double-clicks are handled in pointerup; ignore the browser event if a node was just clicked.
      if (t.closest(".ks-group-toggle, .ks-node") || performance.now() < this.suppressDblUntil) return;
      if (this.opts.editable && !t.closest(".ks-edge") && !t.closest(".ks-group-header")) {
        const p = this.toWorld(e.clientX, e.clientY);
        this.cb.onAddAt?.(p.x, p.y);
      }
    });
  }
}
