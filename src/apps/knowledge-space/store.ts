import type { ScopedStorage } from "../../shell/types";
import { emptySpace, normalizeSequence, type KsSpace } from "./model";
import { sampleSpace } from "./sample";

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
    Object.assign(space, data, { id: space.id });
    this.save(space, { notify: true });
  }
}

export function isSpace(x: unknown): x is KsSpace {
  const s = x as KsSpace;
  return !!s && typeof s.id === "string" && Array.isArray(s.items) && Array.isArray(s.edges);
}

/** Validate and tidy a space read from a JSON file. Throws on unusable input. */
export function parseSpace(json: string, newId: string): KsSpace {
  const raw = JSON.parse(json);
  const data = raw?.space ?? raw;
  if (!isSpace({ ...data, id: "x" })) throw new Error("This file doesn't contain a knowledge space.");
  const ids = new Set<string>();
  const items = (data.items as unknown[]).flatMap((it) => {
    const i = it as Record<string, unknown>;
    if (typeof i.id !== "string" || ids.has(i.id)) return [];
    ids.add(i.id);
    return [{
      id: i.id,
      label: String(i.label ?? "Untitled"),
      notes: String(i.notes ?? ""),
      x: Number(i.x) || 0,
      y: Number(i.y) || 0,
    }];
  });
  const edges = (data.edges as unknown[]).flatMap((e) => {
    const x = e as Record<string, unknown>;
    return typeof x.from === "string" && typeof x.to === "string" && ids.has(x.from) && ids.has(x.to) && x.from !== x.to
      ? [{ from: x.from, to: x.to }]
      : [];
  });
  const space: KsSpace = {
    id: newId,
    title: String(data.title ?? "Imported space"),
    description: String(data.description ?? ""),
    items,
    edges,
    sequence: Array.isArray(data.sequence) ? data.sequence.filter((id: unknown) => typeof id === "string" && ids.has(id)) : [],
    updated: Date.now(),
  };
  const seq = normalizeSequence(space);
  if (seq.length !== items.length) throw new Error("The prerequisite links in this file contain a loop.");
  space.sequence = seq;
  return space;
}
