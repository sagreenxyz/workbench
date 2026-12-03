/**
 * Storyboard mode: edit a space's presentation (scenes, their elements, the narration script and cues).
 * Main area: scene list, stage preview at the selected beat, script editor. The Design side panel shows
 * the selected scene's properties and elements (renderPanel). Data rules live in presentation.ts.
 */
import { icons, iconEl } from "../../shell/icons";
import { orderedGroups } from "./model";
import type { CueAction, ElementType, KsBeat, KsCue, KsElement, KsScene, KsSpace, SceneLayout, TransitionType } from "./model";
import { fitStage, SceneStage } from "./stage";
import { mergeNarration, narrationPrompt, scopeScenes, type NarrationLength, type NarrationScope, type NarrationTarget, type NarrationTone } from "./narration-ai";
import { captionsVtt, scriptMarkdown, voiceoverScript } from "./script-export";
import { buildTimeline, clock } from "./timeline";
import { deleteAudio, putAudio, RecordedVoice, usableAudio } from "./audio-store";
import { applyManifest, beatHash, parseManifest, voiceoverStatus, voiceoverTiming, type Manifest, type ManifestBeat, type VoiceoverStatus } from "./voiceover";
import voiceoverPy from "../../../tools/voiceover/voiceover.py?raw";

/** The current fingerprint of a beat's text, by key. */
function voiceoverHashFor(p: { scenes: KsScene[] }, key: string): string {
  const i = key.lastIndexOf("/");
  const b = p.scenes.find((s) => s.id === key.slice(0, i))?.script.find((x) => x.id === key.slice(i + 1));
  return b ? beatHash(b.text) : "";
}
import { codecName, exportVideo, subPresentation, videoSupported, type VideoSize } from "./video";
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
  /** Play the presentation full screen from a scene. */
  play(sceneId: string): void;
  /** The side panel (right pane): whether it shows, and show or hide it. */
  sidePanelVisible(): boolean;
  setSidePanelVisible(visible: boolean): void;
  /** Per-browser preferences. */
  pref<T>(key: string, fallback: T): T;
  setPref(key: string, value: unknown): void;
  /** Copy or download text (prompts and exports). */
  share(opts: { title: string; text: string; filename: string; message?: string; mimeType?: string }): void;
  /** A line in the Output panel. */
  log(message: string): void;
}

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
  private sceneStage = new SceneStage();
  private narrator = new Narrator();
  /** Recorded voiceover for Play scene, loaded when the scene list renders. */
  private voice = new RecordedVoice();
  private voiceFor = "";
  sceneId: string | null = null;
  beat = 0;
  private showHidden = false;
  private editing = false;
  private playing = false;

  constructor(private host: StoryboardHost) {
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
    this.stage = this.sceneStage.el;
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
    void this.loadVoice().then((changed) => {
      if (!changed) return;
      this.renderScript();
      this.renderBeatBar();
      this.host.selectionChanged();
    });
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
    const tl = buildTimeline(p);
    const vo = voiceoverStatus(p);
    const staleScenes = new Set(vo.staleKeys.map((k) => k.slice(0, k.lastIndexOf("/"))));
    let t = 0;
    for (const [si, s] of p.scenes.entries()) {
      t = tl.scenes[si]?.start ?? t;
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
      if (staleScenes.has(s.id)) {
        const f = h("span", "ks-scene-flag ks-scene-voice", "voice");
        f.title = "The narration changed since the voiceover was recorded; make the voiceover again for this scene";
        li.append(f);
      }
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
    fitStage(this.stageWrap, this.stage);
  }

  /** The scene as it looks during the selected beat. */
  renderStage(): void {
    const s = this.scene();
    if (!s) return;
    this.sceneStage.render(this.host.space, s, sceneStateAt(s, this.beat), { showHidden: this.showHidden });
    this.scaleStage();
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
    const tsc = buildTimeline(this.host.space.presentation!).scenes.find((x) => x.id === s.id);
    const total = tsc ? tsc.end - tsc.contentStart : s.script.reduce((n, b) => n + beatMs(b, wpm), 0);
    const dur = h("span", "ks-beat-dur", `Scene ${formatDuration(total)}`);
    this.beatBar.append(prev, pos, next, dur);
    if (speechAvailable) {
      const play = h("button", "ks-tool" + (this.playing ? " active" : ""), this.playing ? "■ Stop" : "▶ Play scene");
      play.title = "Read the scene aloud from the selected beat, moving through the beats";
      play.addEventListener("click", () => (this.playing ? this.stopSpeaking() : this.playFrom(this.beat)));
      this.beatBar.append(play);
    }
    const fromHere = h("button", "ks-tool", "▶ Play from here");
    fromHere.title = "Play the presentation full screen from this scene (Shift+F5 plays from the start)";
    fromHere.addEventListener("click", () => {
      this.stopSpeaking();
      this.host.play(s.id);
    });
    this.beatBar.append(fromHere);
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
    if (!s || !(speechAvailable || this.voice.size)) return;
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
    if (!this.voice.play(`${s.id}/${beat.id}`, 0, after)) {
      if (speechAvailable) this.narrator.speak([beat.text], after);
      else after();
    }
  }

  /** Load the recordings this browser has for the presentation (after an import or text change). */
  async loadVoice(): Promise<boolean> {
    const space = this.host.space;
    const p = space.presentation;
    const sig = p?.voiceover ? `${space.id}|${p.voiceover.imported}|${[...voiceoverTiming(p).ms.keys()].join()}` : "";
    if (sig === this.voiceFor) return false;
    this.voiceFor = sig;
    this.voice.stop();
    if (!p?.voiceover) {
      this.voice = new RecordedVoice();
      return true;
    }
    await this.voice.load(space.id, p).catch(() => 0);
    return true;
  }

  /** The video being made, if any. */
  private videoAbort: AbortController | null = null;

  /** Make an MP4 of some scenes (from the side panel or the command palette), with progress and Cancel. */
  async makeVideo(scope?: NarrationScope): Promise<void> {
    if (this.videoAbort) return this.host.notify("A video is already being made.", "info");
    if (!videoSupported()) return this.host.notify("This browser can't make videos. Try Chrome, Edge or Firefox.", "error");
    const live = this.host.space;
    if (!live.presentation?.scenes.length) return this.host.notify("Generate a presentation first.", "info");
    const sc = scope ?? (this.host.pref("videoScope", "all") as NarrationScope);
    // Work on a copy, so edits made while the video is being made don't change it halfway.
    const space = structuredClone(live);
    const scenes = scopeScenes(space, sc, this.sceneId);
    if (!scenes.length) return this.host.notify("Select a scene first.", "info");
    const part = sc === "all" ? "" : sc === "scene" ? ` - scene ${space.presentation!.scenes.indexOf(scenes[0]) + 1}` : ` - scenes ${space.presentation!.scenes.indexOf(scenes[0]) + 1}-${space.presentation!.scenes.indexOf(scenes[scenes.length - 1]) + 1}`;
    const filename = `${(space.title || "presentation").replace(/[\\/:*?"<>|]+/g, "-")}${part}.mp4`;
    const ctrl = new AbortController();
    this.videoAbort = ctrl;
    // Long videos go straight to a file where the browser allows it (Chrome, Edge), instead of memory.
    let writable: WritableStream | undefined;
    const picker = (window as unknown as { showSaveFilePicker?: (o: unknown) => Promise<{ createWritable(): Promise<WritableStream> }> }).showSaveFilePicker;
    if (picker) {
      try {
        const fh = await picker({ suggestedName: filename, types: [{ description: "MP4 video", accept: { "video/mp4": [".mp4"] } }] });
        writable = await fh.createWritable();
      } catch (err) {
        if ((err as Error).name === "AbortError") {
          this.videoAbort = null;
          return;
        }
      }
    }
    const box = h("div", "ks-video-progress");
    box.setAttribute("role", "status");
    const row = h("div", "ks-video-progress-row");
    const label = h("span", "", "Making video…");
    const cancel = h("button", "wb-button", "Cancel");
    cancel.addEventListener("click", () => ctrl.abort());
    row.append(label, cancel);
    const bar = h("div", "ks-video-bar");
    const fill = bar.appendChild(h("div"));
    box.append(h("strong", "", `Video: ${filename}`), bar, row);
    this.el.append(box);
    const startedAt = performance.now();
    try {
      const r = await exportVideo(
        space,
        subPresentation(space.presentation!, scenes),
        this.el.closest(".wb") as HTMLElement ?? document.body,
        {
          size: Number(this.host.pref("videoSize", "1080")) as VideoSize,
          burnCaptions: this.host.pref<string>("videoBurn", "0") === "1",
          writable,
          audio: this.host.pref<string>("videoVoice", "1") === "1" ? await usableAudio(live.id, space.presentation!).catch(() => undefined) : undefined,
        },
        (pr) => {
          fill.style.width = `${(pr.done * 100).toFixed(1)}%`;
          label.textContent = `Scene ${pr.scene + 1} of ${pr.scenes} · ${clock(pr.t)} of ${clock(pr.total)}`;
        },
        ctrl.signal,
      );
      if (r.blob) {
        const url = URL.createObjectURL(r.blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
      const secs = ((performance.now() - startedAt) / 1000).toFixed(0);
      const size = r.bytes ? `${(r.bytes / 1048576).toFixed(1)} MB, ` : "";
      this.host.log(`${space.title}: video ${filename}: ${clock(r.ms)}, ${r.width}×${r.height}, ${codecName(r.codec)}${r.audioCodec ? ` with the recorded voice (${r.audioCodec.toUpperCase()})` : ""}, ${size}${r.frames} frames, made in ${secs} s.${r.audioErrors ? ` ${r.audioErrors} recording(s) couldn't be read and were left silent.` : ""}`);
      this.host.notify(`Video saved: ${filename} (${clock(r.ms)}, ${size}${codecName(r.codec)}${r.audioCodec ? ", with voice" : ", silent"}).`, "info");
    } catch (err) {
      if ((err as Error).name === "AbortError") this.host.notify("Video cancelled.", "info");
      else {
        this.host.log(`${space.title}: video failed: ${(err as Error).stack ?? err}`);
        this.host.notify(`Couldn't make the video: ${(err as Error).message}`, "error");
      }
    } finally {
      box.remove();
      this.videoAbort = null;
    }
  }

  stopSpeaking(): void {
    this.playing = false;
    this.narrator.stop();
    this.voice.stop();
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
    const tl = buildTimeline(p);
    const ts = tl.scenes[p.scenes.indexOf(s)];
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
      const at = h("span", "ks-beat-at", ts?.beats[i] ? clock(ts.beats[i].start) : "");
      const tb = ts?.beats[i];
      at.title = tb?.recorded ? "Starts at" : "Starts at (estimated)";
      head.append(h("span", "ks-beat-n", String(i + 1)), at, h("code", "ks-beat-id", b.id), h("span", "ks-beat-ms", formatDuration(tb ? tb.end - tb.start : beatMs(b, wpm))));
      const rec = p.voiceover?.beats[`${s.id}/${b.id}`];
      if (tb?.recorded) {
        const m = h("span", "ks-beat-rec", "voice");
        m.title = this.voice.has(`${s.id}/${b.id}`) ? "Recorded voiceover" : "Recorded voiceover (its audio isn't in this browser; import the voiceover folder here to hear it)";
        head.append(m);
      } else if (rec) {
        const m = h("span", "ks-beat-rec stale", "voice out of date");
        m.title = "This beat's text changed after it was recorded, so its recording isn't used. Export the voiceover script and run the voiceover again.";
        head.append(m);
      }
      const tools = h("span", "ks-beat-tools");
      const tool = (label: string, title: string, run: () => void, disabled = false) => {
        const x = h("button", "ks-icon-btn", label);
        x.title = title;
        x.setAttribute("aria-label", title);
        x.disabled = disabled;
        x.addEventListener("click", run);
        tools.append(x);
      };
      if (speechAvailable || this.voice.has(`${s.id}/${b.id}`))
        tool("▶", "Speak this beat", () => {
          this.stopSpeaking();
          if (!this.voice.play(`${s.id}/${b.id}`) && speechAvailable) this.narrator.speak([b.text]);
        });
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
        const rec = this.host.space.presentation?.voiceover?.beats[`${s.id}/${b.id}`];
        const chip = head.querySelector<HTMLElement>(".ks-beat-rec");
        const fresh = !!rec && rec.hash === beatHash(b.text);
        (head.querySelector(".ks-beat-ms") as HTMLElement).textContent = formatDuration(fresh ? rec!.ms + (b.pause ?? 0) : beatMs(b, wpm));
        if (chip) {
          chip.classList.toggle("stale", !fresh);
          chip.textContent = fresh ? "voice" : "voice out of date";
        }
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
  renderPanel(section: (title: string, tab?: string) => HTMLElement): void {
    const space = this.host.space;
    const p = space.presentation;
    if (!p) {
      const sec = section("Storyboard");
      sec.append(h("p", "ks-help", "Generate a draft presentation to start."));
      return;
    }
    const s = this.scene();
    // Grouped into tabs by the side panel: Scene, Narration, Voiceover, Video, Export, Settings.
    if (s) this.renderScenePanel(s, section("Scene", "Scene"));
    if (s) this.renderElementsPanel(s, section("Elements", "Scene"));
    this.renderNarrationPanel(section("Narration with AI", "Narration"));
    const vst = voiceoverStatus(p);
    this.renderVoiceoverPanel(section("Voiceover", "Voiceover"), vst);
    this.renderVideoPanel(section("Video (MP4)", "Video"), vst);
    this.renderExportPanel(section("Export", "Export"), vst);
    this.renderSettingsPanel(section("Presentation settings", "Settings"));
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

  /** Copy a prompt for an AI to revise the narration of some scenes, and merge its reply. */
  private renderNarrationPanel(sec: HTMLElement): void {
    const space = this.host.space;
    const p = space.presentation!;
    sec.append(h("p", "ks-help", "The draft shows the notes on screen and reads the same words aloud. An AI separates them: short key points on the slide, a fuller spoken explanation in the narration, with your facts kept. Copy the prompt into any AI chat, then paste its reply below."));
    const scope = h("select", "wb-input");
    const sec2 = scopeScenes(space, "section", this.sceneId);
    scope.append(
      new Option("This scene", "scene"),
      new Option(`This section (${sec2.length} scene${sec2.length === 1 ? "" : "s"})`, "section"),
      new Option(`Whole presentation (${p.scenes.length} scenes)`, "all"),
    );
    scope.value = this.host.pref("narrationScope", "section");
    if (!this.sceneId && scope.value !== "all") scope.value = "all";
    scope.addEventListener("change", () => this.host.setPref("narrationScope", scope.value));
    sec.append(field("Scenes", scope));
    const audience = h("input", "wb-input");
    audience.placeholder = "e.g. second-year nursing students";
    audience.value = this.host.pref("narrationAudience", "");
    audience.addEventListener("change", () => this.host.setPref("narrationAudience", audience.value.trim()));
    sec.append(field("Audience", audience));
    const tone = h("select", "wb-input");
    tone.append(new Option("Conversational", "conversational"), new Option("Warm, like a tutor", "warm"), new Option("Formal, like a lecture", "formal"));
    tone.value = this.host.pref("narrationTone", "conversational");
    tone.addEventListener("change", () => this.host.setPref("narrationTone", tone.value));
    const length = h("select", "wb-input");
    length.append(new Option("Keep the length", "keep"), new Option("Tighter", "tighten"), new Option("A little fuller", "expand"));
    length.value = this.host.pref("narrationLength", "keep");
    length.addEventListener("change", () => this.host.setPref("narrationLength", length.value));
    const row = h("div", "ks-row");
    row.append(tone, length);
    sec.append(field("Tone and length", row));
    const what = h("select", "wb-input");
    what.append(
      new Option("Slides and narration", "both"),
      new Option("Slide text only (keep the narration)", "screen"),
      new Option("Narration only (keep the slides)", "narration"),
    );
    what.title = "Slides and narration: the AI rewrites both, slides as short key points and the voice as fuller explanation. Slide text only: cuts the slides down and leaves what's said alone. Narration only: leaves the slides alone.";
    what.value = this.host.pref<string>("narrationTarget", this.host.pref<string>("narrationScreen", "1") === "0" ? "narration" : "both");
    what.addEventListener("change", () => this.host.setPref("narrationTarget", what.value));
    const target = () => what.value as NarrationTarget;
    sec.append(field("Change", what));
    const copy = h("button", "wb-button primary", "Copy prompt…");
    copy.addEventListener("click", () => {
      const scenes = scopeScenes(space, scope.value as NarrationScope, this.sceneId);
      if (!scenes.length) return this.host.notify("Select a scene first.", "info");
      this.host.share({
        title: "Copy AI prompt to revise the narration",
        message: `${scenes.length} scene${scenes.length === 1 ? "" : "s"}. Paste it into any AI chat, then paste the JSON it returns into Add narration from AI.`,
        text: narrationPrompt(space, scenes, { audience: audience.value, tone: tone.value as NarrationTone, length: length.value as NarrationLength, target: target() }),
        filename: `${space.title || "presentation"} - narration prompt.txt`,
      });
    });
    sec.append(copy);
    const paste = h("details", "ks-details");
    paste.append(h("summary", "", "Add narration from AI"));
    const area = h("textarea", "wb-input");
    area.rows = 5;
    area.placeholder = '{ "scenes": [ { "id": "…", "script": [ { "id": "…", "text": "…" } ] } ] }';
    area.setAttribute("aria-label", "Narration JSON from AI");
    const apply = h("button", "wb-button", "Use this narration");
    apply.addEventListener("click", () => {
      if (!area.value.trim()) return;
      // Try on a copy first, so a reply that changes nothing doesn't leave an empty undo step.
      let trial;
      try {
        trial = mergeNarration(structuredClone(space), area.value, { target: target() });
      } catch (err) {
        this.host.notify(`Couldn't read the narration: ${(err as Error).message}`, "error");
        return;
      }
      if (!trial.scenes) {
        this.host.notify("No scenes were changed." + (trial.warnings[0] ? ` ${trial.warnings[0]}` : ""), "info");
        return;
      }
      this.stopSpeaking();
      this.host.beginEdit();
      this.editing = false;
      const r = mergeNarration(space, area.value, { target: target() });
      for (const w of r.warnings) this.host.log(`${space.title}: ${w}`);
      this.host.log(`${space.title}: narration from AI: ${r.scenes} scene${r.scenes === 1 ? "" : "s"}, ${r.beats} beats${r.reworded ? `, ${r.reworded} on-screen element${r.reworded === 1 ? "" : "s"} reworded` : ""}${r.restored ? `, ${r.restored} cue${r.restored === 1 ? "" : "s"} restored` : ""}.`);
      this.host.changed(true);
      this.render();
      this.host.notify(`New narration for ${r.scenes} scene${r.scenes === 1 ? "" : "s"}${r.reworded ? `, ${r.reworded} on-screen element${r.reworded === 1 ? "" : "s"} reworded` : ""}.${r.warnings.length ? ` ${r.warnings.length} note${r.warnings.length === 1 ? "" : "s"} in Output.` : ""} Undo to go back.`, "info");
    });
    paste.append(area, apply);
    sec.append(paste);
  }

  private renderExportPanel(sec: HTMLElement, vst: VoiceoverStatus): void {
    const space = this.host.space;
    const name = space.title || "presentation";
    sec.append(h("p", "ks-help", vst.recorded ? `Timings use the recorded voiceover (${vst.recorded} of ${vst.total} beats) and estimates for the rest.` : "Timings are estimates from the speaking rate."));
    const row = h("div", "ks-row ks-wrap");
    const btn = (label: string, title: string, run: () => void) => {
      const b = h("button", "wb-button", label);
      b.title = title;
      b.addEventListener("click", run);
      row.append(b);
    };
    btn("Script", "The narration, scene by scene, with start times and cues (Markdown)", () =>
      this.host.share({ title: "Narration script", text: scriptMarkdown(space), filename: `${name} - script.md`, mimeType: "text/markdown" }));

    btn("Captions", "Subtitles timed to the presentation (WebVTT)", () =>
      this.host.share({ title: "Captions", text: captionsVtt(space), filename: `${name}.vtt`, mimeType: "text/vtt" }));
    sec.append(row);
  }

  /** Video (MP4): scenes, size, captions, voice, Make video. */
  private renderVideoPanel(sec: HTMLElement, vst: VoiceoverStatus): void {
    const space = this.host.space;
    const p = space.presentation!;
    const vid = h("div", "ks-panel-stack");
    if (!videoSupported()) {
      vid.append(h("p", "ks-help", "This browser can't make videos. Try Chrome, Edge or Firefox."));
      sec.append(vid);
      return;
    }
    const scope = h("select", "wb-input");
    const sec2 = scopeScenes(space, "section", this.sceneId);
    scope.append(
      new Option(`Whole presentation (${p.scenes.length} scenes)`, "all"),
      new Option(`This section (${sec2.length} scene${sec2.length === 1 ? "" : "s"})`, "section"),
      new Option("This scene", "scene"),
    );
    scope.value = this.host.pref("videoScope", "all");
    if (!this.sceneId) scope.value = "all";
    scope.addEventListener("change", () => this.host.setPref("videoScope", scope.value));
    vid.append(field("Scenes", scope));
    const size = h("select", "wb-input");
    size.append(new Option("1080p (1920×1080)", "1080"), new Option("720p (1280×720)", "720"));
    size.value = this.host.pref("videoSize", "1080");
    size.addEventListener("change", () => this.host.setPref("videoSize", size.value));
    vid.append(field("Size", size));
    const burn = h("input");
    burn.type = "checkbox";
    burn.checked = this.host.pref<string>("videoBurn", "0") === "1";
    burn.addEventListener("change", () => this.host.setPref("videoBurn", burn.checked ? "1" : "0"));
    const burnLabel = h("label", "ks-check");
    burnLabel.title = "Draw the captions into the picture. Either way the video has a captions track that players can switch on.";
    burnLabel.append(burn, document.createTextNode(" Burn in captions"));
    vid.append(burnLabel);
    if (vst.recorded) {
      const au = h("input");
      au.type = "checkbox";
      au.checked = this.host.pref<string>("videoVoice", "1") === "1";
      au.addEventListener("change", () => this.host.setPref("videoVoice", au.checked ? "1" : "0"));
      const auLabel = h("label", "ks-check");
      auLabel.title = "Mix the recorded voiceover into the video. Beats without a recording (or recorded before their text changed) are silent.";
      auLabel.append(au, document.createTextNode(" Include the recorded voice"));
      vid.append(auLabel);
    }
    const make = h("button", "wb-button primary", "Make video…");
    make.title = "Silent for now (the voiceover comes later), with captions; made in this browser, faster than real time";
    make.addEventListener("click", () => void this.makeVideo(scope.value as NarrationScope));
    vid.append(make, h("p", "ks-help", `${vst.recorded ? "With the recorded voice where there is one" : "Silent until a voiceover is imported"}, and a captions track. Uses this theme. Keep this tab open while it's made.`));
    sec.append(vid);
  }

  /** Voiceover: the script for the Python tool, the tool itself, import of its folder, status. */
  private renderVoiceoverPanel(sec: HTMLElement, st: VoiceoverStatus): void {
    const space = this.host.space;
    const p = space.presentation!;
    const name = space.title || "presentation";
    const box = h("div", "ks-panel-stack");
    const line = !p.voiceover
      ? "No voiceover yet. The browser's voice reads the narration."
      : `Recorded: ${st.recorded} of ${st.total} beats` + (st.stale ? `, ${st.stale} out of date (text changed since)` : "") + (st.missing ? `, ${st.missing} not recorded` : "") + `.${p.voiceover.voice ? ` Voice: ${p.voiceover.voice}.` : ""}`;
    const status = h("p", "ks-help ks-vo-status", line);
    box.append(status);
    if (p.voiceover && this.voice.size < st.recorded) {
      const miss = st.recorded - this.voice.size;
      box.append(h("p", "ks-help", `${miss} recorded beat${miss === 1 ? "'s" : "s'"} audio isn't in this browser; the timings still apply. Import the voiceover folder here to hear ${miss === 1 ? "it" : "them"}.`));
    }
    box.append(
      h("p", "ks-help", "1. Download the voiceover script and the Python tool. 2. Run: python voiceover.py \"" + name + " - voiceover.json\" voiceover/  (Edge's online voices with pip install edge-tts; or --engine kokoro for Kokoro on your computer; say, espeak and pyttsx3 also work offline). 3. Import the voiceover folder. Run it again after changing the narration: only changed beats are remade."),
      h("p", "ks-help", "Words said wrong? Keep a pronunciations.txt beside the tool, one line each, such as \"hemostasis = hee-moh-stay-sis\" (python voiceover.py --init-lexicon starts one; --try \"a sentence\" lets you hear it). The next run remakes only the beats it changes. The browser's own voice doesn't use it."),
    );
    const row = h("div", "ks-row ks-wrap");
    const b1 = h("button", "wb-button", "Voiceover script");
    b1.title = "Every beat with its id and the text to read, for the voiceover tool (JSON)";
    b1.addEventListener("click", () =>
      this.host.share({ title: "Voiceover script", text: JSON.stringify(voiceoverScript(space), null, 2), filename: `${name} - voiceover.json`, mimeType: "application/json" }));
    const b2 = h("button", "wb-button", "Python tool");
    b2.title = "voiceover.py: makes one audio file per beat and manifest.json from the voiceover script";
    b2.addEventListener("click", () =>
      this.host.share({ title: "Voiceover tool (Python)", text: voiceoverPy, filename: "voiceover.py", mimeType: "text/x-python", message: "Run it with Python 3.9 or later. See the top of the file for engines and options." }));
    const pick = h("input");
    pick.type = "file";
    pick.multiple = true;
    pick.setAttribute("webkitdirectory", "");
    pick.hidden = true;
    pick.addEventListener("change", () => {
      const files = [...(pick.files ?? [])];
      pick.value = "";
      if (files.length) void this.importVoiceover(files);
    });
    const b3 = h("button", "wb-button primary", "Import voiceover…");
    b3.title = "Choose the folder the voiceover tool wrote (with manifest.json and the audio files)";
    b3.addEventListener("click", () => pick.click());
    row.append(b1, b2, b3, pick);
    if (p.voiceover) {
      const b4 = h("button", "wb-button", "Remove");
      b4.title = "Remove the voiceover: timings go back to estimates, and this browser's copy of the audio is deleted";
      b4.addEventListener("click", () => void this.removeVoiceover());
      row.append(b4);
    }
    box.append(row);
    sec.append(box);
  }

  /** Import the folder the voiceover tool wrote: manifest.json and one audio file per beat. */
  async importVoiceover(files: File[]): Promise<void> {
    const space = this.host.space;
    const p = space.presentation;
    if (!p) return;
    const rel = (f: File) => (f.webkitRelativePath || f.name).replace(/\\/g, "/");
    const manifests = files.filter((f) => /(^|\/)manifest\.json$/i.test(rel(f))).sort((a, b) => rel(a).split("/").length - rel(b).split("/").length);
    if (!manifests.length) return this.host.notify("That folder has no manifest.json. Choose the folder the voiceover tool wrote.", "error");
    let m: Manifest;
    try {
      m = parseManifest(await manifests[0].text());
    } catch (err) {
      return this.host.notify(`Couldn't read the voiceover: ${(err as Error).message}`, "error");
    }
    const base = rel(manifests[0]).replace(/manifest\.json$/i, "");
    const byPath = new Map(files.map((f) => [rel(f), f]));
    const fileFor = (b: ManifestBeat) => byPath.get(base + b.file.replace(/^\.\//, "")) ?? (files.length === 1 ? undefined : byPath.get(b.file));
    const trial = applyManifest(structuredClone(p), m, (b) => !!fileFor(b));
    const keep = [...trial.matched, ...trial.stale];
    if (!keep.length) {
      const why = trial.unknown.length === m.beats.length ? "none of its beats are in this presentation" : trial.missingFiles.length ? "its audio files weren't found next to manifest.json" : "it lists no beats";
      return this.host.notify(`Nothing imported: ${why}.`, "error");
    }
    const byId = new Map(m.beats.map((b) => [b.id, b]));
    try {
      await putAudio(space.id, keep.map((id) => {
        const b = byId.get(id)!;
        return { beat: id, hash: b.hash || voiceoverHashFor(p, id), blob: fileFor(b)! };
      }));
    } catch (err) {
      return this.host.notify(`Couldn't store the audio in this browser: ${(err as Error).message}`, "error");
    }
    this.stopSpeaking();
    this.host.beginEdit();
    this.editing = false;
    const r = applyManifest(p, m, (b) => !!fileFor(b));
    this.host.changed(true);
    this.voiceFor = "";
    await this.loadVoice();
    this.render();
    this.host.selectionChanged();
    if (m.space && m.space !== space.id) this.host.log(`${space.title}: the voiceover was made for another map ("${m.space}"); beats were matched by id.`);
    if (r.stale.length) this.host.log(`${space.title}: ${r.stale.length} recorded beat(s) were made from older text and aren't used: ${r.stale.slice(0, 12).join(", ")}${r.stale.length > 12 ? "…" : ""}`);
    if (r.unknown.length) this.host.log(`${space.title}: ${r.unknown.length} beat(s) in the manifest aren't in this presentation: ${r.unknown.slice(0, 12).join(", ")}${r.unknown.length > 12 ? "…" : ""}`);
    if (r.missingFiles.length) this.host.log(`${space.title}: ${r.missingFiles.length} audio file(s) listed in the manifest weren't found: ${r.missingFiles.slice(0, 12).join(", ")}${r.missingFiles.length > 12 ? "…" : ""}`);
    const st = voiceoverStatus(p);
    this.host.log(`${space.title}: voiceover imported (${m.engine ?? "?"}${m.voice ? `, ${m.voice}` : ""}): ${r.matched.length} beats; recorded ${st.recorded} of ${st.total}.`);
    const extra = r.stale.length + r.unknown.length + r.missingFiles.length;
    this.host.notify(`Voiceover imported: ${r.matched.length} beat${r.matched.length === 1 ? "" : "s"}. ${st.recorded} of ${st.total} beats now use the recorded voice${extra ? `; ${extra} note${extra === 1 ? "" : "s"} in Output` : ""}.`, "info");
  }

  private async removeVoiceover(): Promise<void> {
    const space = this.host.space;
    const p = space.presentation;
    if (!p?.voiceover) return;
    this.stopSpeaking();
    this.host.beginEdit();
    this.editing = false;
    delete p.voiceover;
    this.host.changed(true);
    const n = await deleteAudio(space.id).catch(() => 0);
    this.voiceFor = "";
    await this.loadVoice();
    this.render();
    this.host.selectionChanged();
    this.host.notify(`Voiceover removed${n ? ` (${n} recordings deleted from this browser)` : ""}. Undo restores the timings; import the folder again for the audio.`, "info");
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
