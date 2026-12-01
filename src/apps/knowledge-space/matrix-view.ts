import { isDigression, type KsSpace } from "./model";
import { levels, sectionMatrix } from "./dsm";

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
};

export type MatrixLevel = "concepts" | "sections";

/**
 * Renders a dependency structure matrix. Rows and columns follow the teaching order;
 * a mark at (row, column) means the row's concept requires the column's concept.
 */
export class MatrixView {
  readonly el: HTMLDivElement;
  private grid: HTMLDivElement;
  private info: HTMLDivElement;

  constructor(private onPick?: (id: string) => void) {
    this.el = h("div", "ks-dsm");
    this.grid = h("div", "ks-dsm-grid");
    this.info = h("div", "ks-dsm-info", "Hover over a cell to see the dependency.");
    const scroller = h("div", "ks-dsm-scroll");
    scroller.append(this.grid);
    this.el.append(scroller, this.info);
  }

  render(space: KsSpace, order: string[], level: MatrixLevel, previewing = false): void {
    this.el.classList.toggle("previewing", previewing);
    if (level === "sections") this.renderSections(space, order);
    else this.renderConcepts(space, order);
  }

  private renderConcepts(space: KsSpace, order: string[]): void {
    const n = order.length;
    const byId = new Map(space.items.map((i) => [i.id, i]));
    const pos = new Map(order.map((id, i) => [id, i]));
    const lvl = levels(space);
    const groupLabel = new Map((space.groups ?? []).map((g) => [g.id, g.label]));
    const gk = (id: string) => {
      const g = byId.get(id)?.group;
      return g && groupLabel.has(g) ? g : "";
    };
    // Contiguous section runs along the order.
    const runOf: number[] = [];
    let run = -1;
    order.forEach((id, i) => {
      if (i === 0 || gk(id) !== gk(order[i - 1])) run++;
      runOf.push(run);
    });
    // Marks: row requires column.
    const marks = new Map<string, number>(); // "r,c" -> gap
    let maxGap = 1;
    for (const e of space.edges) {
      const r = pos.get(e.to), c = pos.get(e.from);
      if (r === undefined || c === undefined) continue;
      const gap = Math.abs(r - c) - 1;
      marks.set(`${r},${c}`, gap);
      maxGap = Math.max(maxGap, gap);
    }

    const cell = n > 60 ? 12 : n > 40 ? 15 : 18;
    this.grid.className = "ks-dsm-grid concepts";
    this.grid.style.setProperty("--n", String(n));
    this.grid.style.setProperty("--cell", `${cell}px`);
    this.grid.replaceChildren();

    // Header row.
    this.grid.append(h("div", "ks-dsm-corner", "Concept (row requires column)"), h("div", "ks-dsm-lvlh", "Lvl"));
    order.forEach((_, c) => {
      const hd = h("div", "ks-dsm-colh", String(c + 1));
      hd.dataset.c = String(c);
      this.grid.append(hd);
    });

    order.forEach((id, r) => {
      const it = byId.get(id);
      const label = h("button", "ks-dsm-rowh" + (isDigression(it) ? " digression" : "") + (runOf[r] % 2 ? " alt" : ""));
      label.dataset.r = String(r);
      label.title = `${r + 1}. ${it?.label ?? ""}${gk(id) ? ` (${groupLabel.get(gk(id))})` : ""}`;
      label.append(h("span", "num", String(r + 1)), h("span", "txt", it?.label || "Untitled"));
      label.addEventListener("click", () => this.onPick?.(id));
      this.grid.append(label, h("div", "ks-dsm-lvl", String((lvl.get(id) ?? 0) + 1)));
      for (let c = 0; c < n; c++) {
        const d = h("div", "ks-dsm-cell");
        d.dataset.r = String(r);
        d.dataset.c = String(c);
        if (runOf[r] === runOf[c] && gk(id)) d.classList.add("block", runOf[r] % 2 ? "alt" : "base");
        if (r === c) d.classList.add("diag");
        const gap = marks.get(`${r},${c}`);
        if (gap !== undefined) {
          d.classList.add("mark");
          if (c > r) d.classList.add("feedback");
          d.style.setProperty("--t", (gap / maxGap).toFixed(3));
        }
        this.grid.append(d);
      }
    });

    this.grid.onmouseover = (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>("[data-r], [data-c]");
      this.grid.querySelectorAll(".hl").forEach((x) => x.classList.remove("hl"));
      if (!t) return;
      const r = t.dataset.r !== undefined ? Number(t.dataset.r) : null;
      const c = t.dataset.c !== undefined ? Number(t.dataset.c) : null;
      if (r !== null) this.grid.querySelectorAll(`[data-r="${r}"]`).forEach((x) => x.classList.add("hl"));
      if (c !== null) this.grid.querySelectorAll(`[data-c="${c}"]`).forEach((x) => x.classList.add("hl"));
      const lab = (i: number) => `${i + 1}. ${byId.get(order[i])?.label ?? ""}`;
      if (r !== null && c !== null) {
        const gap = marks.get(`${r},${c}`);
        this.info.textContent = r === c
          ? `${lab(r)}${gk(order[r]) ? ` · section: ${groupLabel.get(gk(order[r]))}` : ""} · level ${(lvl.get(order[r]) ?? 0) + 1}`
          : gap !== undefined
            ? `${lab(r)} requires ${lab(c)}: taught ${gap === 0 ? "immediately before" : `${gap} step${gap === 1 ? "" : "s"} earlier`}.`
            : `${lab(r)} does not directly require ${lab(c)}.`;
      } else if (r !== null) {
        this.info.textContent = `${lab(r)}: requires ${space.edges.filter((e) => e.to === order[r]).length}, required by ${space.edges.filter((e) => e.from === order[r]).length}.`;
      }
    };
    this.grid.onmouseleave = () => this.grid.querySelectorAll(".hl").forEach((x) => x.classList.remove("hl"));
  }

  private renderSections(space: KsSpace, order: string[]): void {
    const m = sectionMatrix(space, order);
    const n = m.sections.length;
    this.grid.className = "ks-dsm-grid sections";
    this.grid.style.setProperty("--n", String(n));
    this.grid.style.setProperty("--cell", "44px");
    this.grid.replaceChildren();
    this.grid.append(h("div", "ks-dsm-corner", "Section (row relies on column)"), h("div", "ks-dsm-lvlh", "Size"));
    m.sections.forEach((_, c) => {
      const hd = h("div", "ks-dsm-colh", String(c + 1));
      hd.dataset.c = String(c);
      this.grid.append(hd);
    });
    m.sections.forEach((s, r) => {
      const label = h("div", "ks-dsm-rowh");
      label.dataset.r = String(r);
      label.append(h("span", "num", String(r + 1)), h("span", "txt", s.label));
      this.grid.append(label, h("div", "ks-dsm-lvl", String(s.size)));
      for (let c = 0; c < n; c++) {
        const d = h("div", "ks-dsm-cell");
        d.dataset.r = String(r);
        d.dataset.c = String(c);
        if (r === c) d.classList.add("diag");
        const k = m.counts[r][c];
        if (k) {
          d.classList.add("mark", "count");
          if (c > r) d.classList.add("feedback");
          d.textContent = String(k);
        }
        this.grid.append(d);
      }
    });
    this.grid.onmouseover = (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>("[data-r][data-c]");
      this.grid.querySelectorAll(".hl").forEach((x) => x.classList.remove("hl"));
      if (!t) return;
      const r = Number(t.dataset.r), c = Number(t.dataset.c);
      this.grid.querySelectorAll(`[data-r="${r}"], [data-c="${c}"]`).forEach((x) => x.classList.add("hl"));
      const k = m.counts[r][c];
      this.info.textContent = r === c
        ? `${m.sections[r].label}: ${m.sections[r].size} concepts`
        : k
          ? `${m.sections[r].label} relies on ${m.sections[c].label} (${k} link${k === 1 ? "" : "s"})${c > r ? ", but that section comes later: a backward dependency." : "."}`
          : `${m.sections[r].label} doesn't rely on ${m.sections[c].label}.`;
    };
    this.grid.onmouseleave = () => this.grid.querySelectorAll(".hl").forEach((x) => x.classList.remove("hl"));
  }
}
