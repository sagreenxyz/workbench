import { icons, iconEl } from "../../shell/icons";
import { GraphCanvas } from "./canvas";
import { Relations, type KsSpace } from "./model";

type Slide =
  | { kind: "title" }
  | { kind: "overview" }
  | { kind: "item"; id: string; step: number }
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
  private slides: Slide[];
  private index = 0;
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
    this.slides = [
      { kind: "title" },
      { kind: "overview" },
      ...space.sequence.map((id, i) => ({ kind: "item" as const, id, step: i + 1 })),
      { kind: "summary" },
    ];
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
    footer.append(prev, this.counter, next, h("span", "ks-present-title", space.title), exit);
    this.overlay.append(this.stage, bar, footer);

    this.canvas = new GraphCanvas({ editable: false, autoFit: true });

    this.overlay.addEventListener("keydown", (e) => {
      const k = e.key;
      if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].includes(k)) this.go(this.index + 1);
      else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(k)) this.go(this.index - 1);
      else if (k === "Home") this.go(0);
      else if (k === "End") this.go(this.slides.length - 1);
      else if (k === "Escape") this.stop();
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
    this.stage.addEventListener("click", (e) => {
      if ((e.target as Element).closest("button, a, .ks-canvas")) return;
      this.go(this.index + 1);
    });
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
    this.progress.style.width = `${((this.index + 1) / this.slides.length) * 100}%`;
    const s = this.space;
    const total = s.sequence.length;
    const el = h("div", `ks-slide ks-slide-${slide.kind}`);

    if (slide.kind === "title") {
      el.append(h("p", "ks-kicker", "Knowledge map"), h("h1", "", s.title || "Untitled"));
      if (s.description) el.append(h("p", "ks-lede", s.description));
      el.append(h("p", "ks-meta", `${total} concept${total === 1 ? "" : "s"} · ${s.edges.length} prerequisite link${s.edges.length === 1 ? "" : "s"}`));
      el.append(h("p", "ks-hint", "Press → or Space to begin"));
    } else if (slide.kind === "overview") {
      const head = h("header", "ks-slide-head");
      head.append(h("p", "ks-kicker", "The big picture"), h("h2", "", "How the concepts connect"));
      head.append(h("p", "ks-lede", "Arrows point from a concept to the ones that build on it."));
      const map = h("div", "ks-slide-map");
      this.canvas.setData(s, { highlight: {} });
      map.append(this.canvas.el);
      el.append(head, map);
    } else if (slide.kind === "item") {
      const rel = new Relations(s);
      const before = new Set(s.sequence.slice(0, slide.step - 1));
      const text = h("div", "ks-slide-text");
      text.append(h("p", "ks-kicker", `Step ${slide.step} of ${total}`), h("h2", "", this.label(slide.id)));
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
      const unlocks = (rel.dependents.get(slide.id) ?? []).filter((d) => !before.has(d));
      if (unlocks.length) {
        const u = h("div", "ks-builds ks-unlocks");
        u.append(h("span", "ks-builds-label", "Leads to"));
        for (const d of unlocks) u.append(h("span", "ks-chip", this.label(d)));
        text.append(u);
      }
      const map = h("div", "ks-slide-map");
      this.canvas.setData(s, { highlight: { mastered: before, current: slide.id, dimOthers: true } });
      map.append(this.canvas.el);
      el.append(text, map);
    } else {
      const head = h("header", "ks-slide-head");
      head.append(h("p", "ks-kicker", "Summary"), h("h2", "", `${total} concept${total === 1 ? "" : "s"} covered`));
      const map = h("div", "ks-slide-map");
      this.canvas.setData(s, { highlight: { mastered: new Set(s.sequence) } });
      map.append(this.canvas.el);
      el.append(head, map);
    }
    this.stage.replaceChildren(el);
    requestAnimationFrame(() => this.canvas.fit(1.4));
  }
}
