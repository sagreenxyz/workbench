/**
 * Exports of a presentation's narration: a readable script with timestamps (Markdown), the voiceover
 * script (JSON, the contract with the future Python voiceover tool), and captions (WebVTT). Timings
 * come from the timeline: estimates unless measured lengths are given. No browser APIs here.
 */
import type { KsPresentation, KsSpace } from "./model";
import { DEFAULT_WPM, elementText, sceneTitle } from "./presentation";
import { buildTimeline, clock, type Timeline } from "./timeline";
import { beatHash, beatKey, beatSay } from "./voiceover";

const CUE_WORDS: Record<string, string> = { reveal: "show", hide: "hide", highlight: "highlight", focus: "frame map on", answer: "show answer" };

/** A readable narration script, scene by scene, with start times and cue notes. */
export function scriptMarkdown(space: KsSpace, measured?: ReadonlyMap<string, number>): string {
  const p = space.presentation!;
  const tl = buildTimeline(p, measured);
  const name = (id: string) => space.items.find((i) => i.id === id)?.label ?? space.groups?.find((g) => g.id === id)?.label ?? id;
  const lines = [
    `# ${space.title}: narration script`,
    "",
    `${p.scenes.length} scenes · about ${clock(tl.total)} at ${p.settings?.wpm ?? DEFAULT_WPM} words a minute (estimated unless recorded; read-aloud timings will differ).`,
    "",
  ];
  p.scenes.forEach((s, i) => {
    const ts = tl.scenes[i];
    lines.push(`## ${clock(ts.start)} · Scene ${i + 1}: ${sceneTitle(space, s)}`, "", `*${s.kind}${s.edited ? " · edited" : ""} · ${s.id}*`, "");
    s.script.forEach((b, j) => {
      const tb = ts.beats[j];
      const cues = (b.cues ?? [])
        .map((c) => {
          const what = c.target ? elementText(space, s.elements.find((e) => e.id === c.target) ?? { id: "", type: "text" }).slice(0, 40) || c.target : (c.targets ?? []).map(name).join(", ");
          const when = c.at === "end" ? " (at end)" : typeof c.at === "number" && c.at > 0 ? ` (at word ${c.at + 1})` : "";
          return `${CUE_WORDS[c.do]}: ${what}${when}`;
        })
        .join("; ");
      lines.push(`- **${clock(tb.start)}** ${b.text}${cues ? `  \n  *[${cues}]*` : ""}${b.pause ? `  \n  *(pause ${Math.round(b.pause / 100) / 10} s)*` : ""}`);
    });
    lines.push("");
  });
  return lines.join("\n");
}

export interface VoiceoverScript {
  version: 1;
  space: string;
  title: string;
  wpm: number;
  /** `say` is what the voice reads (the text made speakable); `hash` identifies that text in the manifest. */
  beats: { id: string; scene: string; text: string; say: string; hash: string; pause?: number }[];
}

/**
 * The voiceover script: every beat with its id ("<scene id>/<beat id>"), in order. A voiceover tool
 * (tools/voiceover/voiceover.py) writes one audio file per beat and a manifest of { id, file, ms, hash,
 * words } that Workbench imports (docs/presentation-plan.md).
 */
export function voiceoverScript(space: KsSpace): VoiceoverScript {
  const p = space.presentation!;
  return {
    version: 1,
    space: space.id,
    title: space.title,
    wpm: p.settings?.wpm ?? DEFAULT_WPM,
    beats: p.scenes.flatMap((s) =>
      s.script.map((b) => ({ id: beatKey(s.id, b.id), scene: s.id, text: b.text, say: beatSay(b.text), hash: beatHash(b.text), ...(b.pause ? { pause: b.pause } : {}) })),
    ),
  };
}

const vttTime = (ms: number) => {
  const t = Math.max(0, Math.round(ms));
  const h = Math.floor(t / 3600000), m = Math.floor((t % 3600000) / 60000), s = Math.floor((t % 60000) / 1000), x = t % 1000;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(x).padStart(3, "0")}`;
};

/** Split text into caption blocks of at most two lines of about `width` characters. */
export function captionBlocks(text: string, width = 42): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    if (line && (line + " " + w).length > width) {
      lines.push(line);
      line = w;
    } else line = line ? `${line} ${w}` : w;
  }
  if (line) lines.push(line);
  const blocks: string[] = [];
  for (let i = 0; i < lines.length; i += 2) blocks.push(lines.slice(i, i + 2).join("\n"));
  return blocks;
}

export interface CaptionCue {
  start: number;
  end: number;
  text: string;
}

/** Caption cues: each beat's narration while it's spoken, in blocks of up to two lines, timed proportionally. */
export function captionCues(p: KsPresentation, tl: Timeline): CaptionCue[] {
  const out: CaptionCue[] = [];
  p.scenes.forEach((s, i) => {
    s.script.forEach((b, j) => {
      const tb = tl.scenes[i]?.beats[j];
      if (!tb) return;
      const blocks = captionBlocks(b.text);
      const total = blocks.reduce((k, x) => k + x.length, 0) || 1;
      let t = tb.start;
      for (const block of blocks) {
        const len = ((tb.speechEnd - tb.start) * block.length) / total;
        out.push({ start: t, end: t + len, text: block });
        t += len;
      }
    });
  });
  return out;
}

/** WebVTT from caption cues. `note` adds a NOTE block after the header. */
export function vttFromCues(cues: CaptionCue[], note?: string): string {
  const out = ["WEBVTT", ""];
  if (note) out.push(`NOTE ${note.replace(/-->/g, "→")}`, "");
  cues.forEach((c, n) => out.push(String(n + 1), `${vttTime(c.start)} --> ${vttTime(c.end)}`, c.text.replace(/-->/g, "→"), ""));
  return out.join("\n");
}

/** WebVTT captions: each beat's narration while it's spoken, in blocks of up to two lines. */
export function captionsVtt(space: KsSpace, measured?: ReadonlyMap<string, number>, tl?: Timeline): string {
  const p = space.presentation!;
  return vttFromCues(captionCues(p, tl ?? buildTimeline(p, measured)), `${space.title} (timings estimated unless measured)`);
}
