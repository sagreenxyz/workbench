import { icons, iconEl } from "../../shell/icons";
import { GraphCanvas } from "./canvas";
import { isDigression, orderedGroups, Relations, type KsSpace } from "./model";

type Slide =
  | { kind: "title" }
  | { kind: "overview" }
  | { kind: "section"; groupId: string; number: number; revisit: boolean }
  | { kind: "item"; id: string; step: number; digression: boolean }
  | { kind: "summary" };

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
};

/** Render notes: blank lines split paragraphs; lines starting with "- " or "* " become bullets. */
export function renderNotes(notes: string): HTMLElement {
  const box = h("div", "ks-notes");
  let list: HTMLUListElement | null = null;
  let para: string[] = [];
  const flushPara = () => {
    if (para.length) box.append(h("p", "", para.join(" ")));
    para = [];
  };
  for (const raw of notes.split("\n")) {
    const line = raw.trim();
    const bullet = /^[-*•]\s+(.*)$/.exec(line);
    if (bullet) {
      flushPara();
      list ??= box.appendChild(h("ul"));
      list.append(h("li", "", bullet[1]));
    } else if (!line) {
      flushPara();
      list = null;
    } else {
      list = null;
      para.push(line);
    }
  }
  flushPara();
  return box;
}

/**
 * Present mode: a full-screen walk through the instruction sequence.
 * Each concept gets a slide with its notes and the map, showing what came before.
 */
export class Presenter {
  private overlay: HTMLDivElement;
  private stage: HTMLDivElement;
  private counter: HTMLSpanElement;
  private progress: HTMLDivElement;
  private canvas: GraphCanvas;
  private slides: Slide[] = [];
  private index = 0;
  private includeDigressions = true;
  private digToggle!: HTMLButtonElement;
  private wasFullscreen = false;
  private onFsChange = () => {
    if (document.fullscreenElement === this.overlay) this.wasFullscreen = true;
    else if (this.wasFullscreen) this.stop();
  };

  constructor(
    private host: HTMLElement,
    private space: KsSpace,
    private onStop: () => void,
  ) {
    this.buildSlides();
    this.overlay = h("div", "ks-present");
    this.overlay.tabIndex = -1;
    this.overlay.setAttribute("role", "dialog");
    this.overlay.setAttribute("aria-label", `Presentation: ${space.title}`);
    this.stage = h("div", "ks-stage");
    const footer = h("div", "ks-present-footer");
    this.progress = h("div", "ks-present-progress");
    const bar = h("div", "ks-present-bar");
    bar.append(this.progress);
    const prev = h("button", "ks-present-btn", "‹");
    prev.title = "Previous (←)";
    prev.setAttribute("aria-label", "Previous slide");
    prev.addEventListener("click", (e) => { e.stopPropagation(); this.go(this.index - 1); });
    const next = h("button", "ks-present-btn", "›");
    next.title = "Next (→ or Space)";
    next.setAttribute("aria-label", "Next slide");
    next.addEventListener("click", (e) => { e.stopPropagation(); this.go(this.index + 1); });
    this.counter = h("span", "ks-present-counter");
    const exit = h("button", "ks-present-btn ks-present-exit");
    exit.title = "Exit (Esc)";
    exit.setAttribute("aria-label", "Exit presentation");
    exit.append(iconEl(icons.close));
    exit.addEventListener("click", (e) => { e.stopPropagation(); this.stop(); });
    this.digToggle = h("button", "ks-present-toggle");
    this.digToggle.title = "Show or skip optional digression slides (D)";
    this.digToggle.addEventListener("click", (e) => { e.stopPropagation(); this.toggleDigressions(); });
    this.digToggle.hidden = !space.items.some(isDigression);
    footer.append(prev, this.counter, next, this.digToggle, h("span", "ks-present-title", space.title), exit);
    this.overlay.append(this.stage, bar, footer);

    this.canvas = new GraphCanvas({ editable: false, autoFit: true });

    this.overlay.addEventListener("keydown", (e) => {
      const k = e.key;
      if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].includes(k)) this.go(this.index + 1);
      else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(k)) this.go(this.index - 1);
      else if (k === "Home") this.go(0);
      else if (k === "End") this.go(this.slides.length - 1);
      else if (k === "Escape") this.stop();
      else if (k === "d" || k === "D") this.toggleDigressions();
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
    this.stage.addEventListener("click", (e) => {
      if ((e.target as Element).closest("button, a, .ks-canvas")) return;
      this.go(this.index + 1);
    });
  }

  private buildSlides(): void {
    const byId = new Map(this.space.items.map((i) => [i.id, i]));
    const groupIds = new Set((this.space.groups ?? []).map((g) => g.id));
    const sectionNo = new Map(orderedGroups(this.space).map((g, i) => [g.id, i + 1]));
    const seen = new Set<string>();
    let step = 0;
    let lastGroup: string | undefined;
    const items: Slide[] = [];
    for (const id of this.space.sequence) {
      const it = byId.get(id);
      const digression = isDigression(it);
      if (digression && !this.includeDigressions) continue;
      // A section slide opens each group (again, if the sequence comes back to it).
      const g = it?.group && groupIds.has(it.group) ? it.group : undefined;
      if (g && g !== lastGroup) {
        items.push({ kind: "section", groupId: g, number: sectionNo.get(g) ?? 0, revisit: seen.has(g) });
        seen.add(g);
      }
      lastGroup = g;
      items.push({ kind: "item", id, step: digression ? step : ++step, digression });
    }
    this.slides = [{ kind: "title" }, { kind: "overview" }, ...items, { kind: "summary" }];
  }

  private toggleDigressions(): void {
    if (!this.space.items.some(isDigression)) return;
    const current = this.slides[this.index];
    this.includeDigressions = !this.includeDigressions;
    this.buildSlides();
    // Stay on the same slide, or the nearest core slide before a hidden digression.
    if (current.kind === "item") {
      let i = this.slides.findIndex((s) => s.kind === "item" && s.id === current.id);
      if (i < 0) {
        const seq = this.space.sequence;
        for (let j = seq.indexOf(current.id); j >= 0 && i < 0; j--) {
          i = this.slides.findIndex((s) => s.kind === "item" && s.id === seq[j]);
        }
      }
      this.index = Math.max(1, i);
    } else if (current.kind === "summary") {
      this.index = this.slides.length - 1;
    } else if (current.kind === "section") {
      const i = this.slides.findIndex((s) => s.kind === "section" && s.groupId === current.groupId);
      if (i >= 0) this.index = i;
    }
    this.index = Math.min(this.index, this.slides.length - 1);
    this.render();
  }

  start(): void {
    this.host.append(this.overlay);
    document.addEventListener("fullscreenchange", this.onFsChange);
    this.overlay.requestFullscreen?.().catch(() => {
      /* Fullscreen refused (e.g. in an iframe): present inside the tab instead. */
    });
    this.render();
    this.overlay.focus();
  }

  stop(): void {
    document.removeEventListener("fullscreenchange", this.onFsChange);
    if (document.fullscreenElement === this.overlay) void document.exitFullscreen().catch(() => {});
    this.overlay.remove();
    this.onStop();
  }

  private go(i: number): void {
    const n = Math.max(0, Math.min(this.slides.length - 1, i));
    if (n === this.index) return;
    this.index = n;
    this.render();
  }

  private label(id: string): string {
    return this.space.items.find((i) => i.id === id)?.label || "Untitled";
  }

  private render(): void {
    const slide = this.slides[this.index];
    this.counter.textContent = `${this.index + 1} / ${this.slides.length}`;
    this.digToggle.textContent = this.includeDigressions ? "Digressions: shown" : "Digressions: skipped";
    this.digToggle.classList.toggle("off", !this.includeDigressions);
    this.progress.style.width = `${((this.index + 1) / this.slides.length) * 100}%`;
    const s = this.space;
    const nDig = s.items.filter(isDigression).length;
    const total = s.sequence.length - nDig;
    const el = h("div", `ks-slide ks-slide-${slide.kind}`);

    if (slide.kind !== "item") this.canvas.setFocus(null);
    // Folding: overview and summary show every group folded; a concept or section slide
    // unfolds only its own group, so large maps stay readable.
    const allGroups = (s.groups ?? []).map((g) => g.id);
    const ownGroup = slide.kind === "item" ? s.items.find((i) => i.id === slide.id)?.group : slide.kind === "section" ? slide.groupId : undefined;
    this.canvas.setFold(allGroups.length ? allGroups.filter((g) => g !== ownGroup) : null);
    if (slide.kind === "title") {
      el.append(h("p", "ks-kicker", "Knowledge map"), h("h1", "", s.title || "Untitled"));
      if (s.description) el.append(h("p", "ks-lede", s.description));
      el.append(h("p", "ks-meta", `${total} concept${total === 1 ? "" : "s"}${nDig ? ` · ${nDig} optional digression${nDig === 1 ? "" : "s"}` : ""} · ${s.edges.length} prerequisite link${s.edges.length === 1 ? "" : "s"}`));
      el.append(h("p", "ks-hint", "Press → or Space to begin"));
    } else if (slide.kind === "overview") {
      const head = h("header", "ks-slide-head");
      head.append(h("p", "ks-kicker", "The big picture"), h("h2", "", "How the concepts connect"));
      head.append(h("p", "ks-lede", nDig
        ? "Arrows point from a concept to the ones that build on it. Dashed boxes are optional digressions."
        : "Arrows point from a concept to the ones that build on it."));
      const map = h("div", "ks-slide-map");
      this.canvas.setData(s, { highlight: {} });
      map.append(this.canvas.el);
      el.append(head, map);
    } else if (slide.kind === "section") {
      const g = s.groups?.find((x) => x.id === slide.groupId);
      const shown = new Set(this.slides.flatMap((x) => (x.kind === "item" ? [x.id] : [])));
      const members = s.sequence.filter((id) => shown.has(id) && s.items.find((i) => i.id === id)?.group === slide.groupId);
      const first = this.slides.findIndex((x) => x === slide);
      const before = new Set(this.slides.slice(0, first).flatMap((x) => (x.kind === "item" ? [x.id] : [])));
      const text = h("div", "ks-slide-text");
      const nSections = orderedGroups(s).length;
      text.append(
        h("p", "ks-kicker", slide.revisit ? "Continuing section" : `Section ${slide.number} of ${nSections}`),
        h("h2", "", g?.label ?? "Section"),
        h("p", "ks-builds-label", `${members.length} concept${members.length === 1 ? "" : "s"} in this section`),
      );
      const ol = h("ol", "ks-section-list");
      for (const id of members) {
        const li = h("li", isDigression(s.items.find((i) => i.id === id)) ? "digression" : "", this.label(id));
        ol.append(li);
      }
      text.append(ol);
      const map = h("div", "ks-slide-map");
      this.canvas.setFocus(s.items.length > 14 ? members : null);
      this.canvas.setData(s, { highlight: { mastered: before, ready: new Set(members), dimOthers: true } });
      map.append(this.canvas.el);
      el.classList.add("ks-slide-item");
      el.append(text, map);
    } else if (slide.kind === "item") {
      const rel = new Relations(s);
      const shown = new Set(this.slides.flatMap((x) => (x.kind === "item" ? [x.id] : [])));
      const seqPos = s.sequence.indexOf(slide.id);
      const before = new Set(s.sequence.slice(0, seqPos).filter((id) => shown.has(id)));
      const text = h("div", "ks-slide-text" + (slide.digression ? " ks-digression-slide" : ""));
      text.append(
        h("p", "ks-kicker", slide.digression ? "Digression · optional enrichment" : `Step ${slide.step} of ${total}`),
        h("h2", "", this.label(slide.id)),
      );
      const prereqs = rel.prereqs.get(slide.id) ?? [];
      if (prereqs.length) {
        const builds = h("div", "ks-builds");
        builds.append(h("span", "ks-builds-label", "Builds on"));
        for (const p of prereqs) builds.append(h("span", "ks-chip ks-chip-mastered", this.label(p)));
        text.append(builds);
      } else {
        text.append(h("p", "ks-builds-label", "A starting point: no prerequisites"));
      }
      const notes = s.items.find((i) => i.id === slide.id)?.notes ?? "";
      if (notes.trim()) text.append(renderNotes(notes));
      const unlocks = (rel.dependents.get(slide.id) ?? []).filter((d) => !before.has(d) && shown.has(d));
      if (unlocks.length) {
        const u = h("div", "ks-builds ks-unlocks");
        u.append(h("span", "ks-builds-label", "Leads to"));
        for (const d of unlocks) u.append(h("span", "ks-chip", this.label(d)));
        text.append(u);
      }
      const map = h("div", "ks-slide-map");
      // Large maps: frame the concept and its direct neighbours so labels stay readable.
      const neighbours = [slide.id, ...prereqs, ...(rel.dependents.get(slide.id) ?? []).filter((d) => shown.has(d))];
      this.canvas.setFocus(s.items.length > 14 ? neighbours : null);
      this.canvas.setData(s, { highlight: { mastered: before, current: slide.id, dimOthers: true } });
      map.append(this.canvas.el);
      el.append(text, map);
    } else {
      const head = h("header", "ks-slide-head");
      head.append(h("p", "ks-kicker", "Summary"), h("h2", "", `${total} concept${total === 1 ? "" : "s"} covered`));
      if (nDig) head.append(h("p", "ks-lede", this.includeDigressions ? `Plus ${nDig} optional digression${nDig === 1 ? "" : "s"} for enrichment.` : `${nDig} optional digression${nDig === 1 ? " was" : "s were"} skipped.`));
      const map = h("div", "ks-slide-map");
      const shownIds = this.slides.flatMap((x) => (x.kind === "item" ? [x.id] : []));
      this.canvas.setData(s, { highlight: { mastered: new Set(shownIds) } });
      map.append(this.canvas.el);
      el.append(head, map);
    }
    this.stage.replaceChildren(el);
    requestAnimationFrame(() => this.canvas.fit(1.4));
  }
}
