/**
 * Draws one scene at a given state on a 1600×900 stage (scaled to fit by the caller with fitStage).
 * Shared by Storyboard's preview and the scene player, so both look the same. HTML for now; the video
 * export (video.ts) snapshots this same stage, so videos look the same too. See docs/presentation-plan.md.
 */
import { GraphCanvas } from "./canvas";
import { isDigression, orderedGroups } from "./model";
import type { KsElement, KsScene, KsSpace, SceneLayout } from "./model";
import { elementText, type SceneState } from "./presentation";

export const STAGE_W = 1600, STAGE_H = 900;

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
};

export interface StageOptions {
  /** Draw elements that aren't shown yet as ghosts (editing). */
  showHidden?: boolean;
  /** Fade in elements that appear since the last render of the same scene (playback). */
  animate?: boolean;
}

export class SceneStage {
  readonly el: HTMLDivElement;
  private canvas = new GraphCanvas({ editable: false, autoFit: true });
  private mapKey = "";
  private lastScene = "";
  private lastVisible = new Set<string>();
  private pendingFit = false;

  constructor() {
    this.canvas.setSlideArrangement(true);
    this.el = h("div", "ks-scene-stage");
  }

  render(space: KsSpace, s: KsScene, st: SceneState, opts: StageOptions = {}): void {
    const layout: SceneLayout = s.layout ?? "map-right";
    const sameScene = this.lastScene === s.id;
    const fresh = (id: string) => !!opts.animate && sameScene && !this.lastVisible.has(id);
    this.el.className = `ks-scene-stage ks-scene-layout-${layout}`;
    this.el.replaceChildren();
    const text = h("div", "ks-stage-text");
    let ul: HTMLUListElement | null = null;
    const vis = (e: KsElement, node: HTMLElement) => {
      if (!st.visible.has(e.id)) {
        if (!opts.showHidden) return null;
        node.classList.add("ks-stage-ghost");
      } else if (fresh(e.id)) node.classList.add("ks-stage-enter");
      node.dataset.el = e.id;
      return node;
    };
    if (s.kind === "concept" && s.source.items?.[0]) {
      const it = space.items.find((i) => i.id === s.source.items![0]);
      if (it && isDigression(it)) text.append(h("p", "ks-stage-kicker", "Optional side note"));
    }
    for (const e of s.elements) {
      if (e.type !== "bullet") ul = null;
      if (e.type === "map") continue;
      const t = elementText(space, e);
      let node: HTMLElement | null = null;
      if (e.type === "heading") node = vis(e, h("h2", "ks-stage-h", t));
      else if (e.type === "text") node = vis(e, h("p", "ks-stage-p", t));
      else if (e.type === "bullet") {
        const li = vis(e, h("li", "", t));
        if (!li) continue;
        ul ??= text.appendChild(h("ul", "ks-stage-ul"));
        ul.append(li);
        continue;
      } else if (e.type === "list") {
        const box = h("ul", "ks-stage-list");
        for (const line of t.split("\n").filter((x) => x.trim())) box.append(h("li", "", line));
        node = vis(e, box);
      } else if (e.type === "callout") {
        const box = h("div", "ks-stage-callout");
        if (e.label) box.append(h("span", "ks-stage-callout-label", e.label));
        box.append(h("p", "", t));
        node = vis(e, box);
      } else if (e.type === "challenge") {
        const answered = st.answered.has(e.id);
        node = vis(e, this.challengeBox(space, e, answered));
        if (node && answered && opts.animate && sameScene && !this.lastVisible.has(`${e.id}:answered`)) node.classList.add("ks-stage-answered-now");
      }
      if (node) text.append(node);
    }
    const mapEl = s.elements.find((e) => e.type === "map");
    if (layout !== "map-full") this.el.append(text);
    if (mapEl && layout !== "text" && (st.visible.has(mapEl.id) || opts.showHidden)) {
      const box = h("div", "ks-stage-map" + (st.visible.has(mapEl.id) ? "" : " ks-stage-ghost"));
      this.drawMap(space, s, layout, st.focus, st.highlight);
      box.append(this.canvas.el);
      this.el.append(box);
      if (layout === "map-full") {
        const over = h("div", "ks-stage-overlay");
        over.append(...text.childNodes);
        this.el.append(over);
      }
    } else this.mapKey = "";
    this.lastScene = s.id;
    this.lastVisible = new Set([...st.visible, ...[...st.answered].map((id) => `${id}:answered`)]);
  }

  private challengeBox(space: KsSpace, e: KsElement, answered: boolean): HTMLElement {
    const box = h("div", "ks-stage-challenge");
    const key = e.ref?.replace(/^challenge:/, "") ?? "";
    const [itemId, chId] = key.split("/");
    const c = space.items.find((i) => i.id === itemId)?.challenges?.find((x) => x.id === chId);
    if (!c) {
      box.append(h("p", "", e.text ?? "(question not found)"));
      return box;
    }
    if (c.scenario) box.append(h("p", "ks-stage-scenario", c.scenario));
    box.append(h("p", "ks-stage-q", c.prompt));
    if (c.type === "sata") box.append(h("p", "ks-stage-hint", "Select all that apply."));
    const opts = c.options ?? [];
    if (opts.length) {
      const ol = h("ol", "ks-stage-opts");
      opts.forEach((o, i) => {
        const li = h("li", answered && o.correct ? "is-correct" : "");
        li.append(h("span", "ks-challenge-letter", "ABCDEFGHIJ"[i] ?? String(i + 1)), h("span", "", o.text));
        ol.append(li);
      });
      box.append(ol);
    }
    if (answered && (c.type === "case" || c.type === "recall") && c.answer) box.append(h("p", "ks-stage-answer", c.answer));
    if (answered && c.explanation) box.append(h("p", "ks-stage-expl", c.explanation));
    return box;
  }

  /**
   * The map with the focused concepts' (or sections') sections open and the rest folded, as in Present.
   * A new scene, focus or layout rebuilds and refits it; a new highlight only recolours it.
   */
  private drawMap(space: KsSpace, s: KsScene, layout: SceneLayout, focus: string[], highlight: string[]): void {
    const items = highlight.filter((id) => space.items.some((i) => i.id === id));
    const hl = { current: items[0] ?? null, ready: new Set(items) };
    const key = `${s.id}|${layout}|${focus.join(",")}|${space.updated}`;
    if (key === this.mapKey) {
      this.canvas.setHighlight(hl);
      return;
    }
    this.mapKey = key;
    const groupOf = (id: string) => space.items.find((i) => i.id === id)?.group ?? (space.groups?.some((g) => g.id === id) ? id : undefined);
    const open = new Set(focus.map(groupOf).filter((g): g is string => !!g));
    this.canvas.setFold(orderedGroups(space).map((g) => g.id).filter((g) => !open.has(g)));
    this.canvas.setFocus(null);
    this.canvas.setData(space, { highlight: hl });
    // Refit after layout: the canvas keeps its size between scenes, so it won't refit by itself.
    this.pendingFit = true;
    requestAnimationFrame(() => this.settle());
  }

  /** Do any pending map fit now (the video painter can't wait for an animation frame). */
  settle(): void {
    if (!this.pendingFit) return;
    this.pendingFit = false;
    this.canvas.fit(1.4);
  }
}

/** Scale and centre a 1600×900 stage (or a copy of one) inside `wrap`. */
export function fitStage(wrap: HTMLElement, stage: HTMLElement): void {
  const W = wrap.clientWidth, H = wrap.clientHeight;
  if (!W || !H) return;
  const k = Math.min(W / STAGE_W, H / STAGE_H);
  stage.style.transform = `translate(${(W - STAGE_W * k) / 2}px, ${(H - STAGE_H * k) / 2}px) scale(${k})`;
}
