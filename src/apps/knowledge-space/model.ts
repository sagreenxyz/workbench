/**
 * Knowledge Space Theory (Doignon & Falmagne) model.
 *
 * v1 supports *quasi-ordinal* knowledge spaces: the structure is fully defined by a
 * prerequisite (surmise) relation that is a partial order. An edge `from → to` means
 * "`from` must be mastered before `to`". Knowledge states are then exactly the
 * prerequisite-closed ("down-closed") subsets of the domain.
 *
 * Not yet supported: alternative prerequisites ("A or B before C"), i.e. general
 * knowledge spaces described by surmise systems.
 *
 * Digressions: items marked `kind: "digression"` are optional enrichment. They may have
 * prerequisites, but no core item may depend on them. The core concepts are therefore
 * closed downward, and the trace (projection) of the full structure onto the core is
 * exactly the structure of the core items alone. Goal-related statistics use that trace.
 */

export type ItemKind = "core" | "digression";

export interface KsItem {
  id: string;
  label: string;
  notes: string;
  x: number;
  y: number;
  /** Defaults to "core". Digressions are optional enrichment outside the goal. */
  kind?: ItemKind;
  /** Id of the group (section) this item belongs to, if any. */
  group?: string;
  /** Pedagogical rationale: why this concept is taught at this point in the sequence. */
  placement?: string;
  /** Questions that check a learner has mastered this concept. */
  challenges?: KsChallenge[];
}

/**
 * Challenge formats:
 * - "mcq": multiple choice, exactly one correct option.
 * - "sata": select all that apply, one or more correct options.
 * - "case": a short scenario and a question; the learner compares their answer with a model answer.
 * - "recall": a flashcard; the learner recalls the answer, reveals it and rates themselves.
 */
export type ChallengeType = "mcq" | "sata" | "case" | "recall";

export interface KsChallengeOption {
  text: string;
  correct?: boolean;
  /** Why this option is right or wrong; shown after answering. */
  why?: string;
}

export interface KsChallenge {
  id: string;
  type: ChallengeType;
  /** The question, or the front of a flashcard. */
  prompt: string;
  /** A patient vignette or situation (required for "case", optional for the others). */
  scenario?: string;
  /** Answer choices ("mcq" and "sata"). */
  options?: KsChallengeOption[];
  /** The model answer ("case") or the back of the card ("recall"). */
  answer?: string;
  /** The teaching point shown after answering. */
  explanation?: string;
}

/** A named section of the map. Groups are for structure and folding; they don't change the KST structure. */
export interface KsGroup {
  id: string;
  label: string;
  /** Folded: shown as one summary node. */
  collapsed?: boolean;
  /** Pedagogical rationale: why these concepts belong together as one section. */
  rationale?: string;
  /** Pedagogical rationale: why this section comes where it does in the sequence. */
  placement?: string;
}

/** A defined term. Present mode shows its definition when the term appears in notes. */
export interface KsGlossaryEntry {
  id: string;
  term: string;
  definition: string;
  /** Other forms that should match, e.g. an abbreviation ("vWF") or a plural. */
  aliases?: string[];
}

/** "lr": prerequisites flow left to right. "tb": top to bottom. */
export type Orientation = "lr" | "tb";

export const isDigression = (it: KsItem | undefined) => it?.kind === "digression";

export interface KsEdge {
  /** The prerequisite. */
  from: string;
  /** The item that requires it. */
  to: string;
}

export interface KsSpace {
  id: string;
  title: string;
  description: string;
  items: KsItem[];
  edges: KsEdge[];
  /** Instruction sequence: a learning path (topological order) of every item id. */
  sequence: string[];
  updated: number;
  groups?: KsGroup[];
  orientation?: Orientation;
  glossary?: KsGlossaryEntry[];
  /** Pedagogical rationale: the organizing principle behind the sections and their order. */
  rationale?: string;
  /** When Present mode shows challenges: after each concept (default), after each section, or at the end. */
  challengePlacement?: ChallengePlacement;
  /** Scenes with a narration script and cues, built from this content. See docs/presentation-plan.md. */
  presentation?: KsPresentation;
}

// ------------------------------------------------------------ presentation (scenes)

export type SceneKind = "title" | "overview" | "section" | "concept" | "challenge" | "review" | "summary" | "custom";
export type SceneLayout = "map-right" | "map-full" | "text";
export type ElementType = "heading" | "text" | "bullet" | "list" | "callout" | "challenge" | "map";
export type CueAction = "reveal" | "hide" | "highlight" | "focus" | "answer";
export type TransitionType = "cut" | "fade" | "slide";

export interface KsTransition {
  type: TransitionType;
  ms?: number;
}

/** What a scene covers. Regeneration, split and merge work from this. */
export interface KsSceneSource {
  /** Concept ids, in sequence order (one by default; several after a merge). */
  items?: string[];
  /** Notes parts of those concepts ("<item>#<n>", 1-based), when a concept is split across scenes. */
  parts?: string[];
  /** Section id, for section openers and section reviews. */
  group?: string;
  /** "<item id>/<challenge id>" for a challenge scene. */
  challenge?: string;
  /** For generated scenes: the plan key they came from (e.g. "concept:i2"). */
  key?: string;
  /** Other plan keys this scene covers (after a merge), so regeneration doesn't add them again. */
  covers?: string[];
}

export interface KsElement {
  id: string;
  type: ElementType;
  /** Live content, e.g. "item:i2.notes#3", "group:g1.label", "space.title", "challenge:i2/c1". */
  ref?: string;
  /** Text written for this scene; overrides the ref's text when both are present. */
  text?: string;
  /** A label for callouts ("Why these belong together"). */
  label?: string;
  /** Starts hidden; shown by a "reveal" cue. */
  hidden?: boolean;
  /** Map elements: the concept or section ids to frame. */
  focus?: string[];
}

export interface KsCue {
  do: CueAction;
  /** Element id, for reveal, hide and answer. */
  target?: string;
  /** Concept or section ids, for highlight and focus. */
  targets?: string[];
  /** When in the beat: "start" (default), "end", or a 0-based word index. */
  at?: "start" | "end" | number;
}

export interface KsBeat {
  /** Stable within the scene; "<scene id>/<beat id>" names the beat's audio. */
  id: string;
  /** What's spoken. */
  text: string;
  cues?: KsCue[];
  /** Silence after the beat, in milliseconds. */
  pause?: number;
}

export interface KsScene {
  id: string;
  kind: SceneKind;
  source: KsSceneSource;
  /** Fingerprint of the source content when the scene was built; a mismatch means "changed". */
  hash?: string;
  /** Edited by hand: regeneration flags it instead of rebuilding it. */
  edited?: boolean;
  layout?: SceneLayout;
  elements: KsElement[];
  script: KsBeat[];
  /** How the scene enters; defaults to the presentation's transition. */
  transition?: KsTransition;
}

export interface KsPresentation {
  version: 1;
  settings?: {
    aspect?: "16:9" | "4:3" | "1:1";
    /** Speaking rate used to estimate timings. */
    wpm?: number;
    transition?: KsTransition;
  };
  scenes: KsScene[];
  /** Recorded voiceover: real lengths per beat (the audio itself is kept in the browser, not in the file). */
  voiceover?: KsVoiceover;
}

/** One recorded beat: its length, the fingerprint of the text it was made from, and word start times. */
export interface KsVoiceoverBeat {
  ms: number;
  hash: string;
  /** When each word of the beat's text starts, in ms (for cues placed on a word). */
  words?: number[];
}

export interface KsVoiceover {
  version: 1;
  engine?: string;
  voice?: string;
  /** ISO date of the import. */
  imported?: string;
  /** Keyed "<scene id>/<beat id>". */
  beats: Record<string, KsVoiceoverBeat>;
}

export type ChallengePlacement = "concept" | "section" | "end";

export const orientationOf = (space: KsSpace): Orientation => space.orientation ?? "lr";

/** Groups that have at least one member, in the order they first appear in the sequence. */
export function orderedGroups(space: KsSpace): KsGroup[] {
  const groups = space.groups ?? [];
  const byId = new Map(space.items.map((i) => [i.id, i]));
  const first = new Map<string, number>();
  space.sequence.forEach((id, i) => {
    const g = byId.get(id)?.group;
    if (g && !first.has(g)) first.set(g, i);
  });
  return groups.filter((g) => first.has(g.id)).sort((a, b) => first.get(a.id)! - first.get(b.id)!);
}

/** Drop group references to groups that no longer exist, and groups with no members. */
export function tidyGroups(space: KsSpace): void {
  const ids = new Set((space.groups ?? []).map((g) => g.id));
  for (const it of space.items) if (it.group && !ids.has(it.group)) delete it.group;
  const used = new Set(space.items.map((i) => i.group).filter(Boolean));
  if (space.groups) space.groups = space.groups.filter((g) => used.has(g.id));
}

// Layout spacing: layer = step along the prerequisite direction, slot = position across it.
const LR = { layer: 240, slot: 76, laneGap: 52 };
const TB = { layer: 120, slot: 232, laneGap: 64 };

/** Switch direction, transposing positions so manual arrangements are kept. */
export function setOrientation(space: KsSpace, next: Orientation): void {
  if (orientationOf(space) === next) return;
  const from = next === "tb" ? LR : TB;
  const to = next === "tb" ? TB : LR;
  for (const it of space.items) {
    const layer = (next === "tb" ? it.x : it.y) - 40;
    const slot = (next === "tb" ? it.y : it.x) - 40;
    const L = (layer / from.layer) * to.layer + 40;
    const S = (slot / from.slot) * to.slot + 40;
    if (next === "tb") {
      it.x = Math.round(S);
      it.y = Math.round(L);
    } else {
      it.x = Math.round(L);
      it.y = Math.round(S);
    }
  }
  space.orientation = next;
}

export const NODE_HEIGHT = 44;

export function uid(prefix = "i"): string {
  return prefix + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3);
}

/** Direct prerequisite / dependent lookups for a space. */
export class Relations {
  readonly prereqs = new Map<string, string[]>();
  readonly dependents = new Map<string, string[]>();

  constructor(space: KsSpace) {
    for (const it of space.items) {
      this.prereqs.set(it.id, []);
      this.dependents.set(it.id, []);
    }
    for (const e of space.edges) {
      if (!this.prereqs.has(e.to) || !this.prereqs.has(e.from)) continue;
      this.prereqs.get(e.to)!.push(e.from);
      this.dependents.get(e.from)!.push(e.to);
    }
  }

  /** All items reachable by following dependents from `id` (not including `id`). */
  descendants(id: string): Set<string> {
    return this.walk(id, this.dependents);
  }

  /** All transitive prerequisites of `id` (not including `id`). */
  ancestors(id: string): Set<string> {
    return this.walk(id, this.prereqs);
  }

  private walk(id: string, next: Map<string, string[]>): Set<string> {
    const seen = new Set<string>();
    const stack = [...(next.get(id) ?? [])];
    while (stack.length) {
      const v = stack.pop()!;
      if (seen.has(v)) continue;
      seen.add(v);
      stack.push(...(next.get(v) ?? []));
    }
    return seen;
  }
}

export function hasEdge(space: KsSpace, from: string, to: string): boolean {
  return space.edges.some((e) => e.from === from && e.to === to);
}

/** Why an edge from→to can't be added, or null if it can. */
export function edgeProblem(space: KsSpace, from: string, to: string): string | null {
  if (from === to) return "An item can't be its own prerequisite.";
  if (hasEdge(space, from, to)) return "That prerequisite link already exists.";
  if (new Relations(space).descendants(to).has(from)) {
    return "That link would make a loop: the item already leads to its proposed prerequisite.";
  }
  const byId = new Map(space.items.map((i) => [i.id, i]));
  if (isDigression(byId.get(from)) && !isDigression(byId.get(to))) {
    return "A digression can't be a prerequisite of a core concept. If it's needed to learn that concept, make it core.";
  }
  return null;
}

/** Why `id` can't become a digression (core items depend on it), or null if it can. */
export function digressionProblem(space: KsSpace, id: string): string | null {
  const byId = new Map(space.items.map((i) => [i.id, i]));
  const coreDeps = space.edges.filter((e) => e.from === id && !isDigression(byId.get(e.to))).map((e) => byId.get(e.to)?.label);
  if (!coreDeps.length) return null;
  return `Core concepts depend on this one (${coreDeps.join(", ")}), so it's essential. Remove those links first, or make them digressions too.`;
}

/** The core concepts only: the trace of the knowledge structure on the goal domain. */
export function coreSpace(space: KsSpace): KsSpace {
  const core = new Set(space.items.filter((i) => !isDigression(i)).map((i) => i.id));
  return {
    ...space,
    items: space.items.filter((i) => core.has(i.id)),
    edges: space.edges.filter((e) => core.has(e.from) && core.has(e.to)),
    sequence: space.sequence.filter((id) => core.has(id)),
  };
}

/**
 * Edges implied by other paths (a→c is redundant when a→b→c exists).
 * The surmise relation is transitive, so these add no information; a Hasse diagram omits them.
 */
export function redundantEdges(space: KsSpace): KsEdge[] {
  const rel = new Relations(space);
  return space.edges.filter((e) => {
    // Is `to` reachable from `from` without using the direct edge?
    const stack = (rel.dependents.get(e.from) ?? []).filter((d) => d !== e.to);
    const seen = new Set<string>();
    while (stack.length) {
      const v = stack.pop()!;
      if (v === e.to) return true;
      if (seen.has(v)) continue;
      seen.add(v);
      stack.push(...(rel.dependents.get(v) ?? []));
    }
    return false;
  });
}

/** Smallest knowledge state containing `ids`: add every transitive prerequisite. */
export function closeDown(space: KsSpace, ids: Iterable<string>): Set<string> {
  const rel = new Relations(space);
  const out = new Set<string>();
  for (const id of ids) {
    out.add(id);
    for (const a of rel.ancestors(id)) out.add(a);
  }
  return out;
}

/** Remove `id` and everything that depends on it, keeping the set a valid state. */
export function removeWithDependents(space: KsSpace, state: Set<string>, id: string): Set<string> {
  const rel = new Relations(space);
  const out = new Set(state);
  out.delete(id);
  for (const d of rel.descendants(id)) out.delete(d);
  return out;
}

/** Outer fringe: items not yet mastered whose prerequisites are all mastered ("ready to learn"). */
export function outerFringe(space: KsSpace, state: Set<string>): string[] {
  const rel = new Relations(space);
  return space.items
    .filter((it) => !state.has(it.id) && rel.prereqs.get(it.id)!.every((p) => state.has(p)))
    .map((it) => it.id);
}

/** Inner fringe: mastered items that nothing else mastered depends on (the most recent learning). */
export function innerFringe(space: KsSpace, state: Set<string>): string[] {
  const rel = new Relations(space);
  return space.items
    .filter((it) => state.has(it.id) && !rel.dependents.get(it.id)!.some((d) => state.has(d)))
    .map((it) => it.id);
}

export interface StructureStats {
  /** Number of knowledge states (including ∅ and the full domain). */
  states: number;
  /** Number of distinct learning paths (gradations), or null if too many states to count. */
  paths: number | null;
  /** True if enumeration stopped at the limit (states is then a lower bound). */
  capped: boolean;
}

/**
 * Enumerate the knowledge structure by growing states one learnable item at a time.
 * Also counts learning paths (maximal chains ∅ → Q) by dynamic programming over states.
 */
export function analyzeStructure(space: KsSpace, limit = 20000): StructureStats {
  const ids = space.items.map((i) => i.id);
  const n = ids.length;
  const index = new Map(ids.map((id, i) => [id, i]));
  const rel = new Relations(space);
  const prereqIdx = ids.map((id) => rel.prereqs.get(id)!.map((p) => index.get(p)!));
  const key = (bits: Uint8Array) => String.fromCharCode(...bits.map((b) => 48 + b));

  const seen = new Map<string, Uint8Array>();
  const empty = new Uint8Array(n);
  seen.set(key(empty), empty);
  const queue = [empty];
  let capped = false;
  for (let head = 0; head < queue.length; head++) {
    const s = queue[head];
    for (let i = 0; i < n; i++) {
      if (s[i] || !prereqIdx[i].every((p) => s[p])) continue;
      const t = s.slice();
      t[i] = 1;
      const k = key(t);
      if (seen.has(k)) continue;
      if (seen.size >= limit) {
        capped = true;
        break;
      }
      seen.set(k, t);
      queue.push(t);
    }
    if (capped) break;
  }
  if (capped) return { states: seen.size, paths: null, capped };

  // paths(S) = Σ over learnable items q of paths(S ∪ {q}); paths(Q) = 1.
  const memo = new Map<string, number>();
  const full = "1".repeat(n);
  const countPaths = (bits: Uint8Array, k: string): number => {
    if (k === full) return 1;
    const cached = memo.get(k);
    if (cached !== undefined) return cached;
    let total = 0;
    for (let i = 0; i < n; i++) {
      if (bits[i] || !prereqIdx[i].every((p) => bits[p])) continue;
      const t = bits.slice();
      t[i] = 1;
      total += countPaths(t, key(t));
    }
    memo.set(k, total);
    return total;
  };
  // Iterative order (largest states first) avoids deep recursion.
  const ordered = [...seen.entries()].sort((a, b) => count1(b[0]) - count1(a[0]));
  for (const [k, bits] of ordered) countPaths(bits, k);
  return { states: seen.size, paths: memo.get(key(empty)) ?? 1, capped: false };
}

function count1(k: string): number {
  let c = 0;
  for (const ch of k) if (ch === "1") c++;
  return c;
}

/**
 * A valid learning path that stays as close as possible to `preferred`
 * (Kahn's algorithm; ties broken by preferred position, then left-to-right, top-to-bottom).
 */
export function normalizeSequence(space: KsSpace, preferred: string[] = space.sequence): string[] {
  const rel = new Relations(space);
  const pos = new Map(preferred.map((id, i) => [id, i]));
  // Items not in `preferred` (e.g. newly added) go right after their last prerequisite.
  const virt = new Map<string, number>();
  const position = (id: string) => pos.get(id) ?? virt.get(id) ?? Infinity;
  const byId = new Map(space.items.map((it) => [it.id, it]));
  const rank = (id: string) => {
    const it = byId.get(id)!;
    return [position(id), it.x, it.y] as const;
  };
  const cmp = (a: string, b: string) => {
    const ra = rank(a), rb = rank(b);
    return ra[0] - rb[0] || ra[1] - rb[1] || ra[2] - rb[2];
  };
  const indeg = new Map(space.items.map((it) => [it.id, rel.prereqs.get(it.id)!.length]));
  const ready = space.items.filter((it) => indeg.get(it.id) === 0).map((it) => it.id);
  const out: string[] = [];
  while (ready.length) {
    ready.sort(cmp);
    const v = ready.shift()!;
    out.push(v);
    for (const d of rel.dependents.get(v)!) {
      indeg.set(d, indeg.get(d)! - 1);
      if (indeg.get(d) === 0) {
        if (!pos.has(d)) virt.set(d, position(v) + 0.5);
        ready.push(d);
      }
    }
  }
  return out;
}

/** Can sequence[i] and sequence[i+1] swap without breaking a prerequisite? */
export function canSwap(space: KsSpace, seq: string[], i: number): boolean {
  if (i < 0 || i + 1 >= seq.length) return false;
  return !hasEdge(space, seq[i], seq[i + 1]);
}

export interface LayoutOptions {
  /** Stack each column in teaching order (used after applying an optimized sequence). */
  followSequence?: boolean;
  /** Box size for an item; defaults to a typical single-line box. */
  size?: (item: KsItem) => { w: number; h: number };
}

/**
 * Compact layered layout along the prerequisite direction ("layer" axis) with boxes
 * stacked across it ("slot" axis).
 *
 * 1. Layers: longest path from the starting concepts; starting concepts that feed only
 *    later concepts are pulled forward to sit just before their first use.
 * 2. Each layer is as deep as its largest box, so there's no fixed column width.
 * 3. Each section (group) is a lane. Lanes whose layer ranges don't overlap share a band,
 *    so sections covering early and late parts of the map sit side by side.
 * 4. Within a lane, boxes are ordered to reduce crossings (barycentre sweeps, or teaching
 *    order with followSequence), stacked with small gaps, and placed next to their
 *    prerequisites within the lane's band.
 */
export function autoLayout(space: KsSpace, opts: LayoutOptions = {}): void {
  if (!space.items.length) return;
  const rel = new Relations(space);
  const seq = normalizeSequence(space);
  const seqPos = new Map(seq.map((id, i) => [id, i]));
  const byId = new Map(space.items.map((it) => [it.id, it]));
  const tb = orientationOf(space) === "tb";
  const grouped = (space.groups ?? []).length > 0;
  const size = opts.size ?? (() => ({ w: 150, h: 44 }));
  // Extent along the layer axis (L) and across it (S).
  const ext = (id: string) => {
    const s = size(byId.get(id)!);
    return tb ? { L: s.h, S: s.w } : { L: s.w, S: s.h };
  };
  const gap = tb
    // Section boxes add 14px padding around their concepts and a 36px header above them.
    ? { layer: grouped ? 64 : 48, slot: 14, lane: 36, head: 0, lead: grouped ? 36 : 0 }
    : { layer: 52, slot: 12, lane: 24, head: 36, lead: 0 };

  // 1. Layers.
  const layer = new Map<string, number>();
  for (const id of seq) {
    const ps = rel.prereqs.get(id)!;
    layer.set(id, ps.length ? 1 + Math.max(...ps.map((p) => layer.get(p)!)) : 0);
  }
  for (const id of [...seq].reverse()) {
    const deps = rel.dependents.get(id)!;
    if (rel.prereqs.get(id)!.length === 0 && deps.length) {
      layer.set(id, Math.max(layer.get(id)!, Math.min(...deps.map((d) => layer.get(d)!)) - 1));
    }
  }
  // Section cohesion: a concept with slack between its prerequisites and its dependents
  // moves toward the middle of its own section's layers, so sections span fewer layers
  // and pack together more tightly. Concepts with no dependents (incl. digressions) stay
  // right after their prerequisites.
  const groupIdsForLayer = new Set((space.groups ?? []).map((g) => g.id));
  if (groupIdsForLayer.size) {
    const laneKey = (id: string) => {
      const g = byId.get(id)!.group;
      return g && groupIdsForLayer.has(g) ? g : "";
    };
    for (let iter = 0; iter < 4; iter++) {
      for (const id of seq) {
        const deps = rel.dependents.get(id)!;
        if (!deps.length || !laneKey(id)) continue;
        const ps = rel.prereqs.get(id)!;
        const lo = ps.length ? 1 + Math.max(...ps.map((p) => layer.get(p)!)) : 0;
        const hi = Math.min(...deps.map((d) => layer.get(d)!)) - 1;
        if (hi <= lo) continue;
        const mates = seq.filter((x) => x !== id && laneKey(x) === laneKey(id)).map((x) => layer.get(x)!).sort((a, b) => a - b);
        if (!mates.length) continue;
        const median = mates[Math.floor(mates.length / 2)];
        layer.set(id, Math.max(lo, Math.min(hi, median)));
      }
    }
  }
  const nLayers = Math.max(...layer.values()) + 1;

  // 2. Layer positions from the deepest box in each layer.
  const depth = Array<number>(nLayers).fill(0);
  for (const id of seq) depth[layer.get(id)!] = Math.max(depth[layer.get(id)!], ext(id).L);
  const layerPos: number[] = [];
  let acc = 40 + gap.lead;
  for (let l = 0; l < nLayers; l++) {
    layerPos.push(acc);
    acc += depth[l] + gap.layer;
  }

  // 3. Lanes (sections) and their cells (lane × layer), ordered to reduce crossings.
  const groupIds = new Set((space.groups ?? []).map((g) => g.id));
  const laneOf = (id: string) => {
    const g = byId.get(id)!.group;
    return g && groupIds.has(g) ? g : "";
  };
  const lanes: string[] = [];
  for (const id of seq) if (!lanes.includes(laneOf(id))) lanes.push(laneOf(id));
  const cells = new Map<string, string[]>(); // `${lane}|${layer}` -> ids
  for (const id of seq) {
    const k = `${laneOf(id)}|${layer.get(id)}`;
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k)!.push(id);
  }
  const rank = new Map<string, number>();
  const assignRanks = () => {
    lanes.forEach((lane, li) => {
      for (let l = 0; l < nLayers; l++) (cells.get(`${lane}|${l}`) ?? []).forEach((id, i) => rank.set(id, li * 1000 + i));
    });
  };
  assignRanks();
  if (!opts.followSequence) {
    const bary = (id: string, nbrs: string[]) =>
      nbrs.length ? nbrs.reduce((s, n) => s + rank.get(n)!, 0) / nbrs.length : rank.get(id)!;
    for (let pass = 0; pass < 6; pass++) {
      const down = pass % 2 === 0;
      for (let k = 0; k < nLayers; k++) {
        const l = down ? k : nLayers - 1 - k;
        for (const lane of lanes) {
          const ids = cells.get(`${lane}|${l}`);
          if (!ids || ids.length < 2) continue;
          const score = new Map(ids.map((id) => [id, bary(id, down ? rel.prereqs.get(id)! : rel.dependents.get(id)!)]));
          ids.sort((a, b) => score.get(a)! - score.get(b)! || seqPos.get(a)! - seqPos.get(b)!);
        }
        assignRanks();
      }
    }
  }

  // Lane sizes (across the layers) and layer ranges.
  const laneInfo = lanes.map((lane) => {
    let size = 0, lo = Infinity, hi = -Infinity;
    for (let l = 0; l < nLayers; l++) {
      const ids = cells.get(`${lane}|${l}`);
      if (!ids) continue;
      lo = Math.min(lo, l);
      hi = Math.max(hi, l);
      size = Math.max(size, ids.reduce((s, id) => s + ext(id).S, 0) + gap.slot * (ids.length - 1));
    }
    return { lane, size, lo, hi };
  });

  // 4. Skyline packing: each lane drops to the lowest free position over just the layers
  //    it spans, so sections covering different parts of the map nest into each other's
  //    empty space instead of each taking a full-width band.
  const pack = (order: typeof laneInfo) => {
    const floor = Array<number>(nLayers).fill(40 + gap.head);
    const start = new Map<string, number>();
    for (const info of order) {
      let top = 40 + gap.head;
      for (let l = info.lo; l <= info.hi; l++) top = Math.max(top, floor[l]);
      start.set(info.lane, top);
      const next = top + info.size + gap.lane + gap.head;
      for (let l = info.lo; l <= info.hi; l++) floor[l] = next;
    }
    return { start, extent: Math.max(...floor) };
  };
  // Try a few packing orders and keep the most compact (ties keep teaching order).
  const orders = [
    laneInfo,
    [...laneInfo].sort((a, b) => a.lo - b.lo || b.hi - a.hi),
    [...laneInfo].sort((a, b) => b.size - a.size || a.lo - b.lo),
    [...laneInfo].sort((a, b) => b.hi - b.lo - (a.hi - a.lo) || a.lo - b.lo),
    [...laneInfo].sort((a, b) => b.size * (b.hi - b.lo + 1) - a.size * (a.hi - a.lo + 1)),
  ];
  let best = pack(orders[0]);
  for (const o of orders.slice(1)) {
    const r = pack(o);
    if (r.extent < best.extent - 1) best = r;
  }
  const laneStart = best.start;

  // Place boxes within each lane.
  const centreS = new Map<string, number>();
  for (const info of laneInfo) {
    const laneTop = laneStart.get(info.lane)!;
    for (let l = 0; l < nLayers; l++) {
      const ids = cells.get(`${info.lane}|${l}`);
      if (!ids) continue;
      const total = ids.reduce((s, id) => s + ext(id).S, 0) + gap.slot * (ids.length - 1);
      // Centre the stack on its prerequisites (when placed), inside the lane.
      const anchors = ids.flatMap((id) => rel.prereqs.get(id)!.filter((p) => centreS.has(p)).map((p) => centreS.get(p)!));
      const want = anchors.length ? anchors.reduce((a, b) => a + b, 0) / anchors.length - total / 2 : laneTop;
      let s = Math.max(laneTop, Math.min(laneTop + info.size - total, want));
      for (const id of ids) {
        const e = ext(id);
        const it = byId.get(id)!;
        const L = layerPos[l] + (depth[l] - e.L) / 2;
        if (tb) {
          it.x = Math.round(s);
          it.y = Math.round(L);
        } else {
          it.x = Math.round(L);
          it.y = Math.round(s);
        }
        centreS.set(id, s + e.S / 2);
        s += e.S + gap.slot;
      }
    }
  }
}

export function emptySpace(title: string): KsSpace {
  return { id: uid("s"), title, description: "", items: [], edges: [], sequence: [], updated: Date.now() };
}


/** Gaps in the written pedagogical rationale, for prompting the designer. */
export function rationaleGaps(space: KsSpace): { overall: boolean; groupsNoWhy: KsGroup[]; groupsNoPlace: KsGroup[]; itemsNoPlace: KsItem[] } {
  const used = new Set(space.items.map((i) => i.group).filter(Boolean));
  const groups = (space.groups ?? []).filter((g) => used.has(g.id));
  return {
    overall: !!groups.length && !space.rationale?.trim(),
    groupsNoWhy: groups.filter((g) => !g.rationale?.trim()),
    groupsNoPlace: groups.filter((g) => !g.placement?.trim()),
    itemsNoPlace: space.items.filter((i) => !i.placement?.trim()),
  };
}

/** Sections whose concepts this section's concepts require (before) and that require it (after). */
export function sectionLinks(space: KsSpace, groupId: string): { buildsOn: KsGroup[]; feeds: KsGroup[] } {
  const groupOf = new Map(space.items.map((i) => [i.id, i.group]));
  const on = new Set<string>(), feeds = new Set<string>();
  for (const e of space.edges) {
    const a = groupOf.get(e.from), b = groupOf.get(e.to);
    if (b === groupId && a && a !== groupId) on.add(a);
    if (a === groupId && b && b !== groupId) feeds.add(b);
  }
  const pick = (set: Set<string>) => orderedGroups(space).filter((g) => set.has(g.id));
  return { buildsOn: pick(on), feeds: pick(feeds) };
}
