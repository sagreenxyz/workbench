import type { ScopedStorage } from "../../shell/types";
import { nodeSize } from "./measure";
import { autoLayout, emptySpace, normalizeSequence, redundantEdges, tidyGroups, uid, type KsGlossaryEntry, type KsGroup, type KsSpace } from "./model";
import { sampleSpace } from "./sample";
import { parseChallenges } from "./challenges";
import { parsePresentation } from "./presentation";

/** All knowledge spaces, persisted as one list in the app's storage. */
export class SpaceStore {
  private spaces: KsSpace[];
  private listeners: (() => void)[] = [];
  private saveTimer: number | undefined;

  constructor(private storage: ScopedStorage) {
    const stored = storage.get<KsSpace[] | null>("spaces", null);
    this.spaces = Array.isArray(stored) ? stored.filter(isSpace) : [sampleSpace()];
    if (!stored) this.flush();
    window.addEventListener("beforeunload", () => this.flush());
  }

  onChange(fn: () => void): void {
    this.listeners.push(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  list(): KsSpace[] {
    return [...this.spaces].sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
  }

  get(id: string): KsSpace | undefined {
    return this.spaces.find((s) => s.id === id);
  }

  /** Persist changes to a space (debounced). The space object is edited in place by callers. */
  save(space: KsSpace, { notify = false } = {}): void {
    space.updated = Date.now();
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => this.flush(), 300);
    if (notify) this.emit();
  }

  flush(): void {
    clearTimeout(this.saveTimer);
    this.storage.set("spaces", this.spaces);
  }

  create(title: string): KsSpace {
    const s = emptySpace(title);
    this.spaces.push(s);
    this.flush();
    this.emit();
    return s;
  }

  add(space: KsSpace): void {
    this.spaces.push(space);
    this.flush();
    this.emit();
  }

  rename(id: string, title: string): void {
    const s = this.get(id);
    if (!s) return;
    s.title = title;
    this.save(s, { notify: true });
  }

  delete(id: string): void {
    this.spaces = this.spaces.filter((s) => s.id !== id);
    this.flush();
    this.emit();
  }

  /** Replace a space's content wholesale (used by undo/redo). */
  replace(space: KsSpace, data: KsSpace): void {
    // Remove optional fields the new data doesn't have (e.g. groups added after the snapshot).
    for (const key of Object.keys(space) as (keyof KsSpace)[]) if (!(key in data)) delete space[key];
    Object.assign(space, data, { id: space.id });
    this.save(space, { notify: true });
  }
}

export function isSpace(x: unknown): x is KsSpace {
  const s = x as KsSpace;
  return !!s && typeof s.id === "string" && Array.isArray(s.items) && Array.isArray(s.edges);
}

export interface ParseResult {
  space: KsSpace;
  /** Non-fatal problems that were fixed or skipped during import. */
  warnings: string[];
  /** The space id recorded in the file, if any (used to recognise a round-tripped space). */
  sourceId: string | null;
}

/**
 * Pull the JSON object out of text that may include a Markdown code fence or
 * chat text around it (common when the file was produced by an AI model).
 */
export function extractJson(text: string): unknown {
  const trimmed = text.trim().replace(/^\uFEFF/, "");
  try {
    return JSON.parse(trimmed);
  } catch {
    // Try every fenced block that starts on its own line (prefer ones containing "items").
    const blocks = [...trimmed.matchAll(/(?:^|\n)[ \t]*```(?:json)?[ \t]*\n([\s\S]*?)\n[ \t]*```/gi)].map((m) => m[1]);
    blocks.sort((a, b) => Number(b.includes('"items"')) - Number(a.includes('"items"')));
    let lastError: unknown = null;
    for (const block of [...blocks, trimmed.slice(trimmed.indexOf("{"), trimmed.lastIndexOf("}") + 1)]) {
      try {
        return JSON.parse(block);
      } catch (err) {
        lastError = err;
      }
    }
    throw new Error(`The file isn't valid JSON (${(lastError as Error)?.message ?? "no JSON found"}).`);
  }
}

/** Validate and tidy a space read from a JSON file. Throws on unusable input. */
/** A trimmed string, or "" for anything that isn't text. */
const optText = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

export function parseSpace(text: string, newId: string): ParseResult {
  const raw = extractJson(text) as Record<string, unknown> | null;
  const data = ((raw && typeof raw === "object" && "space" in raw ? raw.space : raw) ?? {}) as Record<string, unknown>;
  if (!Array.isArray(data.items)) throw new Error('The file needs an "items" array of concepts.');
  if (data.edges !== undefined && !Array.isArray(data.edges)) throw new Error('"edges" must be an array.');
  const warnings: string[] = [];

  const ids = new Set<string>();
  let missingPos = false;
  const items = (data.items as unknown[]).flatMap((it, n) => {
    const i = (it ?? {}) as Record<string, unknown>;
    const id = typeof i.id === "string" || typeof i.id === "number" ? String(i.id).trim() : "";
    if (!id) {
      warnings.push(`Concept #${n + 1} has no id and was skipped.`);
      return [];
    }
    if (ids.has(id)) {
      warnings.push(`Duplicate concept id "${id}" was skipped.`);
      return [];
    }
    ids.add(id);
    const x = Number(i.x), y = Number(i.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) missingPos = true;
    const label = String(i.label ?? i.name ?? i.title ?? "Untitled").trim() || "Untitled";
    const challenges = parseChallenges(i.challenges ?? i.questions, label, warnings);
    return [{
      id,
      label,
      notes: String(i.notes ?? i.description ?? ""),
      x: Number.isFinite(x) ? x : 0,
      y: Number.isFinite(y) ? y : 0,
      ...(/^(digression|enrichment|optional)$/i.test(String(i.kind ?? "")) ? { kind: "digression" as const } : {}),
      ...(i.group != null && String(i.group).trim() ? { group: String(i.group).trim() } : {}),
      ...(optText(i.placement ?? i.whyHere) ? { placement: optText(i.placement ?? i.whyHere) } : {}),
      ...(challenges.length ? { challenges } : {}),
    }];
  });
  if (items.length === 0) throw new Error("The file doesn't contain any concepts.");

  const seen = new Set<string>();
  const edges = ((data.edges as unknown[] | undefined) ?? []).flatMap((e) => {
    const x = (e ?? {}) as Record<string, unknown>;
    const from = x.from == null ? "" : String(x.from), to = x.to == null ? "" : String(x.to);
    if (!ids.has(from) || !ids.has(to)) {
      warnings.push(`Link ${from || "?"} → ${to || "?"} refers to a concept that doesn't exist and was skipped.`);
      return [];
    }
    if (from === to) {
      warnings.push(`Concept "${from}" can't be its own prerequisite; that link was skipped.`);
      return [];
    }
    const key = from + ">" + to;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ from, to }];
  });

  // A digression that a core concept depends on is essential: make it core.
  const byId = new Map(items.map((i) => [i.id, i]));
  for (let changed = true; changed; ) {
    changed = false;
    for (const e of edges) {
      const from = byId.get(e.from)!, to = byId.get(e.to)!;
      if (from.kind === "digression" && to.kind !== "digression") {
        delete from.kind;
        changed = true;
        warnings.push(`"${from.label}" was marked as a digression but "${to.label}" requires it, so it was made a core concept.`);
      }
    }
  }

  // Groups: accept declared groups, and create any that items refer to but weren't declared.
  const groups: KsGroup[] = [];
  const groupIds = new Set<string>();
  for (const g of Array.isArray(data.groups) ? (data.groups as unknown[]) : []) {
    const x = (g ?? {}) as Record<string, unknown>;
    const id = x.id == null ? "" : String(x.id).trim();
    if (!id || groupIds.has(id)) continue;
    groupIds.add(id);
    groups.push({
      id,
      label: String(x.label ?? x.name ?? id).trim() || id,
      ...(x.collapsed === true ? { collapsed: true } : {}),
      ...(optText(x.rationale) ? { rationale: optText(x.rationale) } : {}),
      ...(optText(x.placement ?? x.whyHere) ? { placement: optText(x.placement ?? x.whyHere) } : {}),
    });
  }
  for (const it of items) {
    if (it.group && !groupIds.has(it.group)) {
      groupIds.add(it.group);
      groups.push({ id: it.group, label: it.group });
      warnings.push(`Group "${it.group}" wasn't declared in "groups", so it was created with that name.`);
    }
  }

  // Glossary: { term, definition, aliases? }; duplicate terms (ignoring case) are skipped.
  const glossary: KsGlossaryEntry[] = [];
  const termKeys = new Set<string>();
  const glossaryIds = new Set<string>();
  for (const g of Array.isArray(data.glossary) ? (data.glossary as unknown[]) : []) {
    const x = (g ?? {}) as Record<string, unknown>;
    const term = String(x.term ?? x.name ?? "").trim();
    if (!term) continue;
    if (termKeys.has(term.toLowerCase())) {
      warnings.push(`Glossary term "${term}" appears more than once; only the first was kept.`);
      continue;
    }
    termKeys.add(term.toLowerCase());
    let id = typeof x.id === "string" && x.id.trim() ? x.id.trim() : uid("t");
    if (glossaryIds.has(id)) id = uid("t");
    glossaryIds.add(id);
    const aliases = Array.isArray(x.aliases) ? x.aliases.map(String).map((a) => a.trim()).filter(Boolean) : [];
    glossary.push({ id, term, definition: String(x.definition ?? ""), ...(aliases.length ? { aliases } : {}) });
  }

  const space: KsSpace = {
    id: newId,
    title: String(data.title ?? "Imported space").trim() || "Imported space",
    description: String(data.description ?? ""),
    items,
    edges,
    ...(groups.length ? { groups } : {}),
    ...(optText(data.rationale) ? { rationale: optText(data.rationale) } : {}),
    ...(glossary.length ? { glossary } : {}),
    ...(/^(tb|top-?bottom|vertical)$/i.test(String(data.orientation ?? "")) ? { orientation: "tb" as const } : {}),
    ...(/^(section|group|end|final)$/i.test(String(data.challengePlacement ?? ""))
      ? { challengePlacement: /^(section|group)$/i.test(String(data.challengePlacement)) ? ("section" as const) : ("end" as const) }
      : {}),
    sequence: Array.isArray(data.sequence) ? data.sequence.map(String).filter((id) => ids.has(id)) : [],
    updated: Date.now(),
  };
  const presentation = parsePresentation(data.presentation, warnings);
  if (presentation) space.presentation = presentation;
  const seq = normalizeSequence(space);
  if (seq.length !== items.length) {
    const inLoop = items.filter((i) => !seq.includes(i.id)).map((i) => `"${i.label}" (${i.id})`);
    throw new Error(`The prerequisite links form a loop. Check the links between: ${inLoop.join(", ")}.`);
  }
  if (space.sequence.length && space.sequence.length !== items.length) {
    warnings.push("The sequence didn't list every concept; missing ones were placed after their prerequisites.");
  }
  space.sequence = seq;
  const redundant = redundantEdges(space).length;
  if (redundant) warnings.push(`${redundant} link${redundant === 1 ? " is" : "s are"} implied by other paths (shown dashed).`);
  tidyGroups(space);
  if (missingPos) autoLayout(space, { size: (it) => nodeSize(it.label) });
  const sourceId = typeof data.id === "string" && data.id.trim() ? data.id.trim() : null;
  return { space, warnings, sourceId };
}
