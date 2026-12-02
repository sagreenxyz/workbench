import { icons, iconEl } from "../../shell/icons";
import { GraphCanvas } from "./canvas";
import { isDigression, orderedGroups, Relations, type KsSpace } from "./model";
import { GlossaryMatcher } from "./glossary";
import { renderChallenge } from "./challenges";
import { Narrator, readingTimeMs, speechAvailable } from "./narration";

/** Per-browser presentation preferences (read-aloud, speed, voice). */
export interface PresentPrefs {
  get<T>(key: string, fallback: T): T;
  set(key: string, value: unknown): void;
}

type Slide =
  | { kind: "title" }
  | { kind: "overview" }
  | { kind: "section"; groupId: string; number: number; revisit: boolean }
  | { kind: "item"; id: string; step: number; digression: boolean }
  | { kind: "challenge"; id: string; challengeId: string; n: number; of: number; step: number; digression: boolean; block?: string }
  | { kind: "review"; title: string; count: number; concepts: number; end: boolean }
  | { kind: "summary" }
  | { kind: "glossary"; termIds: string[]; page: number; pages: number };

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
};

/**
 * Render notes: blank lines split paragraphs; lines starting with "- " or "* " become bullets.
 * With a glossary matcher, the first mention of each defined term is marked for hover.
 */
export function renderNotes(notes: string, matcher?: GlossaryMatcher, seen = new Set<string>()): HTMLElement {
  const box = h("div", "ks-notes");
  let list: HTMLUListElement | null = null;
  let para: string[] = [];
  const textEl = <K extends "p" | "li">(tag: K, text: string) => {
    const e = h(tag);
    if (matcher) e.append(matcher.annotate(text, seen));
    else e.textContent = text;
    return e;
  };
  const flushPara = () => {
    if (para.length) box.append(textEl("p", para.join(" ")));
    para = [];
  };
  for (const raw of notes.split("\n")) {
    const line = raw.trim();
    const bullet = /^[-*•]\s+(.*)$/.exec(line);
    if (bullet) {
      flushPara();
      list ??= box.appendChild(h("ul"));
      list.append(textEl("li", bullet[1]));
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

const hasRationale = (s: KsSpace) =>
  !!s.rationale?.trim() || !!s.groups?.some((g) => g.rationale?.trim() || g.placement?.trim()) || s.items.some((i) => i.placement?.trim());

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
  private includeRationale = true;
  private whyToggle!: HTMLButtonElement;
  /** "design": the map as laid out in Design mode, with the slide's own section expanded. "focus": also zoomed to the concept and dimmed. */
  private mapView: "design" | "focus" = "design";
  private mapToggle!: HTMLButtonElement;
  private includeChallenges = true;
  private chToggle!: HTMLButtonElement;
  /** Answered challenge cards, kept so going back shows the learner's answer. */
  private cards = new Map<string, HTMLElement>();
  private results = new Map<string, boolean>();
  private narrator = new Narrator();
  private readAloud = false;
  private autoPlay = false;
  private advanceTimer: number | undefined;
  private speakToggle!: HTMLButtonElement;
  private playToggle!: HTMLButtonElement;
  private rateSelect!: HTMLSelectElement;
  private voiceSelect!: HTMLSelectElement;
  private matcher: GlossaryMatcher;
  private termPop: HTMLDivElement;
  private termAnchor: HTMLElement | null = null;
  private wasFullscreen = false;
  private onFsChange = () => {
    if (document.fullscreenElement === this.overlay) this.wasFullscreen = true;
    else if (this.wasFullscreen) this.stop();
  };

  constructor(
    private host: HTMLElement,
    private space: KsSpace,
    private onStop: () => void,
    private prefs?: PresentPrefs,
  ) {
    this.readAloud = speechAvailable && !!prefs?.get("presentReadAloud", false);
    this.narrator.rate = prefs?.get("presentRate", 1) ?? 1;
    this.narrator.voiceURI = prefs?.get("presentVoice", "") ?? "";
    this.matcher = new GlossaryMatcher(space.glossary);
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
    this.whyToggle = h("button", "ks-present-toggle");
    this.whyToggle.title = "Show or hide the pedagogical rationale (W)";
    this.whyToggle.addEventListener("click", (e) => { e.stopPropagation(); this.toggleRationale(); });
    this.whyToggle.hidden = !hasRationale(space);
    this.mapToggle = h("button", "ks-present-toggle");
    this.mapToggle.title = "Switch the slide map between the Design view and a focused view (M)";
    this.mapToggle.addEventListener("click", (e) => { e.stopPropagation(); this.toggleMapView(); });
    this.chToggle = h("button", "ks-present-toggle");
    this.chToggle.title = "Show or skip the challenge slides after each concept (C)";
    this.chToggle.addEventListener("click", (e) => { e.stopPropagation(); this.toggleChallenges(); });
    this.chToggle.hidden = !space.items.some((i) => i.challenges?.length);
    // Read aloud and auto-play.
    this.speakToggle = h("button", "ks-present-toggle ks-speak-toggle");
    this.speakToggle.title = "Read each slide aloud (S)";
    this.speakToggle.hidden = !speechAvailable;
    this.speakToggle.addEventListener("click", (e) => { e.stopPropagation(); this.toggleReadAloud(); });
    this.playToggle = h("button", "ks-present-toggle ks-play-toggle");
    this.playToggle.title = "Advance automatically when each slide has been read; waits for you to answer challenges (P)";
    this.playToggle.addEventListener("click", (e) => { e.stopPropagation(); this.toggleAutoPlay(); });
    this.rateSelect = h("select", "ks-present-select");
    this.rateSelect.title = "Reading speed";
    this.rateSelect.setAttribute("aria-label", "Reading speed");
    for (const r of [0.75, 0.9, 1, 1.15, 1.3, 1.5]) this.rateSelect.append(new Option(`${r}×`, String(r)));
    this.rateSelect.value = String(this.narrator.rate);
    if (!this.rateSelect.value) this.rateSelect.value = "1";
    this.rateSelect.addEventListener("change", () => {
      this.narrator.rate = Number(this.rateSelect.value);
      this.prefs?.set("presentRate", this.narrator.rate);
      if (this.readAloud) this.narrate();
    });
    this.voiceSelect = h("select", "ks-present-select ks-voice-select");
    this.voiceSelect.title = "Voice";
    this.voiceSelect.setAttribute("aria-label", "Voice");
    this.voiceSelect.addEventListener("change", () => {
      this.narrator.voiceURI = this.voiceSelect.value;
      this.prefs?.set("presentVoice", this.voiceSelect.value);
      if (this.readAloud) this.narrate();
    });
    for (const el of [this.rateSelect, this.voiceSelect]) {
      el.addEventListener("click", (e) => e.stopPropagation());
      el.addEventListener("keydown", (e) => e.stopPropagation());
    }
    if (speechAvailable) {
      this.fillVoices();
      speechSynthesis.addEventListener?.("voiceschanged", this.fillVoices);
    }
    footer.append(prev, this.counter, next, this.speakToggle, this.rateSelect, this.voiceSelect, this.playToggle, this.mapToggle, this.digToggle, this.whyToggle, this.chToggle, h("span", "ks-present-title", space.title), exit);
    this.termPop = h("div", "ks-term-pop");
    this.termPop.setAttribute("role", "tooltip");
    this.termPop.id = `ks-term-pop-${space.id}`;
    this.termPop.hidden = true;
    this.overlay.append(this.stage, bar, footer, this.termPop);
    this.setupTermPopups();

    this.canvas = new GraphCanvas({ editable: false, autoFit: true });

    this.overlay.addEventListener("keydown", (e) => {
      const k = e.key;
      // Keys inside a challenge (choosing, typing an answer) belong to it, not to slide navigation.
      const target = e.target as HTMLElement;
      if (target.closest?.(".ks-challenge")) {
        if (target instanceof HTMLTextAreaElement && k !== "Escape") return;
        if ((k === " " || k === "Enter") && target instanceof HTMLButtonElement) return;
      }
      const onTerm = (e.target as HTMLElement).classList?.contains("ks-term");
      if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].includes(k) && !(onTerm && (k === " " || k === "Enter"))) this.go(this.index + 1);
      else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(k)) this.go(this.index - 1);
      else if (k === "Home") this.go(0);
      else if (k === "End") this.go(this.slides.length - 1);
      else if (k === "Escape") {
        if (!this.termPop.hidden) this.hideTerm();
        else this.stop();
      }
      else if ((k === "Enter" || k === " ") && (e.target as HTMLElement).classList?.contains("ks-term")) {
        this.toggleTerm(e.target as HTMLElement);
      }
      else if (k === "d" || k === "D") this.toggleDigressions();
      else if (k === "w" || k === "W") this.toggleRationale();
      else if (k === "m" || k === "M") this.toggleMapView();
      else if (k === "c" || k === "C") this.toggleChallenges();
      else if (k === "s" || k === "S") this.toggleReadAloud();
      else if (k === "p" || k === "P") this.toggleAutoPlay();
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
    this.stage.addEventListener("click", (e) => {
      if ((e.target as Element).closest("button, a, textarea, .ks-canvas, .ks-term, .ks-term-pop, .ks-slide-challenge")) return;
      if (!this.termPop.hidden) return this.hideTerm();
      this.go(this.index + 1);
    });
  }

  // ------------------------------------------------------------ glossary popups

  private setupTermPopups(): void {
    const termOf = (e: Event) => (e.target as Element | null)?.closest?.<HTMLElement>(".ks-term") ?? null;
    this.stage.addEventListener("mouseover", (e) => {
      const t = termOf(e);
      if (t) this.showTerm(t);
    });
    this.stage.addEventListener("mouseout", (e) => {
      const t = termOf(e);
      if (t && t === this.termAnchor && !t.contains(e.relatedTarget as Node)) this.hideTerm();
    });
    this.stage.addEventListener("focusin", (e) => {
      const t = termOf(e);
      if (t) this.showTerm(t);
    });
    this.stage.addEventListener("focusout", (e) => {
      if (termOf(e) === this.termAnchor) this.hideTerm();
    });
    // Tap (touch) or click toggles the popup.
    this.stage.addEventListener("click", (e) => {
      const t = termOf(e);
      if (t) {
        e.stopPropagation();
        this.toggleTerm(t);
      }
    }, true);
  }

  private toggleTerm(t: HTMLElement): void {
    if (this.termAnchor === t && !this.termPop.hidden) this.hideTerm();
    else this.showTerm(t);
  }

  private showTerm(t: HTMLElement): void {
    const entry = this.space.glossary?.find((g) => g.id === t.dataset.term);
    if (!entry) return;
    this.termAnchor?.removeAttribute("aria-describedby");
    this.termAnchor = t;
    t.setAttribute("aria-describedby", this.termPop.id);
    this.termPop.replaceChildren(h("strong", "", entry.term), h("p", "", entry.definition || "No definition yet."));
    if (entry.aliases?.length) this.termPop.append(h("span", "ks-term-also", `Also: ${entry.aliases.join(", ")}`));
    this.termPop.hidden = false;
    // Position below the term (or above, if there's no room), inside the overlay.
    const o = this.overlay.getBoundingClientRect();
    const r = t.getBoundingClientRect();
    const pw = this.termPop.offsetWidth, ph = this.termPop.offsetHeight;
    let left = r.left - o.left + r.width / 2 - pw / 2;
    left = Math.max(12, Math.min(o.width - pw - 12, left));
    let top = r.bottom - o.top + 10;
    if (top + ph > o.height - 12) top = r.top - o.top - ph - 10;
    this.termPop.style.left = `${left}px`;
    this.termPop.style.top = `${Math.max(12, top)}px`;
  }

  private hideTerm(): void {
    this.termPop.hidden = true;
    this.termAnchor?.removeAttribute("aria-describedby");
    this.termAnchor = null;
  }

  private buildSlides(): void {
    const byId = new Map(this.space.items.map((i) => [i.id, i]));
    const groupIds = new Set((this.space.groups ?? []).map((g) => g.id));
    const sectionNo = new Map(orderedGroups(this.space).map((g, i) => [g.id, i + 1]));
    const seen = new Set<string>();
    let step = 0;
    let lastGroup: string | undefined;
    const items: Slide[] = [];
    // Challenges after each concept (default), gathered after each section, or all at the end.
    const placement = this.space.challengePlacement ?? "concept";
    let pending: { id: string; challengeId: string; digression: boolean }[] = [];
    const groupLabel = (gid: string | undefined) => this.space.groups?.find((x) => x.id === gid)?.label;
    const flush = (gid: string | undefined | null) => {
      if (!pending.length) return;
      const block = gid === null ? "Final review" : `Section review · ${groupLabel(gid) ?? "Other concepts"}`;
      items.push({
        kind: "review",
        title: gid === null ? "Final review" : `Review: ${groupLabel(gid) ?? "Other concepts"}`,
        count: pending.length,
        concepts: new Set(pending.map((p) => p.id)).size,
        end: gid === null,
      });
      pending.forEach((p, n) => items.push({ kind: "challenge", ...p, n: n + 1, of: pending.length, step: 0, block }));
      pending = [];
    };
    for (const id of this.space.sequence) {
      const it = byId.get(id);
      const digression = isDigression(it);
      if (digression && !this.includeDigressions) continue;
      // A section slide opens each group (again, if the sequence comes back to it).
      const g = it?.group && groupIds.has(it.group) ? it.group : undefined;
      if (g !== lastGroup && placement === "section") flush(lastGroup);
      if (g && g !== lastGroup) {
        items.push({ kind: "section", groupId: g, number: sectionNo.get(g) ?? 0, revisit: seen.has(g) });
        seen.add(g);
      }
      lastGroup = g;
      items.push({ kind: "item", id, step: digression ? step : ++step, digression });
      const chs = this.includeChallenges ? (it?.challenges ?? []) : [];
      if (placement === "concept") chs.forEach((c, n) => items.push({ kind: "challenge", id, challengeId: c.id, n: n + 1, of: chs.length, step, digression }));
      else for (const c of chs) pending.push({ id, challengeId: c.id, digression });
    }
    flush(placement === "section" ? lastGroup : null);
    // A closing glossary slide lists the defined terms that appear in the slides shown.
    const termIds = new Set<string>();
    for (const sl of items) {
      if (sl.kind !== "item") continue;
      const it = byId.get(sl.id);
      if (it) for (const t of this.matcher.idsIn(`${it.label}\n${it.notes}`)) termIds.add(t);
    }
    // Alphabetical, 12 terms per slide so everything stays readable.
    const sorted = (this.space.glossary ?? []).filter((g) => termIds.has(g.id)).sort((a, b) => a.term.localeCompare(b.term, undefined, { sensitivity: "base" }));
    const PER = 12;
    const pages = Math.ceil(sorted.length / PER);
    const glossarySlide: Slide[] = Array.from({ length: pages }, (_, p) => ({
      kind: "glossary" as const,
      termIds: sorted.slice(p * PER, (p + 1) * PER).map((g) => g.id),
      page: p + 1,
      pages,
    }));
    this.slides = [{ kind: "title" }, { kind: "overview" }, ...items, { kind: "summary" }, ...glossarySlide];
  }

  private toggleMapView(): void {
    this.mapView = this.mapView === "design" ? "focus" : "design";
    this.render();
  }

  private toggleRationale(): void {
    if (!hasRationale(this.space)) return;
    this.includeRationale = !this.includeRationale;
    this.render();
  }

  /** A labeled rationale block ("Why these belong together", "Why now"…), or nothing. */
  private why(label: string, text: string | undefined, seen: Set<string>): HTMLElement[] {
    if (!this.includeRationale || !text?.trim()) return [];
    const box = h("div", "ks-why");
    box.append(h("span", "ks-why-label", label), renderNotes(text, this.matcher, seen));
    return [box];
  }

  private toggleChallenges(): void {
    if (!this.space.items.some((i) => i.challenges?.length)) return;
    const current = this.slides[this.index];
    this.includeChallenges = !this.includeChallenges;
    this.buildSlides();
    // Stay on the same slide; from a hidden challenge slide, go to its concept.
    const i = this.slides.findIndex((x) => x === current || (current.kind === "challenge" || current.kind === "item"
      ? x.kind === "item" && x.id === current.id
      : x.kind === current.kind && JSON.stringify(x) === JSON.stringify(current)));
    if (i >= 0) this.index = i;
    this.index = Math.min(this.index, this.slides.length - 1);
    this.render();
  }

  private toggleDigressions(): void {
    if (!this.space.items.some(isDigression)) return;
    const current = this.slides[this.index];
    this.includeDigressions = !this.includeDigressions;
    this.buildSlides();
    // Stay on the same slide, or the nearest core slide before a hidden digression.
    if (current.kind === "item" || current.kind === "challenge") {
      let i = this.slides.findIndex((s) => s.kind === current.kind && s.id === current.id && (s.kind !== "challenge" || (current.kind === "challenge" && s.challengeId === current.challengeId)));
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
    clearTimeout(this.advanceTimer);
    this.narrator.stop();
    if (speechAvailable) speechSynthesis.removeEventListener?.("voiceschanged", this.fillVoices);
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

  // ------------------------------------------------------------ read aloud and auto-play

  private fillVoices = (): void => {
    const voices = this.narrator.voices();
    this.voiceSelect.replaceChildren(new Option("Default voice", ""), ...voices.map((v) => new Option(`${v.name} (${v.lang})`, v.voiceURI)));
    this.voiceSelect.value = voices.some((v) => v.voiceURI === this.narrator.voiceURI) ? this.narrator.voiceURI : "";
    this.updateAudioControls();
  };

  private updateAudioControls(): void {
    this.speakToggle.textContent = this.readAloud ? "Read aloud: on" : "Read aloud: off";
    this.speakToggle.classList.toggle("off", !this.readAloud);
    this.speakToggle.setAttribute("aria-pressed", String(this.readAloud));
    this.playToggle.textContent = this.autoPlay ? "❚❚ Auto-play" : "▶ Auto-play";
    this.playToggle.classList.toggle("off", !this.autoPlay);
    this.playToggle.setAttribute("aria-pressed", String(this.autoPlay));
    this.rateSelect.hidden = !this.readAloud;
    this.voiceSelect.hidden = !this.readAloud || this.voiceSelect.options.length < 2;
  }

  private toggleReadAloud(): void {
    if (!speechAvailable) return;
    this.readAloud = !this.readAloud;
    this.prefs?.set("presentReadAloud", this.readAloud);
    this.updateAudioControls();
    this.narrate();
  }

  private toggleAutoPlay(): void {
    this.autoPlay = !this.autoPlay;
    this.updateAudioControls();
    if (!this.autoPlay) clearTimeout(this.advanceTimer);
    // Starting auto-play reads (or times) the current slide from the beginning.
    else this.narrate();
  }

  /** Read the current slide (if read-aloud is on) and, with auto-play, move on when done. */
  private narrate(): void {
    clearTimeout(this.advanceTimer);
    this.narrator.stop();
    const slide = this.slides[this.index];
    const texts = this.speechFor(slide);
    const waiting = slide.kind === "challenge" && !this.results.has(slide.challengeId);
    if (this.readAloud) this.narrator.speak(texts, () => !waiting && this.scheduleAdvance(900));
    else if (this.autoPlay && !waiting) this.scheduleAdvance(readingTimeMs(texts));
  }

  private scheduleAdvance(ms: number): void {
    clearTimeout(this.advanceTimer);
    if (!this.autoPlay) return;
    const at = this.index;
    this.advanceTimer = window.setTimeout(() => {
      if (!this.autoPlay || this.index !== at) return;
      if (this.index >= this.slides.length - 1) {
        this.autoPlay = false;
        this.updateAudioControls();
        return;
      }
      this.go(this.index + 1);
    }, ms);
  }

  private isCurrentChallenge(id: string): boolean {
    const slide = this.slides[this.index];
    return slide?.kind === "challenge" && slide.challengeId === id;
  }

  /** Feedback appeared on a challenge: read it, then continue if it's been answered. */
  private challengeFeedback(id: string, feedback: HTMLElement): void {
    if (!this.isCurrentChallenge(id)) return;
    const texts = [...feedback.children]
      .filter((el) => !el.classList.contains("ks-challenge-rate"))
      .map((el) => el.textContent?.trim() ?? "")
      .filter(Boolean)
      .map((t) => t.replace(/^(Why|Model answer|Answer)(?=\S)/, "$1. "));
    clearTimeout(this.advanceTimer);
    if (this.readAloud) this.narrator.speak(texts, () => this.results.has(id) && this.scheduleAdvance(1200));
    else if (this.results.has(id)) this.scheduleAdvance(readingTimeMs(texts));
  }

  /** A challenge was answered (or self-rated). With auto-play, continue once any reading is done. */
  private challengeAnswered(id: string): void {
    if (!this.isCurrentChallenge(id) || !this.autoPlay) return;
    // Choice questions are answered and explained together; challengeFeedback schedules the advance.
    // Case and flashcard questions are rated after the answer was shown (and possibly read).
    if (!this.narrator.speaking) this.scheduleAdvance(1500);
  }

  /** What to read for a slide. */
  private speechFor(slide: Slide): string[] {
    const s = this.space;
    const why = (label: string, t?: string) => (this.includeRationale && t?.trim() ? [`${label}: ${t}`] : []);
    const nDig = s.items.filter(isDigression).length;
    const total = s.sequence.length - nDig;
    switch (slide.kind) {
      case "title":
        return [s.title || "Untitled", s.description];
      case "overview":
        return ["The big picture: how the concepts connect.", ...why("How it's organized", s.rationale)];
      case "section": {
        const g = s.groups?.find((x) => x.id === slide.groupId);
        const shown = new Set(this.slides.flatMap((x) => (x.kind === "item" ? [x.id] : [])));
        const members = s.sequence.filter((id) => shown.has(id) && s.items.find((i) => i.id === id)?.group === slide.groupId);
        return [
          `${slide.revisit ? "Continuing section" : `Section ${slide.number}`}: ${g?.label ?? ""}.`,
          ...why("Why these belong together", g?.rationale),
          ...why(slide.revisit ? "Why we return to it here" : "Why it comes here", g?.placement),
          `This section covers ${members.map((id) => this.label(id)).join(", ")}.`,
        ];
      }
      case "item": {
        const it = s.items.find((i) => i.id === slide.id);
        return [
          slide.digression ? `Optional digression: ${this.label(slide.id)}.` : `Step ${slide.step}: ${this.label(slide.id)}.`,
          it?.notes ?? "",
          ...why("Why now", it?.placement),
        ];
      }
      case "challenge": {
        const c = s.items.find((i) => i.id === slide.id)?.challenges?.find((x) => x.id === slide.challengeId);
        if (!c) return [];
        const out = [`Check your understanding: ${this.label(slide.id)}.`];
        if (c.scenario) out.push(c.scenario);
        out.push(c.prompt);
        if (c.type === "sata" && !/select all/i.test(c.prompt)) out.push("Select all that apply.");
        (c.options ?? []).forEach((o, i) => out.push(`${"ABCDEFGHIJ"[i] ?? i + 1}: ${o.text}.`));
        if (c.type === "case" || c.type === "recall") out.push("Think of your answer, then show it.");
        return out;
      }
      case "review":
        return [`${slide.title}.`, `${slide.count} question${slide.count === 1 ? "" : "s"} on ${slide.concepts} concept${slide.concepts === 1 ? "" : "s"}.`];
      case "glossary":
        return [slide.page === 1 ? "Key terms." : "More key terms.", ...slide.termIds.map((id) => s.glossary?.find((g) => g.id === id)).filter((g) => !!g).map((g) => `${g!.term}: ${g!.definition}`)];
      case "summary": {
        const right = [...this.results.values()].filter(Boolean).length;
        return [`Summary: ${total} concept${total === 1 ? "" : "s"} covered.`, this.results.size ? `You answered ${right} of ${this.results.size} challenges correctly.` : ""];
      }
    }
  }

  private challengeCount(): number {
    return this.slides.filter((x) => x.kind === "challenge").length;
  }

  private label(id: string): string {
    return this.space.items.find((i) => i.id === id)?.label || "Untitled";
  }

  private render(): void {
    this.hideTerm();
    const slide = this.slides[this.index];
    const seen = new Set<string>();
    this.counter.textContent = `${this.index + 1} / ${this.slides.length}`;
    this.digToggle.textContent = this.includeDigressions ? "Digressions: shown" : "Digressions: skipped";
    this.digToggle.classList.toggle("off", !this.includeDigressions);
    this.mapToggle.textContent = this.mapView === "design" ? "Map: Design view" : "Map: focused";
    this.whyToggle.textContent = this.includeRationale ? "Rationale: shown" : "Rationale: hidden";
    this.whyToggle.classList.toggle("off", !this.includeRationale);
    this.chToggle.textContent = this.includeChallenges ? "Challenges: shown" : "Challenges: skipped";
    this.updateAudioControls();
    this.chToggle.classList.toggle("off", !this.includeChallenges);
    this.progress.style.width = `${((this.index + 1) / this.slides.length) * 100}%`;
    const s = this.space;
    const nDig = s.items.filter(isDigression).length;
    const total = s.sequence.length - nDig;
    const el = h("div", `ks-slide ks-slide-${slide.kind}`);

    const design = this.mapView === "design";
    if (slide.kind !== "item") this.canvas.setFocus(null);
    // Folding (both map views, whatever is folded in Design mode): the section a slide is about
    // is expanded and every other section is folded. Slides about no one section (title,
    // overview, reviews, summary) show every section folded.
    const allGroups = (s.groups ?? []).map((g) => g.id);
    const ownGroup =
      slide.kind === "item" || slide.kind === "challenge" ? s.items.find((i) => i.id === slide.id)?.group
      : slide.kind === "section" ? slide.groupId
      : undefined;
    this.canvas.setFold(allGroups.filter((g) => g !== ownGroup));
    if (slide.kind === "title") {
      el.append(h("p", "ks-kicker", "Knowledge map"), h("h1", "", s.title || "Untitled"));
      if (s.description) {
        const lede = h("p", "ks-lede");
        lede.append(this.matcher.annotate(s.description, seen));
        el.append(lede);
      }
      el.append(h("p", "ks-meta", `${total} concept${total === 1 ? "" : "s"}${nDig ? ` · ${nDig} optional digression${nDig === 1 ? "" : "s"}` : ""} · ${s.edges.length} prerequisite link${s.edges.length === 1 ? "" : "s"}`));
      el.append(h("p", "ks-hint", "Press → or Space to begin"));
    } else if (slide.kind === "overview") {
      const head = h("header", "ks-slide-head");
      head.append(h("p", "ks-kicker", "The big picture"), h("h2", "", "How the concepts connect"));
      head.append(h("p", "ks-lede", nDig
        ? "Arrows point from a concept to the ones that build on it. Dashed boxes are optional digressions."
        : "Arrows point from a concept to the ones that build on it."));
      head.append(...this.why("How it's organized", s.rationale, seen));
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
      );
      text.append(
        ...this.why("Why these belong together", g?.rationale, seen),
        ...this.why(slide.revisit ? "Why we return to it here" : "Why it comes here", g?.placement, seen),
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
      this.canvas.setData(s, { highlight: design ? { ready: new Set(members) } : { mastered: before, ready: new Set(members), dimOthers: true } });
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
      if (notes.trim()) text.append(renderNotes(notes, this.matcher, seen));
      text.append(...this.why("Why now", s.items.find((i) => i.id === slide.id)?.placement, seen));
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
      // Design view frames the concept's whole section (or its neighbours if ungrouped), with the rest of the map around it.
      const own = s.items.find((i) => i.id === slide.id)?.group;
      const section = own ? s.items.filter((i) => i.group === own).map((i) => i.id) : neighbours;
      this.canvas.setFocus(s.items.length > 14 ? (design ? section : neighbours) : null);
      this.canvas.setData(s, { highlight: design ? { current: slide.id } : { mastered: before, current: slide.id, dimOthers: true } });
      map.append(this.canvas.el);
      el.append(text, map);
    } else if (slide.kind === "review") {
      el.classList.add("ks-slide-title");
      el.append(
        h("p", "ks-kicker", "Check your understanding"),
        h("h2", "", slide.title),
        h("p", "ks-lede", `${slide.count} question${slide.count === 1 ? "" : "s"} on ${slide.concepts} concept${slide.concepts === 1 ? "" : "s"}${slide.end ? " from the whole map" : " from this section"}.`),
        h("p", "ks-hint", "Press → to begin"),
      );
    } else if (slide.kind === "challenge") {
      const item = s.items.find((i) => i.id === slide.id);
      const c = item?.challenges?.find((x) => x.id === slide.challengeId);
      const wrap = h("div", "ks-challenge-wrap");
      wrap.append(
        h("p", "ks-kicker", `${slide.block ?? "Check your understanding"}${slide.of > 1 ? ` · ${slide.n} of ${slide.of}` : ""}${slide.digression ? " · optional" : ""}`),
        h("h2", "", this.label(slide.id)),
      );
      if (c) {
        let card = this.cards.get(c.id);
        if (!card) {
          card = renderChallenge(c, {
            matcher: this.matcher,
            onResult: (r) => {
              this.results.set(c.id, r.correct);
              this.challengeAnswered(c.id);
            },
            onFeedback: (fb) => this.challengeFeedback(c.id, fb),
          });
          this.cards.set(c.id, card);
        }
        wrap.append(card);
      }
      el.append(wrap);
    } else if (slide.kind === "glossary") {
      el.classList.add("ks-slide-section");
      el.append(h("p", "ks-kicker", slide.pages > 1 ? `Glossary · ${slide.page} of ${slide.pages}` : "Glossary"), h("h2", "", "Key terms"));
      const dl = h("dl", "ks-glossary-list");
      const entries = slide.termIds.map((id) => s.glossary?.find((g) => g.id === id)).filter((g): g is NonNullable<typeof g> => !!g);
      for (const g of entries) {
        const wrap = h("div");
        wrap.append(h("dt", "", g.term + (g.aliases?.length ? ` (${g.aliases.join(", ")})` : "")), h("dd", "", g.definition));
        dl.append(wrap);
      }
      el.append(dl);
      this.canvas.setFocus(null);
    } else {
      const head = h("header", "ks-slide-head");
      head.append(h("p", "ks-kicker", "Summary"), h("h2", "", `${total} concept${total === 1 ? "" : "s"} covered`));
      if (this.results.size) {
        const right = [...this.results.values()].filter(Boolean).length;
        head.append(h("p", "ks-lede ks-score", `Challenges: ${right} of ${this.results.size} answered correctly${this.results.size < this.challengeCount() ? ` (${this.challengeCount() - this.results.size} not attempted)` : ""}.`));
      }
      if (nDig) head.append(h("p", "ks-lede", this.includeDigressions ? `Plus ${nDig} optional digression${nDig === 1 ? "" : "s"} for enrichment.` : `${nDig} optional digression${nDig === 1 ? " was" : "s were"} skipped.`));
      const map = h("div", "ks-slide-map");
      const shownIds = this.slides.flatMap((x) => (x.kind === "item" ? [x.id] : []));
      this.canvas.setData(s, { highlight: design ? {} : { mastered: new Set(shownIds) } });
      map.append(this.canvas.el);
      el.append(head, map);
    }
    const hadFocus = this.overlay.contains(document.activeElement);
    this.stage.replaceChildren(el);
    // Keep keyboard focus in the presentation when the focused term was replaced.
    if (hadFocus && !this.overlay.contains(document.activeElement)) this.overlay.focus({ preventScroll: true });
    else if (document.activeElement === document.body) this.overlay.focus({ preventScroll: true });
    if (slide.kind !== "glossary" && slide.kind !== "title" && slide.kind !== "challenge" && slide.kind !== "review") requestAnimationFrame(() => this.canvas.fit(1.4));
    this.narrate();
  }
}
