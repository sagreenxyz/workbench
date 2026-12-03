/**
 * Video export in the browser (presentation phase 5). The presentation is a function of time, so the
 * video is made by stepping t through the timeline: each distinct scene state is drawn once by the same
 * stage the player uses (stage.ts), snapshotted to an image (the stage's DOM with its computed styles
 * inlined, inside an SVG foreignObject), and frames are composited on a canvas (reveal fades, scene
 * transitions, burned-in captions) and encoded with WebCodecs through Mediabunny into an MP4, faster
 * than real time. Static stretches become long frames (at most one second), so files stay small.
 * See docs/presentation-plan.md (Video).
 */
import {
  AudioBufferSource,
  BufferTarget,
  getFirstEncodableAudioCodec,
  CanvasSource,
  getFirstEncodableVideoCodec,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  StreamTarget,
  TextSubtitleSource,
  type AudioCodec,
  type Target,
  type VideoCodec,
} from "mediabunny";
import type { KsPresentation, KsScene, KsSpace } from "./model";
import { DEFAULT_TRANSITION, type SceneState } from "./presentation";
import { captionCues, vttFromCues, type CaptionCue } from "./script-export";
import { SceneStage, STAGE_H, STAGE_W } from "./stage";
import { buildTimeline, cueTime, stateAtTime, type Timeline } from "./timeline";

export type VideoSize = 1080 | 720;

export interface VideoOptions {
  /** Output height: 1080 (1920×1080) or 720 (1280×720). */
  size?: VideoSize;
  /** Frames per second during motion (default 30). */
  fps?: number;
  /** Draw the captions into the picture. */
  burnCaptions?: boolean;
  /** Add the captions as a subtitle track players can switch on (default true). */
  captionTrack?: boolean;
  /** Measured beat lengths (from read aloud), keyed "<scene>/<beat>". */
  measured?: ReadonlyMap<string, number>;
  /** Write to a file the user picked (Chrome, Edge) instead of building the video in memory. */
  writable?: WritableStream;
  /** Recorded voiceover audio by beat key; beats without one are silent. */
  audio?: ReadonlyMap<string, Blob>;
}

export interface VideoProgress {
  /** 0..1 */
  done: number;
  /** Timeline position reached, ms. */
  t: number;
  total: number;
  scene: number;
  scenes: number;
}

export interface VideoResult {
  /** The video, unless it was written to a picked file. */
  blob?: Blob;
  bytes: number;
  codec: VideoCodec;
  /** The audio codec, when the video has the recorded voice. */
  audioCodec?: AudioCodec;
  /** Recordings that couldn't be decoded (left silent). */
  audioErrors?: number;
  ms: number;
  frames: number;
  width: number;
  height: number;
}

/** How long a reveal, hide or highlight takes to fade in (as in the player). */
const FADE = 350;
/** Longest a still frame lasts, so seeking stays accurate. */
const MAX_STILL = 1000;

/** Whether this browser can export video at all. */
export function videoSupported(): boolean {
  return typeof VideoEncoder !== "undefined" && typeof VideoFrame !== "undefined";
}

/** A presentation with only some of its scenes (the first keeps no entrance transition). */
export function subPresentation(p: KsPresentation, scenes: KsScene[]): KsPresentation {
  return { ...p, scenes };
}

const sigOf = (i: number, st: SceneState) =>
  `${i}|${[...st.visible].sort().join()}|${st.highlight.join()}|${st.focus.join()}|${[...st.answered].sort().join()}`;

const ease = (x: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 2);

/**
 * Snapshots the live stage: renders a scene state off screen (inside `parent`, so it inherits the app's
 * theme and fonts) and turns it into a canvas at the output size.
 */
class Snapshotter {
  private host: HTMLDivElement;
  private stage = new SceneStage();
  private frame: HTMLIFrameElement;
  private defaults = new Map<string, Map<string, string>>();

  constructor(parent: HTMLElement, private W: number, private H: number) {
    this.host = document.createElement("div");
    this.host.className = "ks-video-host";
    this.host.setAttribute("aria-hidden", "true");
    this.host.append(this.stage.el);
    parent.append(this.host);
    // A blank document for default styles, so only what differs from them is inlined.
    this.frame = document.createElement("iframe");
    this.frame.className = "ks-video-defaults";
    this.frame.setAttribute("aria-hidden", "true");
    this.frame.tabIndex = -1;
    parent.append(this.frame);
  }

  dispose(): void {
    this.host.remove();
    this.frame.remove();
  }

  async shot(space: KsSpace, scene: KsScene, st: SceneState): Promise<HTMLCanvasElement> {
    this.stage.render(space, scene, st, {});
    this.stage.settle();
    const clone = this.stage.el.cloneNode(true) as HTMLElement;
    this.inline(this.stage.el, clone);
    clone.style.transform = "none";
    clone.style.boxShadow = "none";
    clone.style.left = "0";
    clone.style.top = "0";
    clone.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
    const xml = new XMLSerializer().serializeToString(clone);
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${this.W}" height="${this.H}" viewBox="0 0 ${STAGE_W} ${STAGE_H}">` +
      `<foreignObject x="0" y="0" width="${STAGE_W}" height="${STAGE_H}">${xml}</foreignObject></svg>`;
    const img = new Image();
    img.width = this.W;
    img.height = this.H;
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    await img.decode();
    const c = document.createElement("canvas");
    c.width = this.W;
    c.height = this.H;
    const g = c.getContext("2d")!;
    g.fillStyle = getComputedStyle(this.stage.el).backgroundColor || "#fff";
    g.fillRect(0, 0, this.W, this.H);
    g.drawImage(img, 0, 0, this.W, this.H);
    return c;
  }

  /** Copy each element's computed style (where it differs from the default) onto its clone. */
  private inline(src: Element, dst: Element): void {
    const cs = getComputedStyle(src);
    const def = this.defaultsFor(src);
    let style = "";
    for (let i = 0; i < cs.length; i++) {
      const prop = cs[i];
      if (prop.startsWith("--") || prop === "d" || prop.startsWith("transition") || prop.startsWith("animation")) continue;
      const v = cs.getPropertyValue(prop);
      if (v !== def.get(prop)) style += `${prop}:${v};`;
    }
    dst.setAttribute("style", style);
    dst.removeAttribute("class");
    const a = src.children, b = dst.children;
    for (let i = 0; i < a.length && i < b.length; i++) this.inline(a[i], b[i]);
  }

  private defaultsFor(el: Element): Map<string, string> {
    const key = `${el.namespaceURI}|${el.localName}`;
    let m = this.defaults.get(key);
    if (m) return m;
    const doc = this.frame.contentDocument!;
    const probe = doc.createElementNS(el.namespaceURI, el.localName);
    const svgRoot = el.namespaceURI === "http://www.w3.org/2000/svg" && el.localName !== "svg" ? doc.createElementNS(el.namespaceURI, "svg") : null;
    if (svgRoot) {
      svgRoot.append(probe);
      doc.body.append(svgRoot);
    } else doc.body.append(probe);
    const cs = this.frame.contentWindow!.getComputedStyle(probe);
    m = new Map();
    for (let i = 0; i < cs.length; i++) m.set(cs[i], cs.getPropertyValue(cs[i]));
    (svgRoot ?? probe).remove();
    this.defaults.set(key, m);
    return m;
  }
}

/** Draw caption text near the bottom of the frame, as in the player. */
function drawCaption(g: CanvasRenderingContext2D, text: string, W: number, H: number, font: string): void {
  const k = W / STAGE_W;
  const size = Math.round(34 * k);
  g.font = `600 ${size}px ${font}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  const lines = text.split("\n");
  const lh = Math.round(size * 1.3);
  const padX = Math.round(22 * k), padY = Math.round(12 * k);
  const w = Math.max(...lines.map((l) => g.measureText(l).width)) + padX * 2;
  const h = lines.length * lh + padY * 2;
  const x = (W - w) / 2, y = H - h - Math.round(44 * k);
  g.fillStyle = "rgba(0, 0, 0, 0.78)";
  g.beginPath();
  g.roundRect(x, y, w, h, Math.round(10 * k));
  g.fill();
  g.fillStyle = "#fff";
  lines.forEach((l, i) => g.fillText(l, W / 2, y + padY + lh * i + lh / 2));
}

/** Times at which something on screen starts changing, ascending. */
function changeTimes(p: KsPresentation, tl: Timeline, caps: CaptionCue[] | null): number[] {
  const set = new Set<number>();
  p.scenes.forEach((s, i) => {
    const ts = tl.scenes[i];
    set.add(ts.start);
    set.add(ts.contentStart);
    s.script.forEach((b, j) => {
      const tb = ts.beats[j];
      if (tb) for (const c of b.cues ?? []) set.add(cueTime(tb, b.text, c));
    });
  });
  for (const c of caps ?? []) {
    set.add(c.start);
    set.add(c.end);
  }
  return [...set].sort((a, b) => a - b);
}

/**
 * Make the video. `parent` hosts the off-screen stage (use the Knowledge Spaces tab element, so the
 * theme and fonts match). Rejects with an AbortError if `signal` aborts.
 */
export async function exportVideo(
  space: KsSpace,
  p: KsPresentation,
  parent: HTMLElement,
  opts: VideoOptions = {},
  onProgress?: (pr: VideoProgress) => void,
  signal?: AbortSignal,
): Promise<VideoResult> {
  if (!videoSupported()) throw new Error("this browser can't encode video (try Chrome, Edge or Firefox)");
  if (!p.scenes.length) throw new Error("there are no scenes to put in the video");
  const height = opts.size === 720 ? 720 : 1080;
  const width = Math.round((height * 16) / 9);
  const fps = Math.max(1, Math.min(60, opts.fps ?? 30));
  const frameMs = 1000 / fps;
  const tl = buildTimeline(p, opts.measured);
  const allCaps = captionCues(p, tl);
  const caps = opts.burnCaptions ? allCaps : null;
  const changes = changeTimes(p, tl, caps);
  const codec = await getFirstEncodableVideoCodec(["avc", "vp9", "av1", "vp8"], { width, height, quality: QUALITY_HIGH, frameRate: fps });
  if (!codec) throw new Error("this browser has no video encoder for MP4");

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext("2d")!;
  const target: Target = opts.writable ? new StreamTarget(opts.writable as WritableStream, { chunked: true }) : new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: opts.writable ? false : "in-memory" }), target });
  const source = new CanvasSource(canvas, { codec, quality: QUALITY_HIGH, keyFrameInterval: 4 });
  output.addVideoTrack(source, { frameRate: fps });
  let subs: TextSubtitleSource | null = null;
  if (opts.captionTrack !== false && allCaps.length) {
    subs = new TextSubtitleSource("webvtt");
    output.addSubtitleTrack(subs, { languageCode: (document.documentElement.lang || "en").startsWith("en") ? "eng" : "und", name: "Captions" });
  }
  output.setMetadataTags({ title: space.title });
  const voice = opts.audio?.size ? new VoiceTrack(tl, opts.audio) : null;
  let audioCodec: AudioCodec | null = null;
  if (voice) {
    audioCodec = await getFirstEncodableAudioCodec(["aac", "opus"], { numberOfChannels: 1, sampleRate: VoiceTrack.RATE, quality: QUALITY_HIGH });
    if (audioCodec) {
      voice.source = new AudioBufferSource({ codec: audioCodec, quality: QUALITY_HIGH });
      output.addAudioTrack(voice.source, { languageCode: "und", name: "Voiceover" });
    }
  }

  const snap = new Snapshotter(parent, width, height);
  const cache = new Map<string, HTMLCanvasElement>();
  const font = getComputedStyle(parent).fontFamily || "system-ui, sans-serif";
  const image = async (i: number, st: SceneState) => {
    const key = sigOf(i, st);
    let c = cache.get(key);
    if (c) {
      cache.delete(key);
      cache.set(key, c);
      return c;
    }
    c = await snap.shot(space, p.scenes[i], st);
    cache.set(key, c);
    while (cache.size > 4) cache.delete(cache.keys().next().value!);
    return c;
  };
  const abortIf = () => {
    if (signal?.aborted) throw new DOMException("Video export cancelled", "AbortError");
  };

  let frames = 0;
  try {
    await output.start();
    if (subs) await subs.add(vttFromCues(allCaps));
    const lastFrame = Math.max(1, Math.ceil(tl.total / frameMs));
    let ci = 0; // index into changes: first change time > t
    let scene = 0;
    for (let f = 0; f < lastFrame; ) {
      abortIf();
      const t = f * frameMs;
      while (scene < tl.scenes.length - 1 && tl.scenes[scene + 1].start <= t) scene++;
      const ts = tl.scenes[scene];
      const sc = p.scenes[scene];
      let animating = false;
      g.globalAlpha = 1;
      if (t < ts.contentStart && ts.transitionMs > 0 && scene > 0) {
        // Entrance transition: the previous scene's last state under the new scene's first.
        animating = true;
        const e = ease((t - ts.start) / ts.transitionMs);
        const prevTs = tl.scenes[scene - 1];
        const out = await image(scene - 1, stateAtTime(p.scenes[scene - 1], prevTs, prevTs.end));
        const inn = await image(scene, stateAtTime(sc, ts, t));
        const tr = sc.transition ?? p.settings?.transition ?? DEFAULT_TRANSITION;
        g.clearRect(0, 0, width, height);
        if (tr.type === "slide") {
          g.drawImage(out, -e * width, 0);
          g.drawImage(inn, (1 - e) * width, 0);
        } else {
          g.drawImage(out, 0, 0);
          g.globalAlpha = e;
          g.drawImage(inn, 0, 0);
          g.globalAlpha = 1;
        }
      } else {
        const st = stateAtTime(sc, ts, t);
        const cur = await image(scene, st);
        // The latest change in this scene: fade from the state just before it.
        let last = -1;
        for (let k = ci - 1; k >= 0 && changes[k] >= ts.contentStart; k--) {
          if (changes[k] <= t) {
            last = changes[k];
            break;
          }
        }
        let drawn = false;
        if (last > ts.contentStart && t - last < FADE) {
          const before = stateAtTime(sc, ts, last - 0.5);
          if (sigOf(scene, before) !== sigOf(scene, st)) {
            animating = true;
            const prev = await image(scene, before);
            g.drawImage(prev, 0, 0);
            g.globalAlpha = ease((t - last) / FADE);
            g.drawImage(cur, 0, 0);
            g.globalAlpha = 1;
            drawn = true;
          }
        }
        if (!drawn) g.drawImage(cur, 0, 0);
      }
      if (caps) {
        const cap = caps.find((c) => c.start <= t && t < c.end);
        if (cap) drawCaption(g, cap.text, width, height, font);
      }
      // How long this frame lasts: one frame while moving, else until the next change (at most a second).
      while (ci < changes.length && changes[ci] <= t) ci++;
      let next = f + 1;
      if (!animating) {
        const until = Math.min(ci < changes.length ? changes[ci] : tl.total, t + MAX_STILL, tl.total);
        next = Math.max(f + 1, Math.min(lastFrame, Math.ceil(until / frameMs - 1e-6)));
      }
      if (voice?.source) await voice.feed(next * frameMs);
      await source.add(t / 1000, ((next - f) * frameMs) / 1000);
      frames++;
      f = next;
      onProgress?.({ done: Math.min(1, (f * frameMs) / tl.total), t: f * frameMs, total: tl.total, scene, scenes: p.scenes.length });
    }
    abortIf();
    if (voice?.source) await voice.feed(tl.total, true);
    await output.finalize();
  } catch (err) {
    if (output.state !== "finalized" && output.state !== "canceled") await output.cancel().catch(() => {});
    throw err;
  } finally {
    snap.dispose();
  }
  const buf = target instanceof BufferTarget ? target.buffer : null;
  return {
    blob: buf ? new Blob([buf], { type: "video/mp4" }) : undefined,
    bytes: buf?.byteLength ?? 0,
    codec,
    ...(voice?.source && audioCodec ? { audioCodec, audioErrors: voice.errors } : {}),
    ms: tl.total,
    frames,
    width,
    height,
  };
}

/** Human-readable codec name. */
export function codecName(c: VideoCodec): string {
  return ({ avc: "H.264", hevc: "H.265", vp9: "VP9", av1: "AV1", vp8: "VP8" } as Record<string, string>)[c] ?? c;
}

/**
 * The voiceover as one audio track: silence, then each recorded beat at its start on the timeline,
 * trimmed so it never runs into the next beat. Fed in step with the video frames, so the muxer can
 * interleave them, and decoded one beat at a time, so a long video doesn't hold all its audio.
 */
class VoiceTrack {
  static readonly RATE = 48000;
  source: AudioBufferSource | null = null;
  errors = 0;
  private items: { key: string; start: number; limit: number }[] = [];
  private next = 0;
  /** Samples written so far. */
  private cursor = 0;

  constructor(tl: Timeline, private audio: ReadonlyMap<string, Blob>) {
    const starts = tl.scenes.flatMap((s) => s.beats.map((b) => b.start)).concat(tl.total);
    starts.sort((a, b) => a - b);
    for (const s of tl.scenes) {
      for (const b of s.beats) {
        if (!audio.has(b.key)) continue;
        const limit = starts.find((x) => x > b.start) ?? tl.total;
        this.items.push({ key: b.key, start: b.start, limit });
      }
    }
  }

  private samples = (ms: number) => Math.round((ms / 1000) * VoiceTrack.RATE);

  private async silence(toSample: number): Promise<void> {
    while (this.cursor < toSample) {
      const n = Math.min(VoiceTrack.RATE, toSample - this.cursor);
      await this.source!.add(new AudioBuffer({ length: n, numberOfChannels: 1, sampleRate: VoiceTrack.RATE }));
      this.cursor += n;
    }
  }

  private async decode(blob: Blob): Promise<AudioBuffer | null> {
    try {
      const ctx = new OfflineAudioContext(1, 1, VoiceTrack.RATE);
      const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
      if (buf.numberOfChannels === 1) return buf;
      // Mix down to mono.
      const out = new AudioBuffer({ length: buf.length, numberOfChannels: 1, sampleRate: VoiceTrack.RATE });
      const o = out.getChannelData(0);
      for (let c = 0; c < buf.numberOfChannels; c++) {
        const d = buf.getChannelData(c);
        for (let i = 0; i < d.length; i++) o[i] += d[i] / buf.numberOfChannels;
      }
      return out;
    } catch {
      this.errors++;
      return null;
    }
  }

  /** Write audio up to `ms` (a little ahead for beats starting soon); `end` pads to exactly `ms`. */
  async feed(ms: number, end = false): Promise<void> {
    while (this.next < this.items.length && this.items[this.next].start <= ms) {
      const it = this.items[this.next++];
      const at = this.samples(it.start);
      if (at < this.cursor) continue; // overlapping (shouldn't happen): skip
      await this.silence(at);
      const buf = await this.decode(this.audio.get(it.key)!);
      if (!buf) continue;
      const room = Math.max(0, this.samples(it.limit) - this.cursor);
      const len = Math.min(buf.length, room);
      if (!len) continue;
      if (len === buf.length) await this.source!.add(buf);
      else {
        const cut = new AudioBuffer({ length: len, numberOfChannels: 1, sampleRate: VoiceTrack.RATE });
        cut.copyToChannel(buf.getChannelData(0).subarray(0, len), 0);
        await this.source!.add(cut);
      }
      this.cursor += len;
    }
    // Keep the audio level with the video between beats.
    const target = this.samples(ms);
    const nextStart = this.next < this.items.length ? this.samples(this.items[this.next].start) : Infinity;
    await this.silence(end ? target : Math.min(target, nextStart));
  }
}
