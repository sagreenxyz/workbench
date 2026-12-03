/**
 * Presentations: scenes with a narration script and cues, built from a space's content and kept
 * in the same file (`space.presentation`). Format and rules: docs/presentation-plan.md.
 *
 * Scenes point to content (refs) instead of copying it. Each scene stores a fingerprint of what it
 * was built from, so changed content can be flagged; generation can run again without losing the
 * designer's structure. No browser APIs here.
 */
import { hash } from "./fingerprint";
import { isDigression, orderedGroups } from "./model";
import type {
  KsVoiceover,
  KsVoiceoverBeat,
  CueAction, ElementType, KsBeat, KsChallenge, KsCue, KsElement, KsItem, KsPresentation, KsScene,
  KsSceneSource, KsSpace, KsTransition, SceneKind, SceneLayout, TransitionType,
} from "./model";
import { speakable } from "./narration";

export const DEFAULT_WPM = 150;
export const DEFAULT_TRANSITION: KsTransition = { type: "fade", ms: 400 };
/** Thinking time after a challenge question, before the answer is shown. */
const QUESTION_PAUSE = 4000;

// ------------------------------------------------------------ notes parts and refs

export interface NotesPart {
  kind: "text" | "bullet";
  text: string;
}

/** A concept's notes split as Present renders them: each paragraph and each bullet is one part. */
export function notesParts(notes: string): NotesPart[] {
  const parts: NotesPart[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) parts.push({ kind: "text", text: para.join(" ") });
    para = [];
  };
  for (const raw of notes.split("\n")) {
    const line = raw.trim();
    const bullet = /^[-*•]\s+(.*)$/.exec(line);
    if (bullet) {
      flush();
      parts.push({ kind: "bullet", text: bullet[1] });
    } else if (!line) flush();
    else para.push(line);
  }
  flush();
  return parts;
}

const findChallenge = (space: KsSpace, key: string): { item: KsItem; challenge: KsChallenge } | undefined => {
  const [itemId, chId] = key.split("/");
  const item = space.items.find((i) => i.id === itemId);
  const challenge = item?.challenges?.find((c) => c.id === chId);
  return item && challenge ? { item, challenge } : undefined;
};

/**
 * The text a ref points to, or undefined if it no longer exists.
 * Forms: space.title | space.description | space.rationale | item:<id>.label | item:<id>.notes |
 * item:<id>.notes#<n> | item:<id>.placement | group:<id>.label | group:<id>.rationale |
 * group:<id>.placement | challenge:<item>/<challenge> (its prompt).
 */
export function resolveRef(space: KsSpace, ref: string): string | undefined {
  const sp = /^space\.(title|description|rationale)$/.exec(ref);
  if (sp) return (space[sp[1] as "title" | "description" | "rationale"] ?? "") as string;
  const it = /^item:(.+?)\.(label|notes|placement)(?:#(\d+))?$/.exec(ref);
  if (it) {
    const item = space.items.find((i) => i.id === it[1]);
    if (!item) return undefined;
    if (it[2] === "notes" && it[3]) return notesParts(item.notes)[Number(it[3]) - 1]?.text;
    return (item[it[2] as "label" | "notes" | "placement"] ?? "") as string;
  }
  const gr = /^group:(.+?)\.(label|rationale|placement)$/.exec(ref);
  if (gr) {
    const g = space.groups?.find((x) => x.id === gr[1]);
    return g ? ((g[gr[2] as "label" | "rationale" | "placement"] ?? "") as string) : undefined;
  }
  const ch = /^challenge:(.+)$/.exec(ref);
  if (ch) return findChallenge(space, ch[1])?.challenge.prompt;
  return undefined;
}

/** What an element shows: its own text if it has one, otherwise its ref's current text. */
export function elementText(space: KsSpace, el: KsElement): string {
  return el.text ?? (el.ref ? resolveRef(space, el.ref) ?? "" : "");
}

// ------------------------------------------------------------ the plan (what a draft contains)

interface PlanEntry {
  key: string;
  kind: SceneKind;
  source: KsSceneSource;
  /** Section number (section openers), or whether the sequence returns to it. */
  number?: number;
  revisit?: boolean;
  /** Review scenes: the challenges they introduce. */
  challenges?: string[];
}

/** The scenes a draft is made of, in order. Mirrors Present's slides, digressions and challenges included. */
function buildPlan(space: KsSpace): PlanEntry[] {
  const byId = new Map(space.items.map((i) => [i.id, i]));
  const groupIds = new Set((space.groups ?? []).map((g) => g.id));
  const sectionNo = new Map(orderedGroups(space).map((g, i) => [g.id, i + 1]));
  const visits = new Map<string, number>();
  const placement = space.challengePlacement ?? "concept";
  const out: PlanEntry[] = [{ key: "title", kind: "title", source: {} }, { key: "overview", kind: "overview", source: {} }];
  let pending: string[] = [];
  let reviews = 0;
  const flush = (gid: string | undefined | null) => {
    if (!pending.length) return;
    const key = gid === null ? "review:end" : `review:${gid ?? "other"}:${++reviews}`;
    out.push({ key, kind: "review", source: gid ? { group: gid } : {}, challenges: pending });
    for (const c of pending) out.push({ key: `challenge:${c}`, kind: "challenge", source: { items: [c.split("/")[0]], challenge: c } });
    pending = [];
  };
  let last: string | undefined;
  for (const id of space.sequence) {
    const it = byId.get(id);
    if (!it) continue;
    const g = it.group && groupIds.has(it.group) ? it.group : undefined;
    if (g !== last && placement === "section") flush(last);
    if (g && g !== last) {
      const n = (visits.get(g) ?? 0) + 1;
      visits.set(g, n);
      out.push({ key: `section:${g}:${n}`, kind: "section", source: { group: g }, number: sectionNo.get(g), revisit: n > 1 });
    }
    last = g;
    out.push({ key: `concept:${id}`, kind: "concept", source: { items: [id] } });
    for (const c of it.challenges ?? []) {
      const ck = `${id}/${c.id}`;
      if (placement === "concept") out.push({ key: `challenge:${ck}`, kind: "challenge", source: { items: [id], challenge: ck } });
      else pending.push(ck);
    }
  }
  flush(placement === "section" ? last : null);
  out.push({ key: "summary", kind: "summary", source: {} });
  return out;
}

// ------------------------------------------------------------ building one scene

interface Built {
  elements: KsElement[];
  script: KsBeat[];
}

const sentence = (s: string) => {
  const t = s.trim();
  return !t ? "" : /[.!?:;]$/.test(t) ? t : `${t}.`;
};
const say = (s: string) => speakable(s);
const listJoin = (xs: string[]) => (xs.length < 3 ? xs.join(" and ") : `${xs.slice(0, -1).join(", ")}, and ${xs[xs.length - 1]}`);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const LETTERS = "ABCDEFGHIJ";

function buildConcept(space: KsSpace, source: KsSceneSource): Built {
  const elements: KsElement[] = [];
  const script: KsBeat[] = [];
  const ids = source.items ?? [];
  const only = source.parts ? new Set(source.parts) : null;
  ids.forEach((id, n) => {
    const item = space.items.find((i) => i.id === id);
    if (!item) return;
    const all = notesParts(item.notes);
    // The concept's name is spoken with its first point; a scene continuing a split concept doesn't repeat it.
    const withHead = !only || all.length === 0 || only.has(`${id}#1`);
    if (n === 0) elements.push({ id: "h", type: "heading", ref: `item:${id}.label` });
    else if (withHead) elements.push({ id: `${id}-h`, type: "heading", ref: `item:${id}.label` });
    if (withHead) {
      const head: KsBeat = { id: `${id}-h`, text: sentence(item.label), cues: [{ do: "highlight", targets: [id] }] };
      if (isDigression(item)) head.text = `An optional side note: ${head.text}`;
      script.push(head);
    }
    let first = !withHead;
    all.forEach((part, i) => {
      const k = i + 1;
      if (only && !only.has(`${id}#${k}`)) return;
      const eid = `${id}-n${k}`;
      const bullet = part.kind === "bullet";
      elements.push({ id: eid, type: part.kind, ref: `item:${id}.notes#${k}`, ...(bullet ? { hidden: true } : {}) });
      const cues: KsCue[] = [];
      if (first) cues.push({ do: "highlight", targets: [id] });
      if (bullet) cues.push({ do: "reveal", target: eid });
      first = false;
      script.push({ id: eid, text: say(part.text), ...(cues.length ? { cues } : {}) });
    });
  });
  elements.push({ id: "map", type: "map", focus: [...ids] });
  return { elements, script };
}

function buildChallenge(space: KsSpace, source: KsSceneSource): Built {
  const found = source.challenge ? findChallenge(space, source.challenge) : undefined;
  if (!found) return { elements: [], script: [] };
  const { item, challenge: c } = found;
  const elements: KsElement[] = [
    { id: "h", type: "heading", text: "Check your understanding" },
    { id: "ch", type: "challenge", ref: `challenge:${source.challenge}` },
    { id: "map", type: "map", focus: [item.id] },
  ];
  const opts = c.options ?? [];
  const q = [c.scenario ? say(c.scenario) : "", say(c.prompt)];
  if (c.type === "sata") q.push("Select all that apply.");
  if (opts.length) q.push(opts.map((o, i) => `${LETTERS[i] ?? i + 1}: ${sentence(say(o.text))}`).join(" "));
  const script: KsBeat[] = [{ id: "q", text: q.filter(Boolean).join(" "), pause: QUESTION_PAUSE }];
  let answer = "";
  if (c.type === "mcq" || c.type === "sata") {
    const right = opts.map((o, i) => (o.correct ? i : -1)).filter((i) => i >= 0);
    const named = right.map((i) => `${LETTERS[i] ?? i + 1}, ${say(opts[i].text).replace(/[.!?]$/, "")}`);
    answer = right.length === 1 ? `The answer is ${named[0]}.` : `The correct answers are ${listJoin(named)}.`;
  } else if (c.answer) answer = c.type === "case" ? `A model answer: ${say(c.answer)}` : say(c.answer);
  if (answer) script.push({ id: "a", text: answer, cues: [{ do: "answer", target: "ch" }] });
  if (c.explanation?.trim()) script.push({ id: "x", text: say(c.explanation) });
  return { elements, script };
}

function buildScene(space: KsSpace, kind: SceneKind, source: KsSceneSource, entry?: PlanEntry): Built {
  const groups = orderedGroups(space);
  const groupLabel = (id?: string) => space.groups?.find((g) => g.id === id)?.label ?? "Other concepts";
  switch (kind) {
    case "title": {
      const script: KsBeat[] = [{ id: "t", text: sentence(space.title) }];
      if (space.description.trim()) script.push({ id: "d", text: say(space.description) });
      return {
        elements: [
          { id: "h", type: "heading", ref: "space.title" },
          ...(space.description.trim() ? [{ id: "d", type: "text" as const, ref: "space.description" }] : []),
          { id: "map", type: "map", focus: [] },
        ],
        script,
      };
    }
    case "overview": {
      const core = space.items.filter((i) => !isDigression(i)).length;
      const lead = groups.length
        ? `This topic has ${plural(core, "concept")} in ${plural(groups.length, "section")}: ${listJoin(groups.map((g) => g.label))}.`
        : `This topic has ${plural(core, "concept")}.`;
      const elements: KsElement[] = [{ id: "h", type: "heading", text: "The big picture" }];
      if (groups.length) elements.push({ id: "sections", type: "list", text: groups.map((g) => g.label).join("\n") });
      const script: KsBeat[] = [{ id: "o", text: lead }];
      if (space.rationale?.trim()) {
        elements.push({ id: "why", type: "callout", label: "How it's organized", ref: "space.rationale" });
        script.push({ id: "why", text: say(space.rationale) });
      }
      elements.push({ id: "map", type: "map", focus: [] });
      return { elements, script };
    }
    case "section": {
      const g = space.groups?.find((x) => x.id === source.group);
      if (!g) return { elements: [], script: [] };
      const members = space.sequence.filter((id) => space.items.find((i) => i.id === id)?.group === g.id);
      const labels = members.map((id) => space.items.find((i) => i.id === id)!.label);
      const elements: KsElement[] = [
        { id: "h", type: "heading", ref: `group:${g.id}.label` },
        { id: "concepts", type: "list", text: labels.join("\n") },
      ];
      const script: KsBeat[] = [{
        id: "h",
        text: entry?.revisit ? `Back to ${sentence(g.label)}` : `${entry?.number ? `Section ${entry.number}: ` : ""}${sentence(g.label)}`,
        cues: [{ do: "focus", targets: [g.id] }],
      }];
      if (g.rationale?.trim()) {
        elements.splice(1, 0, { id: "why", type: "callout", label: "Why these belong together", ref: `group:${g.id}.rationale` });
        script.push({ id: "why", text: say(g.rationale) });
      }
      elements.push({ id: "map", type: "map", focus: [g.id] });
      return { elements, script };
    }
    case "concept":
      return buildConcept(space, source);
    case "challenge":
      return buildChallenge(space, source);
    case "review": {
      const chs = entry?.challenges ?? [];
      const concepts = new Set(chs.map((c) => c.split("/")[0])).size;
      const title = source.group ? `Review: ${groupLabel(source.group)}` : "Final review";
      return {
        elements: [
          { id: "h", type: "heading", text: title },
          { id: "n", type: "text", text: `${plural(chs.length, "question")} on ${plural(concepts, "concept")}` },
          { id: "map", type: "map", focus: source.group ? [source.group] : [] },
        ],
        script: [{ id: "r", text: `Time to review: ${plural(chs.length, "question")} on ${plural(concepts, "concept")}${source.group ? ` from ${groupLabel(source.group)}` : ""}.` }],
      };
    }
    case "summary": {
      const core = space.items.filter((i) => !isDigression(i)).length;
      const elements: KsElement[] = [{ id: "h", type: "heading", text: "Summary" }];
      if (groups.length) elements.push({ id: "sections", type: "list", text: groups.map((g) => g.label).join("\n") });
      elements.push({ id: "map", type: "map", focus: [] });
      return {
        elements,
        script: [{ id: "s", text: groups.length ? `That covers ${plural(core, "concept")} in ${plural(groups.length, "section")}.` : `That covers ${plural(core, "concept")}.` }],
      };
    }
    default:
      return { elements: [], script: [] };
  }
}

const builtHash = (b: Built) => hash(JSON.stringify(b));

/**
 * Fingerprint of a custom (hand-made or mixed-merge) scene's content: what its refs and source point to.
 * Generated kinds use the builder's output instead (builtHash), which also catches changes that refs miss
 * (a section's member list, the overview's counts).
 */
function refsHash(space: KsSpace, s: KsScene): string {
  return hash(JSON.stringify([
    s.elements.map((e) => (e.ref ? [e.ref, resolveRef(space, e.ref) ?? null] : null)),
    (s.source.items ?? []).map((id) => {
      const it = space.items.find((i) => i.id === id);
      return it ? [it.label, it.notes, it.kind ?? ""] : null;
    }),
    s.source.challenge ? findChallenge(space, s.source.challenge)?.challenge ?? null : null,
    s.source.group ? space.groups?.find((g) => g.id === s.source.group) ?? null : null,
  ]));
}

/** The fingerprint a scene would have if built now from its source. */
function currentHash(space: KsSpace, s: KsScene, plan: Map<string, PlanEntry>): string {
  return s.kind === "custom" ? refsHash(space, s) : builtHash(buildScene(space, s.kind, s.source, s.source.key ? plan.get(s.source.key) : undefined));
}

// ------------------------------------------------------------ status

export type SceneStatus = "ok" | "changed" | "orphaned";

/**
 * Orphaned: the scene points to a concept, section or challenge that no longer exists, or it's a
 * generated section opener or review whose place in the plan has gone (e.g. challenge placement changed).
 */
function isOrphaned(space: KsSpace, s: KsScene, planKeys: Set<string>): boolean {
  if (s.source.key && (s.kind === "section" || s.kind === "review") && !planKeys.has(s.source.key)) return true;
  const ids = new Set(space.items.map((i) => i.id));
  if ((s.source.items ?? []).some((id) => !ids.has(id))) return true;
  if (s.source.group && !space.groups?.some((g) => g.id === s.source.group)) return true;
  if (s.source.challenge && !findChallenge(space, s.source.challenge)) return true;
  return false;
}

/** Status of every scene, computed together so the plan is built once. */
export function sceneStatuses(space: KsSpace): Map<string, SceneStatus> {
  const out = new Map<string, SceneStatus>();
  const p = space.presentation;
  if (!p) return out;
  const plan = new Map(buildPlan(space).map((e) => [e.key, e]));
  const keys = new Set(plan.keys());
  for (const s of p.scenes) {
    if (isOrphaned(space, s, keys)) out.set(s.id, "orphaned");
    else if (!s.hash) out.set(s.id, "ok");
    else out.set(s.id, currentHash(space, s, plan) === s.hash ? "ok" : "changed");
  }
  return out;
}

// ------------------------------------------------------------ timing

/** Estimated speaking time of a beat plus its pause, in ms. */
export function beatMs(beat: KsBeat, wpm = DEFAULT_WPM): number {
  const words = beat.text.trim() ? beat.text.trim().split(/\s+/).length : 0;
  return Math.round((words / wpm) * 60000) + (beat.pause ?? 0);
}

export interface PresentationStats {
  scenes: number;
  beats: number;
  ms: number;
  changed: number;
  orphaned: number;
  edited: number;
}

export function presentationStats(space: KsSpace): PresentationStats | null {
  const p = space.presentation;
  if (!p) return null;
  const wpm = p.settings?.wpm ?? DEFAULT_WPM;
  const statuses = [...sceneStatuses(space).values()];
  let ms = 0, beats = 0;
  for (const s of p.scenes) {
    beats += s.script.length;
    ms += s.script.reduce((t, b) => t + beatMs(b, wpm), 0) + ((s.transition ?? p.settings?.transition ?? DEFAULT_TRANSITION).ms ?? 0);
  }
  return {
    scenes: p.scenes.length,
    beats,
    ms,
    changed: statuses.filter((x) => x === "changed").length,
    orphaned: statuses.filter((x) => x === "orphaned").length,
    edited: p.scenes.filter((s) => s.edited).length,
  };
}

// ------------------------------------------------------------ generating and regenerating

export interface GenerateReport {
  added: number;
  rebuilt: number;
  unchanged: number;
  /** Edited by hand and their content changed: left alone, flagged. */
  keptEdited: number;
  orphaned: number;
}

/** Plan keys a scene covers, so regeneration doesn't add them again (splits and merges included). */
function coveredKeys(s: KsScene): string[] {
  const keys = s.source.key ? [s.source.key] : [];
  if (s.kind === "concept") for (const id of s.source.items ?? []) keys.push(`concept:${id}`);
  if (s.source.challenge) keys.push(`challenge:${s.source.challenge}`);
  keys.push(...(s.source.covers ?? []));
  return keys;
}

const sceneIdFor = (key: string, taken: Set<string>) => {
  const base = "sc-" + key.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase();
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  taken.add(id);
  return id;
};

/**
 * Build the presentation draft, or bring an existing one up to date. Keeps the designer's
 * structure (order, splits, merges, custom scenes) and settings; rebuilds generated scenes whose
 * content changed unless they were edited by hand; adds scenes for new content; keeps orphaned
 * scenes for the designer to delete. Returns a new presentation; `space` is not modified.
 */
export function generatePresentation(space: KsSpace): { presentation: KsPresentation; report: GenerateReport } {
  const plan = buildPlan(space);
  const planIdx = new Map(plan.map((e, i) => [e.key, i]));
  const planKeys = new Set(planIdx.keys());
  const old = space.presentation;
  const report: GenerateReport = { added: 0, rebuilt: 0, unchanged: 0, keptEdited: 0, orphaned: 0 };
  const placed: { scene: KsScene; pos: number; order: number }[] = [];
  const covered = new Set<string>();
  const taken = new Set((old?.scenes ?? []).map((s) => s.id));
  let pos = -1;
  (old?.scenes ?? []).forEach((s, order) => {
    const keys = coveredKeys(s);
    keys.forEach((k) => covered.add(k));
    const at = keys.map((k) => planIdx.get(k)).find((i) => i !== undefined);
    if (at !== undefined) pos = at;
    const scene: KsScene = structuredClone(s);
    if (isOrphaned(space, s, planKeys)) report.orphaned++;
    else if (s.kind !== "custom") {
      const built = buildScene(space, s.kind, s.source, s.source.key ? plan[planIdx.get(s.source.key) ?? -1] : undefined);
      const h = builtHash(built);
      if (h === s.hash) report.unchanged++;
      else if (s.edited) report.keptEdited++;
      else {
        scene.elements = built.elements;
        scene.script = built.script;
        scene.hash = h;
        report.rebuilt++;
      }
    }
    placed.push({ scene, pos, order });
  });
  plan.forEach((e, i) => {
    if (covered.has(e.key)) return;
    const built = buildScene(space, e.kind, e.source, e);
    if (e.kind === "section" || e.kind === "challenge") {
      if (!built.script.length) return;
    }
    placed.push({
      scene: { id: sceneIdFor(e.key, taken), kind: e.kind, source: { ...e.source, key: e.key }, hash: builtHash(built), ...built },
      pos: i,
      order: Infinity,
    });
    report.added++;
  });
  placed.sort((a, b) => a.pos - b.pos || a.order - b.order);
  return {
    presentation: {
      version: 1,
      ...(old?.settings ? { settings: structuredClone(old.settings) } : {}),
      ...(old?.voiceover ? { voiceover: structuredClone(old.voiceover) } : {}),
      scenes: placed.map((p) => p.scene),
    },
    report,
  };
}

// ------------------------------------------------------------ reading from a file

const SCENE_KINDS: SceneKind[] = ["title", "overview", "section", "concept", "challenge", "review", "summary", "custom"];
const LAYOUTS: SceneLayout[] = ["map-right", "map-full", "text"];
const ELEMENT_TYPES: ElementType[] = ["heading", "text", "bullet", "list", "callout", "challenge", "map"];
const CUE_ACTIONS: CueAction[] = ["reveal", "hide", "highlight", "focus", "answer"];
const TRANSITIONS: TransitionType[] = ["cut", "fade", "slide"];

const str = (v: unknown) => (v == null ? "" : String(v).trim());
const strList = (v: unknown) => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);

function parseTransition(v: unknown): KsTransition | undefined {
  const x = (v ?? null) as Record<string, unknown> | null;
  if (!x || typeof x !== "object") return undefined;
  const type = str(x.type) as TransitionType;
  if (!TRANSITIONS.includes(type)) return undefined;
  const ms = num(x.ms);
  return { type, ...(ms !== undefined ? { ms } : {}) };
}

/**
 * Validate a presentation from a file or an AI reply. Unknown kinds, types and actions are dropped
 * with a warning; refs to missing content are kept (the scene shows as orphaned).
 */
export function parsePresentation(raw: unknown, warnings: string[]): KsPresentation | undefined {
  if (raw == null) return undefined;
  const data = raw as Record<string, unknown>;
  if (typeof data !== "object" || !Array.isArray(data.scenes)) {
    warnings.push('The "presentation" section has no "scenes" list and was skipped.');
    return undefined;
  }
  const sceneIds = new Set<string>();
  const scenes: KsScene[] = [];
  (data.scenes as unknown[]).forEach((sc, n) => {
    const x = (sc ?? {}) as Record<string, unknown>;
    let id = str(x.id) || `sc-${n + 1}`;
    if (sceneIds.has(id)) {
      warnings.push(`Scene id "${id}" appears more than once; the repeat was renamed.`);
      let k = 2;
      while (sceneIds.has(`${id}-${k}`)) k++;
      id = `${id}-${k}`;
    }
    sceneIds.add(id);
    const kind = SCENE_KINDS.includes(str(x.kind) as SceneKind) ? (str(x.kind) as SceneKind) : "custom";
    if (str(x.kind) && kind === "custom" && str(x.kind) !== "custom") warnings.push(`Scene "${id}": unknown kind "${str(x.kind)}", treated as custom.`);
    const s = (x.source ?? {}) as Record<string, unknown>;
    const source: KsSceneSource = {
      ...(strList(s.items).length ? { items: strList(s.items) } : {}),
      ...(strList(s.parts).length ? { parts: strList(s.parts) } : {}),
      ...(str(s.group) ? { group: str(s.group) } : {}),
      ...(str(s.challenge) ? { challenge: str(s.challenge) } : {}),
      ...(str(s.key) ? { key: str(s.key) } : {}),
      ...(strList(s.covers).length ? { covers: strList(s.covers) } : {}),
    };
    const elIds = new Set<string>();
    const elements: KsElement[] = [];
    for (const e of Array.isArray(x.elements) ? (x.elements as unknown[]) : []) {
      const el = (e ?? {}) as Record<string, unknown>;
      const eid = str(el.id), type = str(el.type) as ElementType;
      if (!eid || elIds.has(eid) || !ELEMENT_TYPES.includes(type)) {
        warnings.push(`Scene "${id}": an element ${eid ? `"${eid}" ` : ""}was skipped (${!eid ? "no id" : elIds.has(eid) ? "duplicate id" : `unknown type "${type}"`}).`);
        continue;
      }
      elIds.add(eid);
      elements.push({
        id: eid,
        type,
        ...(str(el.ref) ? { ref: str(el.ref) } : {}),
        ...(typeof el.text === "string" ? { text: el.text } : {}),
        ...(str(el.label) ? { label: str(el.label) } : {}),
        ...(el.hidden === true ? { hidden: true } : {}),
        ...(Array.isArray(el.focus) ? { focus: strList(el.focus) } : {}),
      });
    }
    const beatIds = new Set<string>();
    const script: KsBeat[] = [];
    for (const b of Array.isArray(x.script) ? (x.script as unknown[]) : []) {
      const bt = (b ?? {}) as Record<string, unknown>;
      let bid = str(bt.id) || `b${script.length + 1}`;
      while (beatIds.has(bid)) bid += "'";
      beatIds.add(bid);
      const cues: KsCue[] = [];
      for (const c of Array.isArray(bt.cues) ? (bt.cues as unknown[]) : []) {
        const cu = (c ?? {}) as Record<string, unknown>;
        const act = str(cu.do) as CueAction;
        if (!CUE_ACTIONS.includes(act)) {
          warnings.push(`Scene "${id}", beat "${bid}": a cue with unknown action "${str(cu.do)}" was skipped.`);
          continue;
        }
        const at = cu.at === "end" || cu.at === "start" ? cu.at : num(cu.at) !== undefined ? Math.floor(num(cu.at)!) : undefined;
        if (str(cu.target) && !elIds.has(str(cu.target))) warnings.push(`Scene "${id}", beat "${bid}": cue target "${str(cu.target)}" isn't an element of the scene.`);
        cues.push({
          do: act,
          ...(str(cu.target) ? { target: str(cu.target) } : {}),
          ...(strList(cu.targets).length ? { targets: strList(cu.targets) } : {}),
          ...(at !== undefined && at !== "start" ? { at } : {}),
        });
      }
      const pause = num(bt.pause);
      script.push({ id: bid, text: String(bt.text ?? ""), ...(cues.length ? { cues } : {}), ...(pause ? { pause } : {}) });
    }
    const transition = parseTransition(x.transition);
    scenes.push({
      id,
      kind,
      source,
      ...(str(x.hash) ? { hash: str(x.hash) } : {}),
      ...(x.edited === true ? { edited: true } : {}),
      ...(LAYOUTS.includes(str(x.layout) as SceneLayout) ? { layout: str(x.layout) as SceneLayout } : {}),
      elements,
      script,
      ...(transition ? { transition } : {}),
    });
  });
  const st = (data.settings ?? {}) as Record<string, unknown>;
  const aspect = ["16:9", "4:3", "1:1"].includes(str(st.aspect)) ? (str(st.aspect) as "16:9" | "4:3" | "1:1") : undefined;
  const wpm = num(st.wpm);
  const transition = parseTransition(st.transition);
  const settings = {
    ...(aspect ? { aspect } : {}),
    ...(wpm && wpm >= 60 && wpm <= 400 ? { wpm } : {}),
    ...(transition ? { transition } : {}),
  };
  const voiceover = parseVoiceover(data.voiceover, warnings);
  return { version: 1, ...(Object.keys(settings).length ? { settings } : {}), scenes, ...(voiceover ? { voiceover } : {}) };
}

function parseVoiceover(raw: unknown, warnings: string[]): KsVoiceover | undefined {
  if (raw == null) return undefined;
  const x = raw as Record<string, unknown>;
  if (typeof x !== "object" || typeof x.beats !== "object" || !x.beats) {
    warnings.push('The presentation\'s "voiceover" section has no beats and was skipped.');
    return undefined;
  }
  const beats: Record<string, KsVoiceoverBeat> = {};
  for (const [k, v] of Object.entries(x.beats as Record<string, unknown>)) {
    const b = (v ?? {}) as Record<string, unknown>;
    const ms = num(b.ms);
    if (!ms || ms <= 0 || !str(b.hash)) continue;
    const words = Array.isArray(b.words) && b.words.every((w) => typeof w === "number" && Number.isFinite(w)) ? (b.words as number[]).map((w) => Math.max(0, Math.round(w))) : undefined;
    beats[k] = { ms: Math.round(ms), hash: str(b.hash), ...(words?.length ? { words } : {}) };
  }
  if (!Object.keys(beats).length) return undefined;
  return {
    version: 1,
    ...(str(x.engine) ? { engine: str(x.engine) } : {}),
    ...(str(x.voice) ? { voice: str(x.voice) } : {}),
    ...(str(x.imported) ? { imported: str(x.imported) } : {}),
    beats,
  };
}

/** A scene's name for lists: its first heading's text, or its kind. */
export function sceneTitle(space: KsSpace, s: KsScene): string {
  if (s.kind === "challenge" && s.source.challenge) {
    const found = findChallenge(space, s.source.challenge);
    if (found) return `Question: ${found.item.label}`;
  }
  const h = s.elements.find((e) => e.type === "heading");
  const t = h ? elementText(space, h).trim() : "";
  return t || s.kind[0].toUpperCase() + s.kind.slice(1);
}

/** "12 min", "45 s". */
export function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

// ------------------------------------------------------------ scene state at a point in the script

export interface SceneState {
  /** Elements currently visible. */
  visible: Set<string>;
  /** Concepts or sections highlighted on the map (the latest highlight cue). */
  highlight: string[];
  /** What the map frames (the latest focus cue, else the map element's focus). */
  focus: string[];
  /** Challenge elements whose answer is showing. */
  answered: Set<string>;
}

/**
 * The scene as it looks during beat `beat` (cues at the beat's start applied) or, with `atEnd`,
 * after it (all its cues applied). beat = -1 is the scene before anything is spoken.
 */
export function sceneStateAt(scene: KsScene, beat: number, atEnd = false): SceneState {
  const st: SceneState = {
    visible: new Set(scene.elements.filter((e) => !e.hidden).map((e) => e.id)),
    highlight: [],
    focus: [...(scene.elements.find((e) => e.type === "map")?.focus ?? [])],
    answered: new Set(),
  };
  for (let i = 0; i <= beat && i < scene.script.length; i++) {
    for (const c of scene.script[i].cues ?? []) {
      const fires = i < beat || atEnd || c.at === undefined || c.at === "start" || c.at === 0;
      if (!fires) continue;
      if (c.do === "reveal" && c.target) st.visible.add(c.target);
      else if (c.do === "hide" && c.target) st.visible.delete(c.target);
      else if (c.do === "answer" && c.target) st.answered.add(c.target);
      else if (c.do === "highlight") st.highlight = [...(c.targets ?? [])];
      else if (c.do === "focus") st.focus = [...(c.targets ?? [])];
    }
  }
  return st;
}

// ------------------------------------------------------------ editing operations (mutate space.presentation)

export interface OpResult {
  ok: boolean;
  message?: string;
}

const planMap = (space: KsSpace) => new Map(buildPlan(space).map((e) => [e.key, e]));
const freshId = (p: KsPresentation, base: string) => {
  const taken = new Set(p.scenes.map((s) => s.id));
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
};

/** Rebuild one scene from its source (discarding hand edits); custom scenes can't be rebuilt. */
export function rebuildScene(space: KsSpace, sceneId: string): OpResult {
  const p = space.presentation;
  const s = p?.scenes.find((x) => x.id === sceneId);
  if (!p || !s) return { ok: false, message: "Scene not found." };
  if (s.kind === "custom") return { ok: false, message: "This scene was made or combined by hand, so there's nothing to rebuild it from." };
  if (isOrphaned(space, s, new Set(planMap(space).keys()))) return { ok: false, message: "This scene's content is gone, so it can't be rebuilt." };
  const plan = planMap(space);
  const built = buildScene(space, s.kind, s.source, s.source.key ? plan.get(s.source.key) : undefined);
  s.elements = built.elements;
  s.script = built.script;
  s.hash = builtHash(built);
  delete s.edited;
  return { ok: true };
}

/** Call after any hand edit to a scene's elements or script. */
export function markEdited(s: KsScene): void {
  s.edited = true;
}

/** A beat's notes part, for unedited concept scenes: "<item>#<n>", or "<item>#0" for a concept without notes. */
function beatPart(space: KsSpace, b: KsBeat): string | null {
  const m = /^(.+)-n(\d+)$/.exec(b.id);
  if (m) return `${m[1]}#${m[2]}`;
  const h = /^(.+)-h$/.exec(b.id);
  if (h) {
    const item = space.items.find((i) => i.id === h[1]);
    return item ? (notesParts(item.notes).length ? `${h[1]}#1` : `${h[1]}#0`) : null;
  }
  return null;
}

/** Source for a set of notes parts: items in order, parts only when not all of them are included. */
function sourceForParts(space: KsSpace, parts: string[]): KsSceneSource {
  const items: string[] = [];
  for (const k of parts) {
    const id = k.slice(0, k.lastIndexOf("#"));
    if (!items.includes(id)) items.push(id);
  }
  const complete = items.every((id) => {
    const n = notesParts(space.items.find((i) => i.id === id)?.notes ?? "").length;
    return n === 0 || Array.from({ length: n }, (_, i) => `${id}#${i + 1}`).every((k) => parts.includes(k));
  });
  const real = parts.filter((k) => !k.endsWith("#0"));
  return { items, ...(complete ? {} : { parts: real }) };
}

/**
 * Split a scene so that beats from `at` on move to a new scene right after it.
 * An unedited concept scene is split between notes parts and both halves are rebuilt from content
 * (they stay in step with the notes). Other scenes are split as they are, and both halves count as edited.
 */
export function splitScene(space: KsSpace, sceneId: string, at: number): OpResult {
  const p = space.presentation;
  const idx = p?.scenes.findIndex((x) => x.id === sceneId) ?? -1;
  if (!p || idx < 0) return { ok: false, message: "Scene not found." };
  const s = p.scenes[idx];
  if (at <= 0 || at >= s.script.length) return { ok: false, message: "Choose a beat after the first one: the split goes before it." };
  const plan = planMap(space);
  const statuses = sceneStatuses(space);
  if (s.kind === "concept" && !s.edited && statuses.get(s.id) === "ok") {
    const partsA = s.script.slice(0, at).map((b) => beatPart(space, b));
    const partsB = s.script.slice(at).map((b) => beatPart(space, b));
    if ([...partsA, ...partsB].some((k) => k === null)) return splitLiteral(space, idx, at);
    if (/-h$/.test(s.script[at - 1].id) && partsA.at(-1) === partsB[0]) {
      return { ok: false, message: "A concept's name stays with its first point. Split after that point instead." };
    }
    const second: KsScene = { id: freshId(p, s.id), kind: "concept", source: sourceForParts(space, [...new Set(partsB as string[])]), elements: [], script: [] };
    const covers = s.source.covers;
    s.source = { ...sourceForParts(space, [...new Set(partsA as string[])]), ...(s.source.key ? { key: s.source.key } : {}), ...(covers ? { covers } : {}) };
    for (const sc of [s, second]) {
      const built = buildScene(space, "concept", sc.source);
      sc.elements = built.elements;
      sc.script = built.script;
      sc.hash = builtHash(built);
    }
    if (s.transition) second.transition = { ...s.transition };
    p.scenes.splice(idx + 1, 0, second);
    void plan;
    return { ok: true };
  }
  return splitLiteral(space, idx, at);
}

function splitLiteral(space: KsSpace, idx: number, at: number): OpResult {
  const p = space.presentation!;
  const s = p.scenes[idx];
  const beatsA = s.script.slice(0, at), beatsB = s.script.slice(at);
  const idsA = new Set(beatsA.map((b) => b.id));
  const shownByA = new Set(beatsA.flatMap((b) => (b.cues ?? []).filter((c) => c.do === "reveal" && c.target).map((c) => c.target!)));
  const shownByB = new Set(beatsB.flatMap((b) => (b.cues ?? []).filter((c) => c.do === "reveal" && c.target).map((c) => c.target!)));
  // First half: drop elements that only appear later. Second half: what was shown already stays shown;
  // paragraphs spoken in the first half aren't repeated.
  const elsA = s.elements.filter((e) => !(e.hidden && !shownByA.has(e.id) && shownByB.has(e.id)));
  const elsB = s.elements
    .filter((e) => !(idsA.has(e.id) && !e.hidden && e.type !== "heading" && e.type !== "map"))
    .map((e) => (e.hidden && shownByA.has(e.id) ? (({ hidden, ...rest }) => (void hidden, rest))(e) : { ...e }));
  const { key, ...restSource } = s.source;
  const second: KsScene = {
    id: freshId(p, s.id),
    kind: s.kind,
    source: structuredClone(restSource),
    ...(s.hash ? { hash: s.hash } : {}),
    edited: true,
    ...(s.layout ? { layout: s.layout } : {}),
    elements: structuredClone(elsB),
    script: structuredClone(beatsB),
    ...(s.transition ? { transition: { ...s.transition } } : {}),
  };
  void key;
  s.elements = elsA;
  s.script = beatsA;
  s.edited = true;
  p.scenes.splice(idx + 1, 0, second);
  return { ok: true };
}

/**
 * Merge a scene with the one after it. Two unedited concept scenes become one concept scene rebuilt
 * from both concepts. Anything else is combined as it is (ids kept unique) and counts as edited;
 * scenes of different kinds become a custom scene.
 */
export function mergeWithNext(space: KsSpace, sceneId: string): OpResult {
  const p = space.presentation;
  const idx = p?.scenes.findIndex((x) => x.id === sceneId) ?? -1;
  if (!p || idx < 0) return { ok: false, message: "Scene not found." };
  const a = p.scenes[idx], b = p.scenes[idx + 1];
  if (!b) return { ok: false, message: "This is the last scene; there's nothing after it to merge with." };
  const statuses = sceneStatuses(space);
  const covers = [...new Set([...(a.source.covers ?? []), ...coveredKeys(b)])];
  if (a.kind === "concept" && b.kind === "concept" && !a.edited && !b.edited && statuses.get(a.id) === "ok" && statuses.get(b.id) === "ok") {
    const partsOf = (s: KsScene) => s.script.map((x) => beatPart(space, x)).filter((k): k is string => !!k);
    const all = [...partsOf(a), ...partsOf(b)];
    const order = new Map(space.sequence.map((id, i) => [id, i]));
    const parts = [...new Set(all)].sort((x, y) => {
      const ix = x.slice(0, x.lastIndexOf("#")), iy = y.slice(0, y.lastIndexOf("#"));
      return (order.get(ix) ?? 0) - (order.get(iy) ?? 0) || Number(x.split("#").pop()) - Number(y.split("#").pop());
    });
    a.source = { ...sourceForParts(space, parts), ...(a.source.key ? { key: a.source.key } : {}), covers };
    const built = buildScene(space, "concept", a.source);
    a.elements = built.elements;
    a.script = built.script;
    a.hash = builtHash(built);
    p.scenes.splice(idx + 1, 1);
    return { ok: true };
  }
  // Combine as they are.
  const elIds = new Set(a.elements.map((e) => e.id));
  const beatIds = new Set(a.script.map((x) => x.id));
  const rename = new Map<string, string>();
  const uniq = (id: string, taken: Set<string>) => {
    let n = id;
    for (let k = 2; taken.has(n); k++) n = `${id}~${k}`;
    taken.add(n);
    return n;
  };
  const mapA = a.elements.find((e) => e.type === "map");
  for (const e of b.elements) {
    if (e.type === "map" && mapA) {
      mapA.focus = [...new Set([...(mapA.focus ?? []), ...(e.focus ?? [])])];
      continue;
    }
    const ne = { ...e, id: uniq(e.id, elIds) };
    if (ne.id !== e.id) rename.set(e.id, ne.id);
    a.elements.push(ne);
  }
  if (mapA) {
    // Keep the map last, as generated scenes have it.
    a.elements = [...a.elements.filter((e) => e !== mapA), mapA];
  }
  for (const x of b.script) {
    a.script.push({
      ...structuredClone(x),
      id: uniq(x.id, beatIds),
      ...(x.cues ? { cues: x.cues.map((c) => (c.target && rename.has(c.target) ? { ...c, target: rename.get(c.target)! } : { ...c })) } : {}),
    });
  }
  const items = [...new Set([...(a.source.items ?? []), ...(b.source.items ?? [])])];
  const parts = a.source.parts || b.source.parts ? [...new Set([...(a.source.parts ?? []), ...(b.source.parts ?? [])])] : undefined;
  a.kind = a.kind === b.kind ? a.kind : "custom";
  a.source = {
    ...(items.length ? { items } : {}),
    ...(parts?.length ? { parts } : {}),
    ...(a.source.group ? { group: a.source.group } : {}),
    ...(a.source.challenge ? { challenge: a.source.challenge } : {}),
    ...(a.source.key ? { key: a.source.key } : {}),
    covers,
  };
  a.edited = true;
  a.hash = currentHash(space, a, planMap(space));
  p.scenes.splice(idx + 1, 1);
  return { ok: true };
}

/** Notes about a scene's structure for the designer (not errors). */
export function sceneNotes(space: KsSpace, s: KsScene): string[] {
  const notes: string[] = [];
  const items = s.source.items ?? [];
  if (items.length > 1) {
    const pos = items.map((id) => space.sequence.indexOf(id)).filter((i) => i >= 0).sort((x, y) => x - y);
    if (pos.length > 1 && pos.at(-1)! - pos[0] !== pos.length - 1) notes.push("Its concepts aren't next to each other in the teaching order.");
    const groups = new Set(items.map((id) => space.items.find((i) => i.id === id)?.group ?? ""));
    if (groups.size > 1) notes.push("It spans more than one section.");
  }
  return notes;
}

export function moveScene(space: KsSpace, sceneId: string, delta: number): OpResult {
  const p = space.presentation;
  const i = p?.scenes.findIndex((x) => x.id === sceneId) ?? -1;
  const j = i + delta;
  if (!p || i < 0 || j < 0 || j >= p.scenes.length) return { ok: false };
  const [s] = p.scenes.splice(i, 1);
  p.scenes.splice(j, 0, s);
  return { ok: true };
}

export function deleteScene(space: KsSpace, sceneId: string): OpResult {
  const p = space.presentation;
  const i = p?.scenes.findIndex((x) => x.id === sceneId) ?? -1;
  if (!p || i < 0) return { ok: false };
  p.scenes.splice(i, 1);
  return { ok: true };
}

/** A blank scene of your own after `afterId` (or at the end). Returns its id. */
export function addCustomScene(space: KsSpace, afterId?: string): string {
  const p = space.presentation!;
  const id = freshId(p, "sc-custom");
  const scene: KsScene = {
    id,
    kind: "custom",
    source: {},
    elements: [{ id: "h", type: "heading", text: "New scene" }, { id: "map", type: "map", focus: [] }],
    script: [{ id: "b1", text: "" }],
  };
  scene.hash = refsHash(space, scene);
  const i = afterId ? p.scenes.findIndex((x) => x.id === afterId) : -1;
  p.scenes.splice(i >= 0 ? i + 1 : p.scenes.length, 0, scene);
  return id;
}

/** Refresh a custom scene's fingerprint after its refs change (so it doesn't flag its own edit). */
export function refreshCustomHash(space: KsSpace, s: KsScene): void {
  if (s.kind === "custom") s.hash = refsHash(space, s);
}
