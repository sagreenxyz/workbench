/**
 * Dependency structure matrix (DSM) analysis for a knowledge space's teaching order.
 *
 * Convention: rows and columns are concepts in teaching order; a mark at (row r, column c)
 * means "r requires c". Because prerequisites form an acyclic relation and the sequence is a
 * topological order, every concept-level mark sits below the diagonal. Optimization therefore
 * targets secondary goals: short prerequisite gaps and contiguous sections.
 */
import { Relations, normalizeSequence, orderedGroups, type KsSpace } from "./model";

export interface SequenceMetrics {
  /** Sum over links of the distance from prerequisite to dependent (in steps). */
  span: number;
  /** Mean number of steps taught between a prerequisite and the concept that uses it. */
  avgGap: number;
  /** Longest such gap, and the link responsible. */
  maxGap: number;
  maxGapEdge: { from: string; to: string } | null;
  /** Times the sequence moves from one section to another. */
  switches: number;
  /** Sections that are taught in more than one block. */
  splitSections: number;
  /** Minimum number of stages: the longest chain of prerequisites. */
  stages: number;
  /** Links pointing backwards in the order (always 0 for a valid sequence). */
  feedback: number;
}

const groupKey = (space: KsSpace, id: string, byId = new Map(space.items.map((i) => [i.id, i]))) => {
  const g = byId.get(id)?.group;
  return g && space.groups?.some((x) => x.id === g) ? g : "";
};

export function sequenceMetrics(space: KsSpace, order: string[]): SequenceMetrics {
  const pos = new Map(order.map((id, i) => [id, i]));
  const byId = new Map(space.items.map((i) => [i.id, i]));
  let span = 0, gaps = 0, maxGap = -1, feedback = 0, n = 0;
  let maxGapEdge: SequenceMetrics["maxGapEdge"] = null;
  for (const e of space.edges) {
    const a = pos.get(e.from), b = pos.get(e.to);
    if (a === undefined || b === undefined) continue;
    n++;
    if (b < a) feedback++;
    const d = b - a;
    span += Math.abs(d);
    const gap = Math.abs(d) - 1;
    gaps += gap;
    if (gap > maxGap) {
      maxGap = gap;
      maxGapEdge = { from: e.from, to: e.to };
    }
  }
  let switches = 0;
  const runs = new Map<string, number>();
  let prev: string | null = null;
  for (const id of order) {
    const g = groupKey(space, id, byId);
    if (g !== prev) {
      if (prev !== null) switches++;
      if (g) runs.set(g, (runs.get(g) ?? 0) + 1);
      prev = g;
    }
  }
  return {
    span,
    avgGap: n ? gaps / n : 0,
    maxGap: Math.max(0, maxGap),
    maxGapEdge,
    switches,
    splitSections: [...runs.values()].filter((r) => r > 1).length,
    stages: stageCount(space),
    feedback,
  };
}

/** Level of each concept: 0 for starting points, else 1 + the highest prerequisite level. */
export function levels(space: KsSpace): Map<string, number> {
  const rel = new Relations(space);
  const level = new Map<string, number>();
  for (const id of normalizeSequence(space)) {
    const ps = rel.prereqs.get(id) ?? [];
    level.set(id, ps.length ? 1 + Math.max(...ps.map((p) => level.get(p) ?? 0)) : 0);
  }
  return level;
}

function stageCount(space: KsSpace): number {
  const l = levels(space);
  return l.size ? Math.max(...l.values()) + 1 : 0;
}

// ------------------------------------------------------------------ optimizer

export type Goal = "sections" | "gaps" | "balanced";

export const GOALS: Record<Goal, { label: string; help: string }> = {
  sections: { label: "Keep sections together", help: "Teach each section as one block, then shorten prerequisite gaps within that." },
  gaps: { label: "Shortest gaps", help: "Teach each prerequisite as close as possible to where it's used, even if sections interleave." },
  balanced: { label: "Balanced", help: "Shorten gaps, but avoid hopping between sections unless it clearly helps." },
};

function weights(goal: Goal, n: number) {
  if (goal === "gaps") return { span: 1, switch: 0 };
  if (goal === "sections") return { span: 1, switch: 4 * Math.max(4, n) };
  return { span: 1, switch: Math.max(3, n / 4) };
}

/** Cost of an order for a goal (lower is better). */
export function cost(space: KsSpace, order: string[], goal: Goal): number {
  const m = sequenceMetrics(space, order);
  const w = weights(goal, order.length);
  return w.span * m.span + w.switch * m.switches;
}

/** Greedy list scheduling: among concepts whose prerequisites are done, pick the cheapest next step. */
function greedyOrder(space: KsSpace, goal: Goal, start: string[]): string[] {
  const rel = new Relations(space);
  const w = weights(goal, space.items.length);
  const byId = new Map(space.items.map((i) => [i.id, i]));
  const startPos = new Map(start.map((id, i) => [id, i]));
  const indeg = new Map(space.items.map((it) => [it.id, rel.prereqs.get(it.id)!.length]));
  const ready = new Set(space.items.filter((it) => indeg.get(it.id) === 0).map((it) => it.id));
  const pos = new Map<string, number>();
  const out: string[] = [];
  let lastGroup: string | null = null;
  // How many members of each section are still unscheduled (finish sections we've started).
  const remaining = new Map<string, number>();
  for (const it of space.items) {
    const g = groupKey(space, it.id, byId);
    remaining.set(g, (remaining.get(g) ?? 0) + 1);
  }
  while (ready.size) {
    const t = out.length;
    let best: string | null = null;
    let bestScore = Infinity;
    for (const c of ready) {
      const g = groupKey(space, c, byId);
      const sw = lastGroup !== null && g !== lastGroup ? 1 : 0;
      // Leaving a section with members still waiting counts as an extra switch later.
      const abandon = sw && lastGroup !== null && (remaining.get(lastGroup) ?? 0) > 0 ? 1 : 0;
      const gap = rel.prereqs.get(c)!.reduce((s, p) => s + (t - pos.get(p)!), 0);
      const score = w.switch * (sw + abandon) + w.span * gap + (startPos.get(c) ?? 0) * 1e-3;
      if (score < bestScore) {
        bestScore = score;
        best = c;
      }
    }
    const v = best!;
    ready.delete(v);
    pos.set(v, out.length);
    out.push(v);
    lastGroup = groupKey(space, v, byId);
    remaining.set(lastGroup, (remaining.get(lastGroup) ?? 1) - 1);
    for (const d of rel.dependents.get(v)!) {
      indeg.set(d, indeg.get(d)! - 1);
      if (indeg.get(d) === 0) ready.add(d);
    }
  }
  return out;
}

function isValidOrder(space: KsSpace, order: string[]): boolean {
  const pos = new Map(order.map((id, i) => [id, i]));
  return space.edges.every((e) => (pos.get(e.from) ?? -1) < (pos.get(e.to) ?? -1));
}

/** Try moving whole section blocks (contiguous runs) to other block boundaries. */
function improveBlocks(space: KsSpace, order: string[], goal: Goal, deadline: number): string[] {
  const byId = new Map(space.items.map((i) => [i.id, i]));
  let best = [...order];
  let bestCost = cost(space, best, goal);
  let improved = true;
  while (improved && performance.now() < deadline) {
    improved = false;
    const runs: [number, number][] = [];
    best.forEach((id, i) => {
      if (i === 0 || groupKey(space, id, byId) !== groupKey(space, best[i - 1], byId)) runs.push([i, i]);
      runs[runs.length - 1][1] = i;
    });
    outer: for (const [a, b] of runs) {
      const block = best.slice(a, b + 1);
      const rest = [...best.slice(0, a), ...best.slice(b + 1)];
      // Candidate insertion points: run boundaries in the remaining order.
      const cuts = new Set<number>([0, rest.length]);
      rest.forEach((id, i) => {
        if (i > 0 && groupKey(space, id, byId) !== groupKey(space, rest[i - 1], byId)) cuts.add(i);
      });
      for (const k of cuts) {
        if (k === a) continue;
        const cand = [...rest.slice(0, k), ...block, ...rest.slice(k)];
        if (!isValidOrder(space, cand)) continue;
        const c = cost(space, cand, goal);
        if (c < bestCost - 1e-9) {
          best = cand;
          bestCost = c;
          improved = true;
          break outer;
        }
      }
    }
  }
  return best;
}

/** Local search: move single concepts within their feasible window while the cost drops. */
function improve(space: KsSpace, order: string[], goal: Goal, deadline: number): string[] {
  const rel = new Relations(space);
  let best = goal === "gaps" ? [...order] : improveBlocks(space, order, goal, deadline);
  let bestCost = cost(space, best, goal);
  let improved = true;
  while (improved && performance.now() < deadline) {
    improved = false;
    for (let i = 0; i < best.length && performance.now() < deadline; i++) {
      const id = best[i];
      const pos = new Map(best.map((x, k) => [x, k]));
      const lo = Math.max(-1, ...rel.prereqs.get(id)!.map((p) => pos.get(p)!)) + 1;
      const hi = Math.min(best.length, ...rel.dependents.get(id)!.map((d) => pos.get(d)!)) - 1;
      for (let j = lo; j <= hi; j++) {
        if (j === i) continue;
        const cand = [...best];
        cand.splice(i, 1);
        cand.splice(j, 0, id);
        const c = cost(space, cand, goal);
        if (c < bestCost - 1e-9) {
          best = cand;
          bestCost = c;
          improved = true;
          break;
        }
      }
    }
  }
  return best;
}

/** Best valid teaching order found for the goal within the time budget. */
export function optimizeSequence(space: KsSpace, goal: Goal, budgetMs = 400): string[] {
  const deadline = performance.now() + budgetMs;
  const current = normalizeSequence(space);
  const starts = [current, greedyOrder(space, goal, current)];
  // Section-first start: order sections by first appearance, then follow prerequisites.
  const secOrder = orderedGroups(space).map((g) => g.id);
  const byId = new Map(space.items.map((i) => [i.id, i]));
  const rank = (id: string) => {
    const g = byId.get(id)?.group;
    const k = g ? secOrder.indexOf(g) : -1;
    return k < 0 ? secOrder.length : k;
  };
  starts.push(normalizeSequence(space, [...current].sort((a, b) => rank(a) - rank(b) || current.indexOf(a) - current.indexOf(b))));
  let best = current;
  let bestCost = cost(space, current, goal);
  const share = budgetMs / starts.length;
  for (const s of starts) {
    const r = improve(space, s, goal, Math.min(deadline, performance.now() + share));
    const c = cost(space, r, goal);
    if (c < bestCost) {
      best = r;
      bestCost = c;
    }
  }
  return best;
}

// ------------------------------------------------------------------ section-level matrix

export interface SectionMatrix {
  /** Sections in order of first appearance in the teaching order ("" = ungrouped). */
  sections: { id: string; label: string; size: number }[];
  /** counts[r][c]: links where a concept in section r requires a concept in section c. */
  counts: number[][];
  /** Marks above the diagonal: a section relies on a section taught later. */
  feedback: number;
}

export function sectionMatrix(space: KsSpace, order: string[]): SectionMatrix {
  const byId = new Map(space.items.map((i) => [i.id, i]));
  const labels = new Map((space.groups ?? []).map((g) => [g.id, g.label]));
  const ids: string[] = [];
  const size = new Map<string, number>();
  for (const id of order) {
    const g = groupKey(space, id, byId);
    if (!ids.includes(g)) ids.push(g);
    size.set(g, (size.get(g) ?? 0) + 1);
  }
  const idx = new Map(ids.map((g, i) => [g, i]));
  const counts = ids.map(() => ids.map(() => 0));
  let feedback = 0;
  for (const e of space.edges) {
    const r = idx.get(groupKey(space, e.to, byId)), c = idx.get(groupKey(space, e.from, byId));
    if (r === undefined || c === undefined || r === c) continue;
    counts[r][c]++;
    if (c > r) feedback++;
  }
  return {
    sections: ids.map((g) => ({ id: g, label: g ? labels.get(g) ?? g : "Ungrouped", size: size.get(g) ?? 0 })),
    counts,
    feedback,
  };
}

// ------------------------------------------------------------------ session roadmap

export interface Session {
  items: string[];
}

/** Split a teaching order into sessions of at most `size` concepts, optionally breaking at sections. */
export function planSessions(space: KsSpace, order: string[], size: number, breakAtSections: boolean): Session[] {
  const byId = new Map(space.items.map((i) => [i.id, i]));
  const out: Session[] = [];
  let cur: string[] = [];
  let curGroup: string | null = null;
  for (const id of order) {
    const g = groupKey(space, id, byId);
    if (cur.length && (cur.length >= size || (breakAtSections && g !== curGroup))) {
      out.push({ items: cur });
      cur = [];
    }
    cur.push(id);
    curGroup = g;
  }
  if (cur.length) out.push({ items: cur });
  return out;
}
