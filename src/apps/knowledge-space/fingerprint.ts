import type { KsSpace } from "./model";

/**
 * A fingerprint of a space's content, ignoring layout and view state (positions, folding,
 * timestamps), so a library file can be compared with the copy the user already has.
 * It's a short hash, so the Library index built into the app stays small.
 */
export function contentKey(s: KsSpace): string {
  return hash(JSON.stringify({
    t: s.title,
    d: s.description,
    r: s.rationale ?? "",
    o: s.orientation ?? "lr",
    cp: s.challengePlacement ?? "concept",
    g: (s.groups ?? []).map(({ id, label, rationale, placement }) => [id, label, rationale ?? "", placement ?? ""]),
    i: s.items.map(({ id, label, notes, kind, group, placement, challenges }) => [id, label, notes, kind ?? "", group ?? "", placement ?? "", challenges ?? []]),
    e: s.edges.map((e) => [e.from, e.to]),
    q: s.sequence,
    l: (s.glossary ?? []).map(({ term, definition, aliases }) => [term, definition, aliases ?? []]),
    ...(s.presentation ? { p: canonical(s.presentation) } : {}),
  }));
}

/** The same value with object keys sorted, so key order (which import doesn't preserve) can't change the hash. */
function canonical(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(canonical);
  if (x && typeof x === "object") {
    return Object.fromEntries(Object.keys(x).sort().map((k) => [k, canonical((x as Record<string, unknown>)[k])]));
  }
  return x;
}

/** cyrb53-style 53-bit string hash, as 14 hex digits. Not cryptographic; collisions are negligible here. */
export function hash(text: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0").slice(-6) + (h1 >>> 0).toString(16).padStart(8, "0");
}
