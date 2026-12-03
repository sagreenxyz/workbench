/**
 * Storyboard mode: edit a space's presentation (scenes, their elements, the narration script and cues).
 * Main area: scene list, stage preview at the selected beat, script editor. The Design side panel shows
 * the selected scene's properties and elements (renderPanel). Data rules live in presentation.ts.
 */
import { icons, iconEl } from "../../shell/icons";
import { GraphCanvas } from "./canvas";
import { isDigression, orderedGroups } from "./model";
import type { CueAction, ElementType, KsBeat, KsCue, KsElement, KsScene, KsSpace, SceneLayout, TransitionType } from "./model";
import {
  addCustomScene, beatMs, DEFAULT_TRANSITION, DEFAULT_WPM, deleteScene, elementText, formatDuration, markEdited, mergeWithNext,
  moveScene, rebuildScene, refreshCustomHash, resolveRef, sceneNotes, sceneStateAt, sceneStatuses, sceneTitle, splitScene,
} from "./presentation";
import { Narrator, speechAvailable } from "./narration";

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
};

export interface StoryboardHost {
  readonly space: KsSpace;
  /** Called once at the start of each editing session (for undo). */
  beginEdit(): void;
  /** Save after an edit; `panel` re-renders the side panel too. */
  changed(panel?: boolean): void;
  /** The selected scene changed: re-render the side panel. */
  selectionChanged(): void;
  notify(message: string, kind?: "info" | "error"): void;
  generate(): void;
  /** The side panel (right pane): whether it shows, and show or hide it. */
  sidePanelVisible(): boolean;
  setSidePanelVisible(visible: boolean): void;
  /** Per-browser preferences. */
  pref<T>(key: string, fallback: T): T;
  setPref(key: string, value: unknown): void;
}

const STAGE_W = 1600, STAGE_H = 900;
const CUE_LABELS: Record<CueAction, string> = { reveal: "Show", hide: "Hide", highlight: "Highlight", focus: "Frame map on", answer: "Show answer" };
const TYPE_LABELS: Record<ElementType, string> = { heading: "Heading", text: "Paragraph", bullet: "Bullet", list: "List", callout: "Callout", challenge: "Question", map: "Map" };

export class StoryboardView {
  readonly el: HTMLDivElement;
  private list: HTMLOListElement;
  private main: HTMLDivElement;
  private stageWrap: HTMLDivElement;
  private stage: HTMLDivElement;
  private beatBar: HTMLDivElement;
  private script: HTMLDivElement;
  private canvas = new GraphCanvas({ editable: false, autoFit: true });
  private narrator = new Narrator();
  sceneId: string | null = null;
  beat = 0;
  private showHidden = false;
  private editing = false;
  private playing = false;

  constructor(private host: StoryboardHost) {
    this.canvas.setSlideArrangement(true);
    this.el = h("div", "ks-story");
    const side = h("div", "ks-story-side");
    const bar = h("div", "ks-story-bar");
    const btn = (label: string, title: string, run: () => void, icon?: string) => {
      const b = h("button", "ks-tool");
      if (icon) b.append(iconEl(icon));
      b.append(h("span", "", label));
      b.title = title;
      b.addEventListener("click", run);
      return b;
    };
    bar.append(
      btn("Scene", "Add a scene of your own after the selected one", () => this.addScene(), icons.newFile),
      btn("Split", "Split the selected scene before the selected beat", () => this.split()),
      btn("Merge ↓", "Merge the selected scene with the next one", () => this.merge()),
      btn("↑", "Move the scene earlier", () => this.move(-1)),
      btn("↓", "Move the scene later", () => this.move(1)),
      btn("Delete", "Delete the selected scene", () => this.remove()),
    );
    this.list = h("ol", "ks-story-list");
    this.list.tabIndex = 0;
    this.list.setAttribute("aria-label", "Scenes");
    this.list.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const scenes = this.scenes();
      const i = scenes.findIndex((s) => s.id === this.sceneId);
      const next = scenes[Math.max(0, Math.min(scenes.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
      if (next) this.selectScene(next.id);
    });
    side.append(bar, this.list);

    this.main = h("div", "ks-story-main");
    this.stageWrap = h("div", "ks-stage-wrap");
    this.stage = h("div", "ks-stage");
    this.stageWrap.append(this.stage);
    new ResizeObserver(() => this.scaleStage()).observe(this.stageWrap);
    this.beatBar = h("div", "ks-beat-bar");
    this.script = h("div", "ks-script");
    this.main.append(this.stageWrap, this.beatBar, this.script);
    this.el.append(side, this.main);
    this.setSceneListVisible(this.host.pref("storyboardList", true), false);
  }

  /** Show or hide the scene list (left pane); remembered per browser. */
  setSceneListVisible(visible: boolean, save = true): void {
    this.el.classList.toggle("ks-story-nolist", !visible);
    if (save) this.host.setPref("storyboardList", visible);
    this.renderPaneToggles();
  }

  private paneToggles = h("span", "ks-pane-toggles");

  /** Toggles for the scene list and the side panel, at the right of the beat bar (or the empty state). */
  renderPaneToggles(): void {
    const listOn = !this.el.classList.contains("ks-story-nolist");
    const panelOn = this.host.sidePanelVisible();
    const mk = (icon: string, on: boolean, name: string, keys: string, run: () => void) => {
      const b = h("button", "ks-tool ks-pane-toggle" + (on ? " on" : ""));
      b.append(iconEl(icon));
      const t = `${on ? "Hide" : "Show"} ${name} (${keys})`;
      b.title = t;
      b.setAttribute("aria-label", t);
      b.setAttribute("aria-pressed", String(on));
      b.addEventListener("click", run);
      return b;
    };
    this.paneToggles.replaceChildren(
      mk(icons.layoutLeft, listOn, "scene list", "Alt+B", () => this.setSceneListVisible(!listOn)),
      mk(icons.layoutRight, panelOn, "side panel", "Ctrl+Alt+B", () => {
        this.host.setSidePanelVisible(!panelOn);
        this.renderPaneToggles();
      }),
    );
  }

  toggleSceneList(): void {
    this.setSceneListVisible(this.el.classList.contains("ks-story-nolist"));
  }

  private scenes(): KsScene[] {
    return this.host.space.presentation?.scenes ?? [];
  }

  scene(): KsScene | undefined {
    return this.scenes().find((s) => s.id === this.sceneId);
  }

  /** Re-render everything (after mode switch, undo, regeneration). */
  render(): void {
    const scenes = this.scenes();
    if (!this.host.space.presentation) {
      this.stopSpeaking();
      this.list.replaceChildren();
      this.main.replaceChildren(this.emptyState());
      return;
    }
    if (!this.main.contains(this.stageWrap)) this.main.replaceChildren(this.stageWrap, this.beatBar, this.script);
    if (!scenes.some((s) => s.id === this.sceneId)) {
      this.sceneId = scenes[0]?.id ?? null;
      this.beat = 0;
    }
    this.renderList();
    this.renderScene();
  }

  private emptyState(): HTMLElement {
    const box = h("div", "ks-story-empty");
    box.append(
      h("h3", "", "No presentation yet"),
      h("p", "", "Generate a draft from this map: one scene per step, the notes as narration, bullets revealed as they're spoken, and challenges where Present shows them. You can then edit scenes, split or merge them, and write your own."),
    );
    const gen = h("button", "wb-button primary", "Generate draft presentation");
    gen.addEventListener("click", () => this.host.generate());
    box.append(gen);
    this.renderPaneToggles();
    const wrap = h("div", "ks-story-emptywrap");
    const bar = h("div", "ks-beat-bar");
    bar.append(h("span", "ks-beat-dur"), this.paneToggles);
    wrap.append(bar, box);
    return wrap;
  }

  private renderList(): void {
    const statuses = sceneStatuses(this.host.space);
    const p = this.host.space.presentation!;
    const wpm = p.settings?.wpm ?? DEFAULT_WPM;
    this.list.replaceChildren();
    let t = 0;
    for (const s of p.scenes) {
      const li = h("li", "ks-story-row" + (s.id === this.sceneId ? " selected" : ""));
      li.dataset.id = s.id;
      const st = statuses.get(s.id) ?? "ok";
      const ms = s.script.reduce((n, b) => n + beatMs(b, wpm), 0);
      li.append(
        h("span", `ks-scene-kind ks-scene-k-${s.kind}`, s.kind),
        h("span", "ks-story-title", sceneTitle(this.host.space, s)),
        h("span", "ks-story-time", formatClock(t)),
      );
      if (s.edited) li.append(h("span", "ks-scene-flag ks-scene-edited", "edited"));
      if (st !== "ok") li.append(h("span", `ks-scene-flag ks-scene-${st}`, st));
      li.title = `${s.script.length} beat${s.script.length === 1 ? "" : "s"} · ${formatDuration(ms)}` + (st === "changed" ? " · content changed since built" : st === "orphaned" ? " · its content is gone" : "");
      li.addEventListener("click", () => this.selectScene(s.id));
      this.list.append(li);
      t += ms + ((s.transition ?? p.settings?.transition ?? DEFAULT_TRANSITION).ms ?? 0);
    }
    this.list.querySelector(".selected")?.scrollIntoView({ block: "nearest" });
  }

  selectScene(id: string, beat = 0): void {
    this.stopSpeaking();
    this.sceneId = id;
    this.beat = beat;
    this.editing = false;
    for (const li of this.list.children) (li as HTMLElement).classList.toggle("selected", (li as HTMLElement).dataset.id === id);
    this.list.querySelector(".selected")?.scrollIntoView({ block: "nearest" });
    this.renderScene();
    this.host.selectionChanged();
  }

  private renderScene(): void {
    const s = this.scene();
    if (!s) {
      this.stage.replaceChildren();
      this.beatBar.replaceChildren();
      this.script.replaceChildren();
      return;
    }
    this.beat = Math.max(0, Math.min(this.beat, s.script.length - 1));
    this.renderStage();
    this.renderBeatBar();
    this.renderScript();
  }

  // ------------------------------------------------------------ stage

  private scaleStage(): void {
    const W = this.stageWrap.clientWidth, H = this.stageWrap.clientHeight;
    if (!W || !H) return;
    const k = Math.min(W / STAGE_W, H / STAGE_H);
    this.stage.style.transform = `translate(${(W - STAGE_W * k) / 2}px, ${(H - STAGE_H * k) / 2}px) scale(${k})`;
  }

  /** The scene as it looks during the selected beat. */
  renderStage(): void {
    const s = this.scene();
    if (!s) return;
    const space = this.host.space;
    const st = sceneStateAt(s, this.beat);
    const layout: SceneLayout = s.layout ?? "map-right";
    this.stage.className = `ks-stage ks-stage-${layout}`;
    this.stage.replaceChildren();
    const text = h("div", "ks-stage-text");
    let ul: HTMLUListElement | null = null;
    const vis = (e: KsElement, node: HTMLElement) => {
      if (!st.visible.has(e.id)) {
        if (!this.showHidden) return null;
        node.classList.add("ks-stage-ghost");
      }
      node.dataset.el = e.id;
      return node;
    };
    if (s.kind === "concept" && s.source.items?.[0]) {
      const it = space.items.find((i) => i.id === s.source.items![0]);
      if (it && isDigression(it)) text.append(h("p", "ks-stage-kicker", "Optional side note"));
    }
    for (const e of s.elements) {
      if (e.type !== "bullet") ul = null;
      const t = elementText(space, e);
      if (e.type === "map") continue;
      if (e.type === "heading") {
        const n = vis(e, h("h2", "ks-stage-h", t));
        if (n) text.append(n);
      } else if (e.type === "text") {
        const n = vis(e, h("p", "ks-stage-p", t));
        if (n) text.append(n);
      } else if (e.type === "bullet") {
        const li = vis(e, h("li", "", t));
        if (!li) continue;
        ul ??= text.appendChild(h("ul", "ks-stage-ul"));
        ul.append(li);
      } else if (e.type === "list") {
        const box = h("ul", "ks-stage-list");
        for (const line of t.split("\n").filter((x) => x.trim())) box.append(h("li", "", line));
        const n = vis(e, box);
        if (n) text.append(n);
      } else if (e.type === "callout") {
        const box = h("div", "ks-stage-callout");
        if (e.label) box.append(h("span", "ks-stage-callout-label", e.label));
        box.append(h("p", "", t));
        const n = vis(e, box);
        if (n) text.append(n);
      } else if (e.type === "challenge") {
        const n = vis(e, this.challengeBox(e, st.answered.has(e.id)));
        if (n) text.append(n);
      }
    }
    const mapEl = s.elements.find((e) => e.type === "map");
    if (layout !== "map-full") this.stage.append(text);
    if (mapEl && layout !== "text" && (st.visible.has(mapEl.id) || this.showHidden)) {
      const box = h("div", "ks-stage-map" + (st.visible.has(mapEl.id) ? "" : " ks-stage-ghost"));
      this.drawMap(st.focus, st.highlight);
      box.append(this.canvas.el);
      this.stage.append(box);
      // Refit after layout: the canvas keeps its size between scenes, so it won't refit by itself.
      requestAnimationFrame(() => this.canvas.fit(1.4));
      if (layout === "map-full") {
        const over = h("div", "ks-stage-overlay");
        over.append(...text.childNodes);
        this.stage.append(over);
      }
    }
    this.scaleStage();
  }

  private challengeBox(e: KsElement, answered: boolean): HTMLElement {
    const box = h("div", "ks-stage-challenge");
    const key = e.ref?.replace(/^challenge:/, "") ?? "";
    const [itemId, chId] = key.split("/");
    const c = this.host.space.items.find((i) => i.id === itemId)?.challenges?.find((x) => x.id === chId);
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

  /** The map with the focused concepts' (or sections') sections open and the rest folded, as in Present. */
  private drawMap(focus: string[], highlight: string[]): void {
    const space = this.host.space;
    const groupOf = (id: string) => space.items.find((i) => i.id === id)?.group ?? (space.groups?.some((g) => g.id === id) ? id : undefined);
    const open = new Set(focus.map(groupOf).filter((g): g is string => !!g));
    const all = orderedGroups(space).map((g) => g.id);
    this.canvas.setFold(all.filter((g) => !open.has(g)));
    this.canvas.setFocus(null);
    const items = highlight.filter((id) => space.items.some((i) => i.id === id));
    this.canvas.setData(space, { highlight: { current: items[0] ?? null, ready: new Set(items) } });
  }

  // ------------------------------------------------------------ beat bar and script

  private renderBeatBar(): void {
    const s = this.scene()!;
    const p = this.host.space.presentation!;
    const wpm = p.settings?.wpm ?? DEFAULT_WPM;
    this.beatBar.replaceChildren();
    const prev = h("button", "ks-tool", "‹");
    prev.title = "Previous beat";
    prev.disabled = this.beat <= 0;
    prev.addEventListener("click", () => this.goBeat(this.beat - 1));
    const next = h("button", "ks-tool", "›");
    next.title = "Next beat";
    next.disabled = this.beat >= s.script.length - 1;
    next.addEventListener("click", () => this.goBeat(this.beat + 1));
    const pos = h("span", "ks-beat-pos", s.script.length ? `Beat ${this.beat + 1} of ${s.script.length}` : "No beats");
    const total = s.script.reduce((n, b) => n + beatMs(b, wpm), 0);
    const dur = h("span", "ks-beat-dur", `Scene ${formatDuration(total)}`);
    this.beatBar.append(prev, pos, next, dur);
    if (speechAvailable) {
      const play = h("button", "ks-tool" + (this.playing ? " active" : ""), this.playing ? "■ Stop" : "▶ Play scene");
      play.title = "Read the scene aloud from the selected beat, moving through the beats";
      play.addEventListener("click", () => (this.playing ? this.stopSpeaking() : this.playFrom(this.beat)));
      this.beatBar.append(play);
    }
    const ghost = h("label", "ks-check");
    const cb = h("input");
    cb.type = "checkbox";
    cb.checked = this.showHidden;
    cb.addEventListener("change", () => {
      this.showHidden = cb.checked;
      this.renderStage();
    });
    ghost.append(cb, h("span", "", "Show hidden elements"));
    this.renderPaneToggles();
    this.beatBar.append(ghost, this.paneToggles);
  }

  private goBeat(i: number): void {
    const s = this.scene();
    if (!s) return;
    this.beat = Math.max(0, Math.min(s.script.length - 1, i));
    this.renderStage();
    this.renderBeatBar();
    for (const row of this.script.querySelectorAll<HTMLElement>(".ks-beat")) row.classList.toggle("current", Number(row.dataset.i) === this.beat);
    this.script.querySelector(".ks-beat.current")?.scrollIntoView({ block: "nearest" });
  }

  private playFrom(i: number): void {
    const s = this.scene();
    if (!s || !speechAvailable) return;
    if (i >= s.script.length) {
      this.stopSpeaking();
      return;
    }
    this.playing = true;
    this.goBeat(i);
    const beat = s.script[i];
    const after = () => {
      if (!this.playing || this.scene() !== s) return;
      window.setTimeout(() => this.playing && this.playFrom(i + 1), beat.pause ?? 250);
    };
    this.narrator.speak([beat.text], after);
  }

  stopSpeaking(): void {
    this.playing = false;
    this.narrator.stop();
    if (this.scene()) this.renderBeatBar();
  }

  /** One editing session = one undo step; edits mark the scene as edited. */
  private edit(s: KsScene, apply: () => void, { stage = true, panel = false, content = true } = {}): void {
    if (!this.editing) {
      this.host.beginEdit();
      this.editing = true;
    }
    const was = !!s.edited || !content;
    apply();
    // Layout and transition are presentation choices that regeneration never touches, so they don't count as edits.
    if (content) markEdited(s);
    refreshCustomHash(this.host.space, s);
    this.host.changed(panel);
    if (stage) this.renderStage();
    if (!was) {
      // First edit of this scene: show the "edited" flag, and the panel's Rebuild button unless the
      // designer is typing in the panel (re-rendering it would take the focus away).
      this.renderList();
      const a = document.activeElement;
      const typing = (a instanceof HTMLTextAreaElement || a instanceof HTMLInputElement) && !!a.closest(".ks-inspector");
      if (!panel && !typing) this.host.selectionChanged();
    }
  }

  private renderScript(): void {
    const s = this.scene()!;
    const p = this.host.space.presentation!;
    const wpm = p.settings?.wpm ?? DEFAULT_WPM;
    this.script.replaceChildren();
    s.script.forEach((b, i) => {
      const row = h("div", "ks-beat" + (i === this.beat ? " current" : ""));
      row.dataset.i = String(i);
      row.addEventListener("focusin", () => i !== this.beat && this.goBeat(i));
      row.addEventListener("click", (e) => {
        if ((e.target as HTMLElement).closest("button, select, input, textarea")) return;
        this.goBeat(i);
      });
      const head = h("div", "ks-beat-head");
      head.append(h("span", "ks-beat-n", String(i + 1)), h("code", "ks-beat-id", b.id), h("span", "ks-beat-ms", formatDuration(beatMs(b, wpm))));
      const tools = h("span", "ks-beat-tools");
      const tool = (label: string, title: string, run: () => void, disabled = false) => {
        const x = h("button", "ks-icon-btn", label);
        x.title = title;
        x.setAttribute("aria-label", title);
        x.disabled = disabled;
        x.addEventListener("click", run);
        tools.append(x);
      };
      if (speechAvailable) tool("▶", "Speak this beat", () => this.narrator.speak([b.text]));
      tool("↑", "Move beat up", () => this.moveBeat(i, -1), i === 0);
      tool("↓", "Move beat down", () => this.moveBeat(i, 1), i === s.script.length - 1);
      tool("+", "Add a beat after this one", () => this.addBeat(i));
      tool("✂", "Split the scene before this beat", () => {
        this.beat = i;
        this.split();
      }, i === 0);
      tool("×", "Delete this beat", () => this.deleteBeat(i), s.script.length <= 1);
      head.append(tools);
      const ta = h("textarea", "wb-input ks-beat-text");
      ta.value = b.text;
      ta.rows = Math.min(6, Math.max(1, Math.ceil(b.text.length / 90)));
      ta.setAttribute("aria-label", `Narration for beat ${i + 1}`);
      ta.addEventListener("focus", () => (this.editing = false));
      ta.addEventListener("input", () => {
        this.edit(s, () => (b.text = ta.value), { stage: false });
        (head.querySelector(".ks-beat-ms") as HTMLElement).textContent = formatDuration(beatMs(b, wpm));
      });
      ta.addEventListener("change", () => this.renderList());
      const cues = h("div", "ks-cues");
      (b.cues ?? []).forEach((c, ci) => cues.append(this.cueChip(s, b, c, ci)));
      cues.append(this.addCueControl(s, b));
      const pause = h("label", "ks-beat-pause");
      const pin = h("input", "wb-input");
      pin.type = "number";
      pin.min = "0";
      pin.step = "0.5";
      pin.value = String((b.pause ?? 0) / 1000);
      pin.setAttribute("aria-label", "Pause after this beat, in seconds");
      pin.addEventListener("focus", () => (this.editing = false));
      pin.addEventListener("change", () => {
        const v = Math.max(0, Number(pin.value) || 0);
        this.edit(s, () => {
          if (v) b.pause = Math.round(v * 1000);
          else delete b.pause;
        }, { stage: false });
        this.renderList();
      });
      pause.append(h("span", "", "Pause"), pin, h("span", "", "s"));
      cues.append(pause);
      row.append(head, ta, cues);
      this.script.append(row);
    });
  }

  private cueChip(s: KsScene, b: KsBeat, c: KsCue, ci: number): HTMLElement {
    const chip = h("span", "ks-cue");
    const what = c.target
      ? this.elementName(s, c.target)
      : (c.targets ?? []).map((id) => this.host.space.items.find((i) => i.id === id)?.label ?? this.host.space.groups?.find((g) => g.id === id)?.label ?? id).join(", ") || "nothing";
    const when = c.at === "end" ? " · at end" : typeof c.at === "number" && c.at > 0 ? ` · word ${c.at + 1}` : "";
    chip.append(h("span", "", `${CUE_LABELS[c.do]}: ${what}${when}`));
    const x = h("button", "ks-cue-x", "×");
    x.title = "Remove this cue";
    x.setAttribute("aria-label", "Remove this cue");
    x.addEventListener("click", () => {
      this.editing = false;
      this.edit(s, () => {
        b.cues!.splice(ci, 1);
        if (!b.cues!.length) delete b.cues;
      });
      this.renderScript();
    });
    chip.append(x);
    return chip;
  }

  private elementName(s: KsScene, id: string): string {
    const e = s.elements.find((x) => x.id === id);
    if (!e) return `${id} (missing)`;
    const t = elementText(this.host.space, e).replace(/\s+/g, " ").trim();
    return `${TYPE_LABELS[e.type]}${t ? ` "${t.length > 28 ? t.slice(0, 27) + "…" : t}"` : ""}`;
  }

  private addCueControl(s: KsScene, b: KsBeat): HTMLElement {
    const wrap = h("span", "ks-cue-add");
    const act = h("select", "wb-input");
    act.setAttribute("aria-label", "Add a cue");
    act.append(new Option("+ Cue…", ""));
    for (const a of Object.keys(CUE_LABELS) as CueAction[]) act.append(new Option(CUE_LABELS[a], a));
    const target = h("select", "wb-input");
    target.setAttribute("aria-label", "Cue target");
    target.hidden = true;
    const when = h("select", "wb-input");
    when.setAttribute("aria-label", "When in the beat");
    when.append(new Option("at start", "start"), new Option("at end", "end"));
    when.hidden = true;
    const add = h("button", "wb-button", "Add");
    add.hidden = true;
    act.addEventListener("change", () => {
      const a = act.value as CueAction | "";
      target.replaceChildren();
      if (a === "reveal" || a === "hide") for (const e of s.elements) target.append(new Option(this.elementName(s, e.id), e.id));
      else if (a === "answer") for (const e of s.elements.filter((x) => x.type === "challenge")) target.append(new Option(this.elementName(s, e.id), e.id));
      else if (a === "highlight" || a === "focus") {
        const space = this.host.space;
        const own = s.source.items ?? [];
        for (const id of own) target.append(new Option(space.items.find((i) => i.id === id)?.label ?? id, id));
        for (const g of orderedGroups(space)) target.append(new Option(`Section: ${g.label}`, g.id));
        for (const id of space.sequence) if (!own.includes(id)) target.append(new Option(space.items.find((i) => i.id === id)?.label ?? id, id));
      }
      const on = !!a && target.options.length > 0;
      target.hidden = when.hidden = add.hidden = !on;
      if (a && !on) this.host.notify("This scene has nothing that cue can point to.", "info");
    });
    add.addEventListener("click", () => {
      const a = act.value as CueAction;
      if (!a || !target.value) return;
      const cue: KsCue = { do: a, ...(a === "highlight" || a === "focus" ? { targets: [target.value] } : { target: target.value }), ...(when.value === "end" ? { at: "end" as const } : {}) };
      this.editing = false;
      this.edit(s, () => (b.cues ??= []).push(cue));
      this.renderScript();
    });
    wrap.append(act, target, when, add);
    return wrap;
  }

  private moveBeat(i: number, d: number): void {
    const s = this.scene()!;
    this.editing = false;
    this.edit(s, () => {
      const [b] = s.script.splice(i, 1);
      s.script.splice(i + d, 0, b);
    });
    this.beat = i + d;
    this.renderScene();
  }

  private addBeat(i: number): void {
    const s = this.scene()!;
    const ids = new Set(s.script.map((b) => b.id));
    let n = s.script.length + 1;
    while (ids.has(`b${n}`)) n++;
    this.editing = false;
    this.edit(s, () => s.script.splice(i + 1, 0, { id: `b${n}`, text: "" }));
    this.beat = i + 1;
    this.renderScene();
    this.renderList();
    (this.script.querySelector(".ks-beat.current textarea") as HTMLTextAreaElement | null)?.focus();
  }

  private deleteBeat(i: number): void {
    const s = this.scene()!;
    this.editing = false;
    this.edit(s, () => s.script.splice(i, 1));
    this.renderScene();
    this.renderList();
  }

  // ------------------------------------------------------------ scene operations

  private op(run: () => { ok: boolean; message?: string }, after?: () => void): void {
    this.stopSpeaking();
    this.host.beginEdit();
    this.editing = false;
    const r = run();
    if (!r.ok) {
      if (r.message) this.host.notify(r.message, "info");
      return;
    }
    after?.();
    this.host.changed(true);
    this.render();
    this.host.selectionChanged();
  }

  private addScene(): void {
    let id = "";
    this.op(() => {
      id = addCustomScene(this.host.space, this.sceneId ?? undefined);
      return { ok: true };
    }, () => {
      this.sceneId = id;
      this.beat = 0;
    });
  }

  private split(): void {
    const s = this.scene();
    if (!s) return;
    const at = this.beat;
    this.op(() => splitScene(this.host.space, s.id, at), () => {
      const scenes = this.scenes();
      this.sceneId = scenes[scenes.findIndex((x) => x.id === s.id) + 1]?.id ?? s.id;
      this.beat = 0;
    });
  }

  private merge(): void {
    const s = this.scene();
    if (!s) return;
    this.op(() => mergeWithNext(this.host.space, s.id));
  }

  private move(d: number): void {
    const s = this.scene();
    if (!s) return;
    this.op(() => moveScene(this.host.space, s.id, d));
  }

  private remove(): void {
    const s = this.scene();
    if (!s) return;
    const scenes = this.scenes();
    const i = scenes.indexOf(s);
    this.op(() => deleteScene(this.host.space, s.id), () => {
      const left = this.scenes();
      this.sceneId = left[Math.min(i, left.length - 1)]?.id ?? null;
      this.beat = 0;
    });
  }

  // ------------------------------------------------------------ side panel (scene properties)

  /** The selected scene's properties and elements, for the Design side panel. */
  renderPanel(section: (title: string) => HTMLElement): void {
    const space = this.host.space;
    const p = space.presentation;
    if (!p) {
      const sec = section("Storyboard");
      sec.append(h("p", "ks-help", "Generate a draft presentation to start."));
      return;
    }
    const s = this.scene();
    if (s) this.renderScenePanel(s, section("Scene"));
    if (s) this.renderElementsPanel(s, section("Elements"));
    this.renderSettingsPanel(section("Presentation settings"));
  }

  private renderScenePanel(s: KsScene, sec: HTMLElement): void {
    const space = this.host.space;
    const st = sceneStatuses(space).get(s.id) ?? "ok";
    sec.append(h("p", "ks-help", `${s.kind[0].toUpperCase()}${s.kind.slice(1)} scene · ${s.script.length} beat${s.script.length === 1 ? "" : "s"}`));
    const covers = (s.source.items ?? []).map((id) => space.items.find((i) => i.id === id)?.label ?? `${id} (deleted)`);
    if (covers.length) sec.append(h("p", "ks-help", `Covers: ${covers.join(", ")}${s.source.parts ? " (part of the notes)" : ""}`));
    for (const n of sceneNotes(space, s)) sec.append(h("div", "ks-note", n));
    if (st === "changed") sec.append(h("div", "ks-note", s.edited ? "The content this scene was built from has changed. It was edited by hand, so updating the draft leaves it alone." : "The content this scene was built from has changed. Rebuild it, or update the whole draft."));
    if (st === "orphaned") sec.append(h("div", "ks-note", "This scene points to content that's gone (or a place in the plan that no longer exists). Delete it, or keep it as your own."));
    if (s.kind !== "custom" && st !== "orphaned" && (s.edited || st === "changed")) {
      const rb = h("button", "wb-button", s.edited ? "Rebuild from content (discard edits)" : "Rebuild from content");
      rb.addEventListener("click", () => this.op(() => rebuildScene(space, s.id)));
      sec.append(rb);
    } else if (s.edited) sec.append(h("p", "ks-help", "Edited by hand."));
    const layout = h("select", "wb-input");
    for (const [v, t] of [["map-right", "Text with map"], ["map-full", "Map, text on top"], ["text", "Text only"]] as [SceneLayout, string][]) layout.append(new Option(t, v));
    layout.value = s.layout ?? "map-right";
    layout.addEventListener("change", () => {
      this.editing = false;
      this.edit(s, () => {
        if (layout.value === "map-right") delete s.layout;
        else s.layout = layout.value as SceneLayout;
      }, { content: false });
    });
    sec.append(field("Layout", layout));
    sec.append(field("Transition in", this.transitionControl(s.transition, (t) => {
      this.editing = false;
      this.edit(s, () => {
        if (t) s.transition = t;
        else delete s.transition;
      }, { content: false });
      this.renderList();
    }, true)));
  }

  private transitionControl(value: { type: TransitionType; ms?: number } | undefined, set: (t: { type: TransitionType; ms?: number } | undefined) => void, allowDefault: boolean): HTMLElement {
    const row = h("div", "ks-row");
    const type = h("select", "wb-input");
    if (allowDefault) type.append(new Option("Presentation default", ""));
    for (const [v, t] of [["cut", "Cut"], ["fade", "Fade"], ["slide", "Slide"]]) type.append(new Option(t, v));
    type.value = value?.type ?? (allowDefault ? "" : DEFAULT_TRANSITION.type);
    const ms = h("input", "wb-input ks-num");
    ms.type = "number";
    ms.min = "0";
    ms.step = "100";
    ms.value = String(value?.ms ?? DEFAULT_TRANSITION.ms);
    ms.setAttribute("aria-label", "Transition length in milliseconds");
    ms.disabled = !type.value || type.value === "cut";
    const apply = () => {
      ms.disabled = !type.value || type.value === "cut";
      set(type.value ? { type: type.value as TransitionType, ...(type.value === "cut" ? {} : { ms: Math.max(0, Number(ms.value) || 0) }) } : undefined);
    };
    type.addEventListener("change", apply);
    ms.addEventListener("change", apply);
    row.append(type, ms, h("span", "ks-help", "ms"));
    return row;
  }

  private renderElementsPanel(s: KsScene, sec: HTMLElement): void {
    const space = this.host.space;
    sec.append(h("p", "ks-help", "What the scene shows. Text that comes from the map stays in step with it; type here to use different wording in this scene only."));
    s.elements.forEach((e, i) => {
      const box = h("div", "ks-el");
      const head = h("div", "ks-el-head");
      head.append(h("span", "ks-el-type", TYPE_LABELS[e.type]), h("code", "ks-beat-id", e.id));
      const tools = h("span", "ks-beat-tools");
      const tool = (label: string, title: string, run: () => void, disabled = false) => {
        const x = h("button", "ks-icon-btn", label);
        x.title = title;
        x.setAttribute("aria-label", title);
        x.disabled = disabled;
        x.addEventListener("click", run);
        tools.append(x);
      };
      tool("↑", "Move up", () => this.panelEdit(s, () => s.elements.splice(i - 1, 0, ...s.elements.splice(i, 1))), i === 0);
      tool("↓", "Move down", () => this.panelEdit(s, () => s.elements.splice(i + 1, 0, ...s.elements.splice(i, 1))), i === s.elements.length - 1);
      tool("×", "Delete this element", () => this.panelEdit(s, () => {
        s.elements.splice(i, 1);
        for (const b of s.script) if (b.cues) b.cues = b.cues.filter((c) => c.target !== e.id);
      }));
      head.append(tools);
      box.append(head);
      if (e.type === "map") {
        const f = (e.focus ?? []).map((id) => space.items.find((x) => x.id === id)?.label ?? space.groups?.find((g) => g.id === id)?.label ?? id);
        box.append(h("p", "ks-help", f.length ? `Opens the sections of: ${f.join(", ")}` : "Shows the whole map with every section folded."));
      } else if (e.type !== "challenge") {
        const fromRef = e.ref ? resolveRef(space, e.ref) : undefined;
        const ta = h("textarea", "wb-input");
        ta.rows = e.type === "heading" ? 1 : Math.min(5, Math.max(2, Math.ceil(elementText(space, e).length / 40)));
        ta.value = e.text ?? fromRef ?? "";
        ta.setAttribute("aria-label", `${TYPE_LABELS[e.type]} text`);
        ta.addEventListener("focus", () => (this.editing = false));
        const note = h("p", "ks-help");
        const showNote = () => {
          note.replaceChildren();
          if (!e.ref) return;
          if (e.text !== undefined && e.text !== fromRef) {
            note.append("Own wording for this scene. ");
            const back = h("button", "ks-link-btn", "Use the map's text");
            back.addEventListener("click", () => this.panelEdit(s, () => delete e.text));
            note.append(back);
          } else note.append(`From the map (${e.ref}).`);
        };
        ta.addEventListener("input", () => {
          this.edit(s, () => {
            if (e.ref && ta.value === fromRef) delete e.text;
            else e.text = ta.value;
          });
          showNote();
        });
        // Leaving the field: refresh the panel (Rebuild button, statuses) and the list.
        ta.addEventListener("change", () => this.host.selectionChanged());
        showNote();
        box.append(ta);
        if (e.ref) box.append(note);
        if (e.type === "callout") {
          const lab = h("input", "wb-input");
          lab.value = e.label ?? "";
          lab.placeholder = "Label, e.g. Why it matters";
          lab.setAttribute("aria-label", "Callout label");
          lab.addEventListener("focus", () => (this.editing = false));
          lab.addEventListener("input", () => this.edit(s, () => {
            if (lab.value.trim()) e.label = lab.value;
            else delete e.label;
          }));
          box.append(lab);
        }
      } else box.append(h("p", "ks-help", e.ref ? `Question ${e.ref.replace(/^challenge:/, "")}: answers show on a "Show answer" cue.` : "Question"));
      const hid = h("label", "ks-check");
      const cb = h("input");
      cb.type = "checkbox";
      cb.checked = !!e.hidden;
      cb.addEventListener("change", () => this.panelEdit(s, () => {
        if (cb.checked) e.hidden = true;
        else delete e.hidden;
      }));
      hid.append(cb, h("span", "", "Starts hidden (shown by a cue)"));
      box.append(hid);
      sec.append(box);
    });
    const add = h("div", "ks-row");
    const type = h("select", "wb-input");
    type.setAttribute("aria-label", "Element type");
    for (const t of ["text", "bullet", "heading", "callout", "list"] as ElementType[]) type.append(new Option(TYPE_LABELS[t], t));
    if (!s.elements.some((e) => e.type === "map")) type.append(new Option(TYPE_LABELS.map, "map"));
    const btn = h("button", "wb-button", "Add element");
    btn.addEventListener("click", () => this.panelEdit(s, () => {
      const t = type.value as ElementType;
      const ids = new Set(s.elements.map((e) => e.id));
      let n = 1;
      while (ids.has(`e${n}`)) n++;
      const el: KsElement = t === "map" ? { id: "map", type: "map", focus: [...(s.source.items ?? [])] } : { id: `e${n}`, type: t, text: "" };
      const mapAt = s.elements.findIndex((e) => e.type === "map");
      if (t !== "map" && mapAt >= 0) s.elements.splice(mapAt, 0, el);
      else s.elements.push(el);
    }));
    add.append(type, btn);
    sec.append(add);
  }

  private panelEdit(s: KsScene, apply: () => void): void {
    this.editing = false;
    this.edit(s, apply, { panel: true });
    this.renderScript();
  }

  private renderSettingsPanel(sec: HTMLElement): void {
    const p = this.host.space.presentation!;
    const begin = () => {
      this.host.beginEdit();
      p.settings ??= {};
    };
    const done = () => {
      if (p.settings && !Object.keys(p.settings).length) delete p.settings;
      this.host.changed(false);
      this.renderList();
      this.renderBeatBar();
      this.renderScript();
    };
    const wpm = h("input", "wb-input ks-num");
    wpm.type = "number";
    wpm.min = "60";
    wpm.max = "400";
    wpm.step = "5";
    wpm.value = String(p.settings?.wpm ?? DEFAULT_WPM);
    wpm.addEventListener("change", () => {
      const v = Math.round(Number(wpm.value));
      if (!(v >= 60 && v <= 400)) return;
      begin();
      if (v === DEFAULT_WPM) delete p.settings!.wpm;
      else p.settings!.wpm = v;
      done();
    });
    const wrow = h("div", "ks-row");
    wrow.append(wpm, h("span", "ks-help", "words a minute (for timings)"));
    sec.append(field("Speaking rate", wrow));
    sec.append(field("Default transition", this.transitionControl(p.settings?.transition ?? DEFAULT_TRANSITION, (t) => {
      begin();
      if (t && !(t.type === DEFAULT_TRANSITION.type && t.ms === DEFAULT_TRANSITION.ms)) p.settings!.transition = t;
      else delete p.settings!.transition;
      done();
    }, false)));
    const aspect = h("select", "wb-input");
    for (const a of ["16:9", "4:3", "1:1"]) aspect.append(new Option(a, a));
    aspect.value = p.settings?.aspect ?? "16:9";
    aspect.addEventListener("change", () => {
      begin();
      if (aspect.value === "16:9") delete p.settings!.aspect;
      else p.settings!.aspect = aspect.value as "4:3" | "1:1";
      done();
    });
    sec.append(field("Aspect (for video)", aspect));
  }
}

function field(label: string, control: HTMLElement): HTMLElement {
  const wrap = h("div", "ks-field");
  wrap.append(h("span", "ks-field-label", label), control);
  return wrap;
}

/** 0:00 style, for start times in the scene list. */
function formatClock(ms: number): string {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
