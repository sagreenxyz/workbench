/**
 * The presentation's timeline: when each scene, beat and cue happens. Timings are worked out, never
 * stored: from the estimated speaking rate, replaced beat by beat with measured lengths (browser speech
 * now, a voiceover manifest later). The player is a function of the time t on this timeline.
 * See docs/presentation-plan.md (Timing). No browser APIs here.
 */
import type { KsCue, KsPresentation, KsScene } from "./model";
import { DEFAULT_TRANSITION, DEFAULT_WPM, type SceneState } from "./presentation";
import { beatKey, voiceoverTiming } from "./voiceover";

export { beatKey };

export interface TimedBeat {
  /** Index of the beat in its scene. */
  index: number;
  /** "<scene id>/<beat id>": the key for measured lengths and, later, voiceover audio. */
  key: string;
  start: number;
  /** When speaking ends (the pause follows). */
  speechEnd: number;
  /** speechEnd + pause. */
  end: number;
  /** Word start times from the recorded voiceover, ms from `start` (when the beat's length is the recorded one). */
  words?: number[];
  /** The beat's length is its recording's. */
  recorded?: boolean;
}

export interface TimedScene {
  index: number;
  id: string;
  start: number;
  /** Length of the scene's entrance transition (0 for the first scene or a cut). */
  transitionMs: number;
  /** When the first beat starts (after the transition). */
  contentStart: number;
  end: number;
  beats: TimedBeat[];
}

export interface Timeline {
  scenes: TimedScene[];
  total: number;
}

/** Shortest time a beat with no words gets, so an empty beat is still visible. */
const MIN_BEAT = 600;


/** Estimated speaking time of a beat's text, in ms. */
export function estimateSpeech(text: string, wpm = DEFAULT_WPM): number {
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  return Math.max(MIN_BEAT, Math.round((words / wpm) * 60000));
}

/**
 * Build the timeline. A beat's speaking time is, in order of preference: `measured` (beat keys to
 * speaking times without the pause, e.g. timed browser speech), the recorded voiceover's length (if
 * its text hasn't changed), or the estimate from the speaking rate. `useVoiceover: false` ignores
 * the recordings (when the browser voice reads instead).
 */
export function buildTimeline(p: KsPresentation, measured?: ReadonlyMap<string, number>, useVoiceover = true): Timeline {
  const vo = useVoiceover ? voiceoverTiming(p) : null;
  const wpm = p.settings?.wpm ?? DEFAULT_WPM;
  const def = p.settings?.transition ?? DEFAULT_TRANSITION;
  const scenes: TimedScene[] = [];
  let t = 0;
  p.scenes.forEach((s, i) => {
    const tr = s.transition ?? def;
    const transitionMs = i === 0 || tr.type === "cut" ? 0 : Math.max(0, tr.ms ?? 0);
    const start = t;
    t += transitionMs;
    const contentStart = t;
    const beats: TimedBeat[] = s.script.map((b, j) => {
      const key = beatKey(s.id, b.id);
      const m = measured?.get(key);
      const rec = m === undefined ? vo?.ms.get(key) : undefined;
      const speech = m ?? rec ?? estimateSpeech(b.text, wpm);
      const bs = t;
      t += speech;
      const speechEnd = t;
      t += b.pause ?? 0;
      const words = rec !== undefined ? vo?.words.get(key) : undefined;
      return { index: j, key, start: bs, speechEnd, end: t, ...(rec !== undefined ? { recorded: true } : {}), ...(words ? { words } : {}) };
    });
    if (!beats.length) t += MIN_BEAT;
    scenes.push({ index: i, id: s.id, start, transitionMs, contentStart, end: t, beats });
  });
  return { scenes, total: t };
}

export interface Position {
  scene: number;
  /** Beat index, or -1 during the entrance transition (or in a scene without beats). */
  beat: number;
  /** 0..1 while the scene is entering; null otherwise. */
  transition: number | null;
}

/** Where time t falls. t is clamped to the timeline. */
export function locate(tl: Timeline, t: number): Position {
  if (!tl.scenes.length) return { scene: -1, beat: -1, transition: null };
  const tt = Math.max(0, Math.min(t, tl.total));
  let lo = 0, hi = tl.scenes.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (tl.scenes[mid].start <= tt) lo = mid;
    else hi = mid - 1;
  }
  const sc = tl.scenes[lo];
  if (tt < sc.contentStart) return { scene: lo, beat: -1, transition: sc.transitionMs ? (tt - sc.start) / sc.transitionMs : null };
  let beat = -1;
  for (const b of sc.beats) if (b.start <= tt) beat = b.index;
  return { scene: lo, beat, transition: null };
}

/** When a cue fires, in timeline ms. */
export function cueTime(b: TimedBeat, text: string, c: KsCue): number {
  if (c.at === "end") return b.speechEnd;
  if (typeof c.at === "number" && c.at > 0) {
    if (b.words?.length) return Math.min(b.speechEnd, b.start + b.words[Math.min(c.at, b.words.length - 1)]);
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    return words ? b.start + Math.round(((b.speechEnd - b.start) * Math.min(c.at, words)) / words) : b.start;
  }
  return b.start;
}

/** The scene as it looks at time t (cues that have fired by t applied, in order). */
export function stateAtTime(scene: KsScene, ts: TimedScene, t: number): SceneState {
  const st: SceneState = {
    visible: new Set(scene.elements.filter((e) => !e.hidden).map((e) => e.id)),
    highlight: [],
    focus: [...(scene.elements.find((e) => e.type === "map")?.focus ?? [])],
    answered: new Set(),
  };
  const fired: { at: number; order: number; c: KsCue }[] = [];
  let order = 0;
  scene.script.forEach((b, i) => {
    const tb = ts.beats[i];
    if (!tb) return;
    for (const c of b.cues ?? []) {
      const at = cueTime(tb, b.text, c);
      if (at <= t) fired.push({ at, order: order++, c });
    }
  });
  fired.sort((a, b) => a.at - b.at || a.order - b.order);
  for (const { c } of fired) {
    if (c.do === "reveal" && c.target) st.visible.add(c.target);
    else if (c.do === "hide" && c.target) st.visible.delete(c.target);
    else if (c.do === "answer" && c.target) st.answered.add(c.target);
    else if (c.do === "highlight") st.highlight = [...(c.targets ?? [])];
    else if (c.do === "focus") st.focus = [...(c.targets ?? [])];
  }
  return st;
}

/** m:ss (or h:mm:ss). */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
}
