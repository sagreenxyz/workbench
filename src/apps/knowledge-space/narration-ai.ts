/**
 * Narration with AI: a prompt with the chosen scenes (what's on screen, the notes, the current script)
 * and the merge of the AI's reply back into the presentation, by scene and beat id. The script changes,
 * and, when allowed, the on-screen wording (stored as element text overrides; refs are kept). Reveal and
 * answer cues the reply drops are restored. Rules: docs/ai-prompt-narration.md.
 */
import narrationDoc from "../../../docs/ai-prompt-narration.md?raw";
import type { CueAction, KsBeat, KsCue, KsScene, KsSpace } from "./model";
import { elementText, markEdited, refreshCustomHash, sceneTitle } from "./presentation";
import { extractJson } from "./store";

const BLOCKS = [...narrationDoc.matchAll(/````text\n([\s\S]*?)\n````/g)].map((m) => m[1]);
export const NARRATION_INSTRUCTIONS = BLOCKS[0] ?? narrationDoc;
/** Added when the AI may reword on-screen text. */
export const SCREEN_ALLOWED = BLOCKS[1] ?? "";
/** Added when it may not. */
export const SCREEN_LOCKED = BLOCKS[2] ?? "";
/** Added (with SCREEN_ALLOWED) when only the slide text is to change. */
export const SCREEN_ONLY = BLOCKS[3] ?? "";

/** What the AI changes: the slides and the narration, the slide text only, or the narration only. */
export type NarrationTarget = "both" | "screen" | "narration";

export type NarrationScope = "scene" | "section" | "all";
export type NarrationTone = "conversational" | "warm" | "formal";
export type NarrationLength = "keep" | "tighten" | "expand";

export interface NarrationOptions {
  audience?: string;
  tone?: NarrationTone;
  length?: NarrationLength;
  /** Let the AI reword on-screen text too (default true). Ignored when `target` is given. */
  screen?: boolean;
  /** What to change (default "both", or "narration" when `screen` is false). */
  target?: NarrationTarget;
}

const targetOf = (o: { screen?: boolean; target?: NarrationTarget }): NarrationTarget => o.target ?? (o.screen === false ? "narration" : "both");

const TONE: Record<NarrationTone, string> = {
  conversational: "conversational and clear, like a good lecturer talking to a class",
  warm: "warm and encouraging, like a tutor working with one student",
  formal: "formal and precise, like a recorded lecture",
};
const LENGTH: Record<NarrationLength, string> = {
  keep: "about the same length as now",
  tighten: "tighter than now: cut repetition and filler, keep every point",
  expand: "a little fuller than now: add brief explanations of why each point matters, using only what's in the notes",
};

/** The scenes a scope covers: the scene, its section (from its section opener to the next), or all. */
export function scopeScenes(space: KsSpace, scope: NarrationScope, sceneId: string | null): KsScene[] {
  const scenes = space.presentation?.scenes ?? [];
  if (scope === "all" || !sceneId) return scenes;
  const i = scenes.findIndex((s) => s.id === sceneId);
  if (i < 0) return [];
  if (scope === "scene") return [scenes[i]];
  let a = i;
  while (a > 0 && scenes[a].kind !== "section") a--;
  if (scenes[a].kind !== "section") a = i;
  let b = i + 1;
  while (b < scenes.length && scenes[b].kind !== "section") b++;
  return scenes.slice(a, b);
}

/** The prompt for the given scenes. */
export function narrationPrompt(space: KsSpace, scenes: KsScene[], opts: NarrationOptions = {}): string {
  const data = scenes.map((s) => {
    const items = (s.source.items ?? []).map((id) => space.items.find((i) => i.id === id)).filter(Boolean);
    const c = s.source.challenge?.split("/");
    const ch = c ? space.items.find((i) => i.id === c[0])?.challenges?.find((x) => x.id === c[1]) : undefined;
    return {
      id: s.id,
      kind: s.kind,
      title: sceneTitle(space, s),
      onScreen: s.elements
        .filter((e) => e.type !== "map")
        .map((e) => ({
          id: e.id,
          type: e.type,
          ...(e.type === "challenge" ? {} : { text: elementText(space, e) }),
          ...(e.label ? { label: e.label } : {}),
          ...(e.hidden ? { startsHidden: true } : {}),
        })),
      ...(items.length ? { notes: Object.fromEntries(items.map((it) => [it!.label, it!.notes])) } : {}),
      ...(ch
        ? {
            question: {
              type: ch.type,
              ...(ch.scenario ? { scenario: ch.scenario } : {}),
              prompt: ch.prompt,
              ...(ch.options?.length ? { options: ch.options.map((o) => ({ text: o.text, ...(o.correct ? { correct: true } : {}) })) } : {}),
              ...(ch.answer ? { answer: ch.answer } : {}),
              ...(ch.explanation ? { explanation: ch.explanation } : {}),
            },
          }
        : {}),
      script: s.script,
    };
  });
  const choices = [
    `- Audience: ${opts.audience?.trim() || "learners new to this topic"}.`,
    `- Tone: ${TONE[opts.tone ?? "conversational"]}.`,
    `- Length: ${LENGTH[opts.length ?? "keep"]}.`,
    targetOf(opts) === "screen"
      ? `- Change the slide text only; keep the narration as it is (see below).`
      : `- On-screen text: ${targetOf(opts) === "narration" ? "leave it as it is" : "reword it into slide text (see below)"}.`,
  ].join("\n");
  return [
    NARRATION_INSTRUCTIONS.trim(),
    "",
    `## My choices`,
    choices,
    "",
    (targetOf(opts) === "narration" ? SCREEN_LOCKED : SCREEN_ALLOWED).trim(),
    ...(targetOf(opts) === "screen" ? ["", SCREEN_ONLY.trim()] : []),
    "",
    `## The presentation: ${space.title}`,
    space.description ? space.description.trim() : "",
    "",
    `## Scenes (${scenes.length})`,
    "```json",
    JSON.stringify({ scenes: data }, null, 1),
    "```",
  ].join("\n");
}

export interface NarrationReport {
  scenes: number;
  beats: number;
  /** Reveal and answer cues the reply dropped, put back. */
  restored: number;
  /** On-screen elements reworded. */
  reworded: number;
  warnings: string[];
}

const ACTIONS: CueAction[] = ["reveal", "hide", "highlight", "focus", "answer"];
const str = (v: unknown) => (v == null ? "" : String(v).trim());

/**
 * Merge an AI reply into the presentation (mutates space.presentation). Scenes are matched by id and
 * their whole script is replaced; scenes not in the reply are untouched. Cues are checked against the
 * scene's elements and the map's concepts and sections; reveal and answer cues that the reply dropped
 * are restored on the beat with the same id (or the same position); a beat that keeps its id keeps its
 * pause unless the reply sets one. Throws if the reply has no usable scenes list.
 */
export function mergeNarration(space: KsSpace, replyText: string, opts: { screen?: boolean; target?: NarrationTarget } = {}): NarrationReport {
  const target = targetOf(opts);
  const p = space.presentation;
  if (!p) throw new Error("this map has no presentation");
  const raw = extractJson(replyText) as Record<string, unknown> | unknown[];
  const list = Array.isArray(raw) ? raw : (raw as Record<string, unknown>)?.scenes;
  if (!Array.isArray(list)) throw new Error('expected an object like { "scenes": [ { "id": …, "script": [ … ] } ] }');
  const report: NarrationReport = { scenes: 0, beats: 0, restored: 0, reworded: 0, warnings: [] };
  const mapIds = new Set([...space.items.map((i) => i.id), ...(space.groups ?? []).map((g) => g.id)]);
  for (const entry of list) {
    const x = (entry ?? {}) as Record<string, unknown>;
    const id = str(x.id);
    const scene = p.scenes.find((s) => s.id === id);
    if (!scene) {
      report.warnings.push(`No scene has the id "${id}"; it was skipped.`);
      continue;
    }
    const screen = Array.isArray(x.onScreen) ? (x.onScreen as unknown[]) : null;
    if (target === "screen" && Array.isArray(x.script)) {
      report.warnings.push(`Scene "${id}": the reply changed the narration, but only the slide text was to change; the narration was kept.`);
      delete x.script;
    }
    if (!Array.isArray(x.script) && !screen) {
      report.warnings.push(`Scene "${id}" has no script list; it was skipped.`);
      continue;
    }
    let changed = false;
    if (screen) {
      if (target === "narration") report.warnings.push(`Scene "${id}": the reply reworded on-screen text, which wasn't allowed; that part was skipped.`);
      else {
        const n = rewordScreen(space, scene, screen, report);
        if (n) changed = true;
      }
    }
    if (!Array.isArray(x.script)) {
      if (changed) {
        markEdited(scene);
        refreshCustomHash(space, scene);
        report.scenes++;
      }
      continue;
    }
    const elIds = new Set(scene.elements.map((e) => e.id));
    const old = scene.script;
    const beatIds = new Set<string>();
    const beats: KsBeat[] = [];
    (x.script as unknown[]).forEach((b, n) => {
      const bx = (b ?? {}) as Record<string, unknown>;
      const text = str(bx.text);
      if (!text) {
        report.warnings.push(`Scene "${id}": beat ${n + 1} has no text; it was skipped.`);
        return;
      }
      let bid = str(bx.id) || `b${n + 1}`;
      while (beatIds.has(bid)) bid += "-b";
      beatIds.add(bid);
      const words = text.split(/\s+/).length;
      const cues: KsCue[] = [];
      for (const c of Array.isArray(bx.cues) ? (bx.cues as unknown[]) : []) {
        const cx = (c ?? {}) as Record<string, unknown>;
        const act = str(cx.do) as CueAction;
        if (!ACTIONS.includes(act)) {
          report.warnings.push(`Scene "${id}", beat "${bid}": a cue "${str(cx.do)}" isn't a known action; it was skipped.`);
          continue;
        }
        const cue: KsCue = { do: act };
        if (act === "highlight" || act === "focus") {
          const targets = (Array.isArray(cx.targets) ? cx.targets : cx.target ? [cx.target] : []).map(str).filter((t) => mapIds.has(t));
          if (!targets.length) {
            report.warnings.push(`Scene "${id}", beat "${bid}": a ${act} cue named no concept or section on the map; it was skipped.`);
            continue;
          }
          cue.targets = targets;
        } else {
          const target = str(cx.target);
          if (!elIds.has(target)) {
            report.warnings.push(`Scene "${id}", beat "${bid}": a ${act} cue points to "${target}", which isn't on screen in this scene; it was skipped.`);
            continue;
          }
          cue.target = target;
        }
        if (cx.at === "end") cue.at = "end";
        else if (typeof cx.at === "number" && Number.isFinite(cx.at) && cx.at > 0) cue.at = Math.min(Math.floor(cx.at), Math.max(0, words - 1));
        cues.push(cue);
      }
      const prev = old.find((o) => o.id === bid);
      const pause = typeof bx.pause === "number" && bx.pause >= 0 ? Math.round(bx.pause) : prev?.pause;
      beats.push({ id: bid, text, ...(cues.length ? { cues } : {}), ...(pause ? { pause } : {}) });
    });
    if (!beats.length) {
      report.warnings.push(`Scene "${id}" had no usable beats; its script was left as it was.`);
      if (changed) {
        markEdited(scene);
        refreshCustomHash(space, scene);
        report.scenes++;
      }
      continue;
    }
    // Put back reveal and answer cues the reply dropped.
    old.forEach((ob, i) => {
      for (const c of ob.cues ?? []) {
        if ((c.do !== "reveal" && c.do !== "answer") || !c.target || !elIds.has(c.target)) continue;
        if (beats.some((b) => b.cues?.some((k) => k.do === c.do && k.target === c.target))) continue;
        const home = beats.find((b) => b.id === ob.id) ?? beats[Math.min(i, beats.length - 1)];
        (home.cues ??= []).push({ do: c.do, target: c.target });
        report.restored++;
        report.warnings.push(`Scene "${id}": the reply dropped the cue that ${c.do === "answer" ? "shows the answer" : `shows "${c.target}"`}; it was put back on beat "${home.id}".`);
      }
    });
    scene.script = beats;
    markEdited(scene);
    refreshCustomHash(space, scene);
    report.scenes++;
    report.beats += beats.length;
  }
  return report;
}

/** Apply reworded on-screen text to a scene's elements; returns how many changed. */
function rewordScreen(space: KsSpace, scene: KsScene, list: unknown[], report: NarrationReport): number {
  let n = 0;
  for (const e of list) {
    const ex = (e ?? {}) as Record<string, unknown>;
    const eid = str(ex.id);
    const el = scene.elements.find((x) => x.id === eid);
    if (!el) {
      report.warnings.push(`Scene "${scene.id}": no element "${eid}" is on screen; its new text was skipped.`);
      continue;
    }
    if (el.type === "map" || el.type === "challenge") {
      report.warnings.push(`Scene "${scene.id}": "${eid}" is ${el.type === "map" ? "the map" : "a question"}, which can't be reworded; skipped.`);
      continue;
    }
    let touched = false;
    if (typeof ex.text === "string") {
      const text = el.type === "list"
        ? ex.text.split("\n").map((l) => l.trim()).filter(Boolean).join("\n")
        : ex.text.replace(/\s+/g, " ").trim();
      if (!text) report.warnings.push(`Scene "${scene.id}": the new text for "${eid}" was empty; it was skipped.`);
      else if (text !== elementText(space, el)) {
        el.text = text;
        touched = true;
      }
    }
    if (typeof ex.label === "string" && el.type === "callout") {
      const label = ex.label.trim();
      if (label && label !== el.label) {
        el.label = label;
        touched = true;
      }
    }
    if (touched) {
      n++;
      report.reworded++;
    }
  }
  return n;
}
