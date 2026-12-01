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
}

/** A named section of the map. Groups are for structure and folding; they don't change the KST structure. */
export interface KsGroup {
  id: string;
  label: string;
  /** Folded: shown as one summary node. */
  collapsed?: boolean;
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
}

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

/**
 * Longest-path layering along the prerequisite direction. Without groups, each layer is
 * ordered by the average position of its prerequisites. With groups, each group gets its
 * own lane (a band across the layers) so sections never overlap; lanes follow the order
 * groups first appear in the sequence, with ungrouped concepts in a lane of their own.
 */
export function autoLayout(space: KsSpace, opts: { followSequence?: boolean } = {}): void {
  const rel = new Relations(space);
  const seq = normalizeSequence(space);
  const layer = new Map<string, number>();
  for (const id of seq) {
    const ps = rel.prereqs.get(id)!;
    layer.set(id, ps.length ? 1 + Math.max(...ps.map((p) => layer.get(p)!)) : 0);
  }
  const byId = new Map(space.items.map((it) => [it.id, it]));
  const tb = orientationOf(space) === "tb";
  const sp = tb ? TB : LR;
  const groupIds = new Set((space.groups ?? []).map((g) => g.id));
  const laneOf = (id: string) => {
    const g = byId.get(id)!.group;
    return g && groupIds.has(g) ? g : "";
  };
  // Lane order: by first appearance in the sequence.
  const lanes: string[] = [];
  for (const id of seq) if (!lanes.includes(laneOf(id))) lanes.push(laneOf(id));

  const slotOf = new Map<string, number>(); // absolute slot position (in slot units, plus lane gaps)
  let base = 0;
  const maxLayer = Math.max(0, ...layer.values());
  for (const lane of lanes) {
    const members = seq.filter((id) => laneOf(id) === lane);
    let laneSlots = 1;
    for (let l = 0; l <= maxLayer; l++) {
      const ids = members.filter((id) => layer.get(id) === l);
      if (!ids.length) continue;
      const bary = (id: string) => {
        const ps = rel.prereqs.get(id)!.filter((p) => slotOf.has(p));
        return ps.length ? ps.reduce((s, p) => s + slotOf.get(p)!, 0) / ps.length : Infinity;
      };
      // followSequence: stack each column in teaching order, so the map reads like the plan.
      if (opts.followSequence) ids.sort((a, b) => seq.indexOf(a) - seq.indexOf(b));
      else ids.sort((a, b) => bary(a) - bary(b) || seq.indexOf(a) - seq.indexOf(b));
      ids.forEach((id, i) => slotOf.set(id, base + i));
      laneSlots = Math.max(laneSlots, ids.length);
    }
    base += laneSlots + (lanes.length > 1 ? sp.laneGap / sp.slot : 0);
  }
  for (const id of seq) {
    const it = byId.get(id)!;
    const L = 40 + layer.get(id)! * sp.layer;
    const S = 40 + slotOf.get(id)! * sp.slot + (lanes.length > 1 ? 24 : 0);
    if (tb) {
      it.x = Math.round(S);
      it.y = Math.round(L);
    } else {
      it.x = Math.round(L);
      it.y = Math.round(S);
    }
  }
}

export function emptySpace(title: string): KsSpace {
  return { id: uid("s"), title, description: "", items: [], edges: [], sequence: [], updated: Date.now() };
}
