/**
 * The scene player: plays a space's presentation full screen, as a function of time on its timeline
 * (timeline.ts). Silent playback runs on a real-time clock over the estimated timings. With read aloud,
 * the clock holds at the end of each beat until the browser has finished speaking it, and the measured
 * length replaces the estimate. Beats with a recorded voiceover play their recording instead, and the
 * audio drives the clock (their lengths are already exact). Scenes enter with their transitions; cues
 * fire at their times.
 * This is the production presentation; Present mode stays the designer's preview.
 */
import type { KsScene, KsSpace } from "./model";
import { Narrator, speechAvailable } from "./narration";
import { RecordedVoice } from "./audio-store";
import { sceneTitle } from "./presentation";
import { fitStage, SceneStage } from "./stage";
import { buildTimeline, clock, locate, stateAtTime, type Position, type Timeline } from "./timeline";

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
};

export interface PlayerPrefs {
  get<T>(key: string, fallback: T): T;
  set(key: string, value: unknown): void;
}

const RATES = [0.75, 0.9, 1, 1.1, 1.25, 1.5];

export class ScenePlayer {
  private overlay: HTMLDivElement;
  private view: HTMLDivElement;
  private layerOut: HTMLDivElement;
  private layerIn: HTMLDivElement;
  private cc: HTMLDivElement;
  private bar: HTMLDivElement;
  private track: HTMLDivElement;
  private fill: HTMLDivElement;
  private timeEl: HTMLSpanElement;
  private titleEl: HTMLSpanElement;
  private playBtn: HTMLButtonElement;
  private readBtn: HTMLButtonElement | null = null;
  private rateSel: HTMLSelectElement | null = null;
  private ccBtn: HTMLButtonElement;
  private stage = new SceneStage();
  private narrator = new Narrator();
  /** The recorded voiceover, where this browser has it; the browser voice reads the other beats. */
  private voice = new RecordedVoice();
  private hasVoiceover: boolean;
  /** Playing a recording for the beat in progress. */
  private recording = false;
  private tl: Timeline;
  private measured = new Map<string, number>();
  /** Current time on the timeline, ms. */
  t = 0;
  playing = false;
  private readAloud: boolean;
  private captions: boolean;
  private raf = 0;
  private lastFrame = 0;
  /** Read aloud: the beat being spoken (or just spoken) in this pass, and whether speech is still going. */
  private beatInProgress: string | null = null;
  private speaking = false;
  private speakStart = 0;
  private shownScene = -1;
  private stateSig = "";
  private ccText = "";
  private idleTimer = 0;
  private wasFullscreen = false;

  constructor(
    private host: HTMLElement,
    private space: KsSpace,
    private onStop: () => void,
    private prefs: PlayerPrefs,
    startSceneId?: string,
  ) {
    this.hasVoiceover = !!space.presentation!.voiceover;
    this.readAloud = this.hasVoiceover ? prefs.get("playerVoiceover", true) : speechAvailable && prefs.get("presentReadAloud", false);
    this.captions = prefs.get("playerCaptions", true);
    this.narrator.rate = prefs.get("presentRate", 1);
    this.narrator.voiceURI = prefs.get("presentVoice", "");
    this.tl = buildTimeline(space.presentation!);
    const i = startSceneId ? space.presentation!.scenes.findIndex((s) => s.id === startSceneId) : -1;
    if (i > 0) this.t = this.tl.scenes[i].contentStart;

    this.overlay = h("div", "ks-player");
    this.overlay.tabIndex = -1;
    this.overlay.setAttribute("role", "dialog");
    this.overlay.setAttribute("aria-label", `Presentation: ${space.title}`);
    this.view = h("div", "ks-player-view");
    this.layerOut = h("div", "ks-player-layer ks-player-out");
    this.layerIn = h("div", "ks-player-layer");
    this.layerIn.append(this.stage.el);
    this.cc = h("div", "ks-player-cc");
    this.cc.setAttribute("aria-live", "polite");
    this.view.append(this.layerOut, this.layerIn, this.cc);
    this.view.addEventListener("click", () => this.toggle());
    new ResizeObserver(() => this.fit()).observe(this.view);

    this.bar = h("div", "ks-player-bar");
    this.track = h("div", "ks-player-track");
    this.track.setAttribute("role", "slider");
    this.track.setAttribute("aria-label", "Position in the presentation");
    this.track.tabIndex = -1;
    this.fill = h("div", "ks-player-fill");
    this.track.append(this.fill);
    for (const s of this.tl.scenes) {
      const tick = h("span", "ks-player-tick" + (space.presentation!.scenes[s.index].kind === "section" ? " section" : ""));
      tick.style.left = `${(s.start / Math.max(1, this.tl.total)) * 100}%`;
      this.track.append(tick);
    }
    this.track.addEventListener("click", (e) => {
      const r = this.track.getBoundingClientRect();
      this.seek(((e.clientX - r.left) / r.width) * this.tl.total);
    });
    this.track.addEventListener("mousemove", (e) => {
      const r = this.track.getBoundingClientRect();
      const t = ((e.clientX - r.left) / r.width) * this.tl.total;
      const pos = locate(this.tl, t);
      this.track.title = `${clock(t)} · ${this.sceneName(pos.scene)}`;
    });
    const btn = (label: string, title: string, run: () => void) => {
      const b = h("button", "ks-player-btn", label);
      b.title = title;
      b.setAttribute("aria-label", title.replace(/ \(.*\)$/, ""));
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        run();
      });
      return b;
    };
    const row = h("div", "ks-player-row");
    this.playBtn = btn("▶", "Play (Space)", () => this.toggle());
    this.timeEl = h("span", "ks-player-time");
    this.titleEl = h("span", "ks-player-title");
    row.append(
      btn("⏮", "Previous scene (Shift+←)", () => this.prevScene()),
      btn("‹", "Previous beat (←)", () => this.prevBeat()),
      this.playBtn,
      btn("›", "Next beat (→)", () => this.nextBeat()),
      btn("⏭", "Next scene (Shift+→)", () => this.nextScene()),
      this.timeEl,
      this.titleEl,
    );
    if (speechAvailable || this.hasVoiceover) {
      this.readBtn = btn("", this.hasVoiceover ? "Voiceover (S)" : "Read aloud (S)", () => this.setReadAloud(!this.readAloud));
      this.rateSel = h("select", "ks-player-select");
      this.rateSel.setAttribute("aria-label", "Speaking speed");
      for (const r of RATES) this.rateSel.append(new Option(`${r}×`, String(r)));
      this.rateSel.value = String(RATES.includes(this.narrator.rate) ? this.narrator.rate : 1);
      this.rateSel.addEventListener("click", (e) => e.stopPropagation());
      this.rateSel.addEventListener("keydown", (e) => e.stopPropagation());
      this.rateSel.addEventListener("change", () => this.setRate(Number(this.rateSel!.value)));
      row.append(this.readBtn, this.rateSel);
    }
    this.ccBtn = btn("CC", "Captions (C)", () => this.setCaptions(!this.captions));
    row.append(this.ccBtn, btn("✕", "Exit (Esc)", () => this.stop()));
    this.bar.append(this.track, row);
    this.bar.addEventListener("click", (e) => e.stopPropagation());
    this.overlay.append(this.view, this.bar);

    this.overlay.addEventListener("keydown", (e) => this.onKey(e));
    this.overlay.addEventListener("mousemove", () => this.wake());
  }

  start(): void {
    this.host.append(this.overlay);
    document.addEventListener("fullscreenchange", this.onFsChange);
    this.overlay.requestFullscreen?.().catch(() => {
      /* Fullscreen refused: play inside the tab instead. */
    });
    this.render(true);
    this.overlay.focus();
    if (this.hasVoiceover) {
      void this.voice.load(this.space.id, this.space.presentation!).then(() => {
        // Restart the beat in progress with its recording.
        this.beatInProgress = null;
        this.render(true);
      }).catch(() => {});
    }
    this.lastFrame = performance.now();
    this.raf = requestAnimationFrame(this.frame);
    this.play();
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
    clearTimeout(this.idleTimer);
    this.narrator.stop();
    this.voice.dispose();
    document.removeEventListener("fullscreenchange", this.onFsChange);
    if (document.fullscreenElement === this.overlay) void document.exitFullscreen().catch(() => {});
    this.overlay.remove();
    this.onStop();
  }

  private onFsChange = () => {
    if (document.fullscreenElement === this.overlay) this.wasFullscreen = true;
    else if (this.wasFullscreen) this.stop();
  };

  // ------------------------------------------------------------ clock

  private frame = (now: number) => {
    const dt = Math.min(250, now - this.lastFrame);
    this.lastFrame = now;
    if (this.playing) this.advance(dt, now);
    this.render();
    this.raf = requestAnimationFrame(this.frame);
  };

  private advance(dt: number, now: number): void {
    const pos = locate(this.tl, this.t);
    const b = pos.beat >= 0 ? this.tl.scenes[pos.scene].beats[pos.beat] : null;
    if (this.readAloud && b && b.key !== this.beatInProgress) {
      this.beatInProgress = b.key;
      if (this.voice.has(b.key)) {
        // A recording: play it from where we are in the beat; it drives the clock.
        this.voice.stop();
        this.narrator.stop();
        this.recording = this.voice.play(b.key, Math.max(0, this.t - b.start));
        return;
      }
      if (speechAvailable) {
        // Entering a beat: speak it from its start.
        this.t = b.start;
        this.speakBeat(pos);
        return;
      }
    }
    if (this.readAloud && b && this.recording && b.key === this.beatInProgress) {
      const c = this.voice.current();
      if (c && c.key === b.key && !c.ended) {
        // Follow the audio; hold while it's still loading (behind the clock).
        const at = b.start + c.ms;
        if (at >= this.t - 60) this.t = Math.min(Math.max(this.t, at), b.speechEnd - 1);
        return;
      }
      this.recording = false;
    }
    if (this.readAloud && b && this.speaking) {
      // Hold just before the end of the beat's speech until the browser has finished it.
      this.t = Math.min(this.t + dt, b.speechEnd - 1);
      return;
    }
    this.t += dt;
    if (this.t >= this.tl.total) {
      this.t = this.tl.total;
      this.pause();
    }
    void now;
  }

  private speakBeat(pos: Position): void {
    const scene = this.space.presentation!.scenes[pos.scene];
    const beat = scene.script[pos.beat];
    const key = this.tl.scenes[pos.scene].beats[pos.beat].key;
    this.speaking = true;
    this.speakStart = performance.now();
    this.narrator.speak([beat.text], () => {
      if (this.beatInProgress !== key) return;
      this.speaking = false;
      // The measured length replaces the estimate; later scenes move accordingly.
      this.measured.set(key, Math.max(300, Math.round(performance.now() - this.speakStart)));
      this.rebuild();
      const now = locate(this.tl, this.t);
      const tb = this.tl.scenes[pos.scene]?.beats[pos.beat];
      if (tb && now.scene === pos.scene) this.t = tb.speechEnd;
    });
  }

  /** Rebuild the timeline (measured lengths or rate changed), keeping the current beat's place. */
  private rebuild(): void {
    const pos = locate(this.tl, this.t);
    const old = pos.beat >= 0 ? this.tl.scenes[pos.scene].beats[pos.beat] : null;
    const offset = old ? this.t - old.start : this.t - (this.tl.scenes[pos.scene]?.start ?? 0);
    this.tl = buildTimeline(this.space.presentation!, this.measured);
    const nb = pos.beat >= 0 ? this.tl.scenes[pos.scene].beats[pos.beat] : null;
    this.t = (nb ? nb.start : this.tl.scenes[pos.scene]?.start ?? 0) + offset;
    for (const [i, tick] of [...this.track.querySelectorAll<HTMLElement>(".ks-player-tick")].entries()) {
      tick.style.left = `${(this.tl.scenes[i].start / Math.max(1, this.tl.total)) * 100}%`;
    }
  }

  play(): void {
    if (this.t >= this.tl.total) this.t = 0;
    this.playing = true;
    this.beatInProgress = null;
    this.speaking = false;
    this.playBtn.textContent = "❚❚";
    this.playBtn.title = "Pause (Space)";
    this.overlay.classList.add("playing");
    this.wake();
  }

  pause(): void {
    this.playing = false;
    this.narrator.stop();
    this.voice.stop();
    this.recording = false;
    this.speaking = false;
    this.beatInProgress = null;
    this.playBtn.textContent = "▶";
    this.playBtn.title = "Play (Space)";
    this.overlay.classList.remove("playing", "idle");
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  /** Jump to time t. With read aloud the beat there restarts from its start. */
  seek(t: number): void {
    this.narrator.stop();
    this.voice.stop();
    this.recording = false;
    this.speaking = false;
    this.beatInProgress = null;
    this.t = Math.max(0, Math.min(this.tl.total, t));
    this.render(true);
    this.wake();
  }

  private here(): { pos: Position } {
    return { pos: locate(this.tl, this.t) };
  }

  nextBeat(): void {
    const { pos } = this.here();
    const sc = this.tl.scenes[pos.scene];
    if (pos.beat + 1 < sc.beats.length) this.seek(sc.beats[pos.beat + 1].start);
    else this.nextScene();
  }

  prevBeat(): void {
    const { pos } = this.here();
    const sc = this.tl.scenes[pos.scene];
    const cur = pos.beat >= 0 ? sc.beats[pos.beat] : null;
    if (cur && this.t - cur.start > 1200 && !this.readAloud) return this.seek(cur.start);
    if (pos.beat > 0) return this.seek(sc.beats[pos.beat - 1].start);
    const prev = this.tl.scenes[pos.scene - 1];
    if (prev) this.seek(prev.beats.length ? prev.beats[prev.beats.length - 1].start : prev.contentStart);
    else this.seek(0);
  }

  nextScene(): void {
    const { pos } = this.here();
    const next = this.tl.scenes[pos.scene + 1];
    if (next) this.seek(next.contentStart);
  }

  prevScene(): void {
    const { pos } = this.here();
    const sc = this.tl.scenes[pos.scene];
    if (this.t - sc.contentStart > 1500) this.seek(sc.contentStart);
    else this.seek(this.tl.scenes[Math.max(0, pos.scene - 1)].contentStart);
  }

  private setReadAloud(on: boolean): void {
    this.readAloud = on && (speechAvailable || this.hasVoiceover);
    this.prefs.set(this.hasVoiceover ? "playerVoiceover" : "presentReadAloud", this.readAloud);
    this.narrator.stop();
    this.voice.stop();
    this.recording = false;
    this.speaking = false;
    this.beatInProgress = null;
    this.render(true);
  }

  private setRate(r: number): void {
    this.narrator.rate = r;
    this.prefs.set("presentRate", r);
    // Lengths measured at another speed no longer apply.
    this.measured.clear();
    this.rebuild();
    this.seek(this.t);
  }

  private setCaptions(on: boolean): void {
    this.captions = on;
    this.prefs.set("playerCaptions", on);
    this.render(true);
  }

  private onKey(e: KeyboardEvent): void {
    const k = e.key;
    const handled = () => {
      e.preventDefault();
      e.stopPropagation();
      this.wake();
    };
    if (k === " " || k === "k" || k === "K") { handled(); this.toggle(); }
    else if ((k === "ArrowRight" && e.shiftKey) || k === "PageDown") { handled(); this.nextScene(); }
    else if ((k === "ArrowLeft" && e.shiftKey) || k === "PageUp") { handled(); this.prevScene(); }
    else if (k === "ArrowRight" || k === "l" || k === "L") { handled(); this.nextBeat(); }
    else if (k === "ArrowLeft" || k === "j" || k === "J") { handled(); this.prevBeat(); }
    else if (k === "Home") { handled(); this.seek(0); }
    else if (k === "End") { handled(); this.seek(this.tl.total); }
    else if (k === "s" || k === "S") { handled(); if (speechAvailable || this.hasVoiceover) this.setReadAloud(!this.readAloud); }
    else if (k === "c" || k === "C") { handled(); this.setCaptions(!this.captions); }
    else if (k === "Escape") { handled(); this.stop(); }
  }

  /** Show the controls; while playing they hide again after a moment without the mouse. */
  private wake(): void {
    this.overlay.classList.remove("idle");
    clearTimeout(this.idleTimer);
    if (this.playing) this.idleTimer = window.setTimeout(() => this.overlay.classList.add("idle"), 2500);
  }

  // ------------------------------------------------------------ drawing

  private sceneName(i: number): string {
    const s = this.space.presentation!.scenes[i];
    return s ? `Scene ${i + 1}: ${sceneTitle(this.space, s)}` : "";
  }

  private fit(): void {
    fitStage(this.view, this.stage.el);
    const snap = this.layerOut.firstElementChild as HTMLElement | null;
    if (snap) fitStage(this.view, snap);
  }

  /** Draw the presentation at the current time. Cheap when nothing has changed. */
  render(force = false): void {
    const p = this.space.presentation!;
    const pos = locate(this.tl, this.t);
    if (pos.scene < 0) return;
    const scene: KsScene = p.scenes[pos.scene];
    const ts = this.tl.scenes[pos.scene];
    if (pos.scene !== this.shownScene) {
      // Entering another scene: keep a copy of the old one underneath for the transition.
      const entering = pos.transition !== null && this.shownScene === pos.scene - 1;
      this.layerOut.replaceChildren();
      if (entering) {
        const snap = this.stage.el.cloneNode(true) as HTMLElement;
        this.layerOut.append(snap);
      }
      this.shownScene = pos.scene;
      this.stateSig = "";
      force = true;
    }
    const st = stateAtTime(scene, ts, this.t);
    const sig = `${pos.scene}|${[...st.visible].join()}|${st.highlight.join()}|${st.focus.join()}|${[...st.answered].join()}`;
    if (force || sig !== this.stateSig) {
      this.stateSig = sig;
      this.stage.render(this.space, scene, st, { animate: this.playing });
      this.fit();
    }
    // Transition styles.
    const tr = scene.transition ?? p.settings?.transition ?? { type: "fade" };
    const prog = pos.transition;
    if (prog !== null && this.layerOut.childElementCount) {
      const e = 1 - Math.pow(1 - Math.min(1, Math.max(0, prog)), 2);
      if (tr.type === "slide") {
        this.layerIn.style.opacity = "1";
        this.layerIn.style.transform = `translateX(${(1 - e) * 100}%)`;
        this.layerOut.style.transform = `translateX(${-e * 100}%)`;
      } else {
        this.layerIn.style.transform = this.layerOut.style.transform = "";
        this.layerIn.style.opacity = String(e);
      }
    } else {
      this.layerIn.style.opacity = "1";
      this.layerIn.style.transform = this.layerOut.style.transform = "";
      if (this.layerOut.childElementCount) this.layerOut.replaceChildren();
    }
    // Captions: the beat being spoken.
    const text = this.captions && pos.beat >= 0 ? scene.script[pos.beat]?.text ?? "" : "";
    if (text !== this.ccText || force) {
      this.ccText = text;
      this.cc.textContent = text;
      this.cc.hidden = !text;
    }
    // Controls.
    this.fill.style.width = `${(this.t / Math.max(1, this.tl.total)) * 100}%`;
    this.track.setAttribute("aria-valuenow", String(Math.round(this.t / 1000)));
    this.track.setAttribute("aria-valuemax", String(Math.round(this.tl.total / 1000)));
    const time = `${clock(this.t)} / ${clock(this.tl.total)}`;
    if (this.timeEl.textContent !== time) this.timeEl.textContent = time;
    const name = this.sceneName(pos.scene);
    if (this.titleEl.textContent !== name) this.titleEl.textContent = name;
    if (force) {
      if (this.readBtn) {
        const what = this.hasVoiceover ? "Voiceover" : "Read aloud";
        this.readBtn.textContent = `${what}: ${this.readAloud ? "on" : "off"}`;
        this.readBtn.setAttribute("aria-pressed", String(this.readAloud));
        this.readBtn.classList.toggle("on", this.readAloud);
      }
      if (this.rateSel) this.rateSel.hidden = !this.readAloud || this.hasVoiceover || !speechAvailable;
      this.ccBtn.classList.toggle("on", this.captions);
      this.ccBtn.setAttribute("aria-pressed", String(this.captions));
    }
  }
}
