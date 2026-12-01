/**
 * Glossary: terms with definitions, matched in concept notes.
 *
 * Matching rules:
 * - A term or alias matches as a whole word (not inside a longer word).
 * - Matching ignores case, except for single-word forms with two or more capital letters
 *   (abbreviations like "INR" or "vWF"), which must match exactly.
 * - Longer forms win: "prothrombin time" is matched before "prothrombin".
 */
import { uid, type KsGlossaryEntry, type KsSpace } from "./model";

interface Form {
  text: string;
  entry: KsGlossaryEntry;
  exact: boolean;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Single-word forms with two or more capitals (INR, vWF, GPIIb/IIIa) are matched case-sensitively. */
const isAbbrev = (s: string) => !/\s/.test(s) && (s.match(/[A-Z]/g)?.length ?? 0) >= 2;

export class GlossaryMatcher {
  private re: RegExp | null;
  private forms: Form[];

  constructor(glossary: KsGlossaryEntry[] = []) {
    this.forms = [];
    for (const entry of glossary) {
      for (const text of [entry.term, ...(entry.aliases ?? [])]) {
        const t = text.trim();
        if (t.length >= 2) this.forms.push({ text: t, entry, exact: isAbbrev(t) });
      }
    }
    this.forms.sort((a, b) => b.text.length - a.text.length);
    this.re = this.forms.length
      ? new RegExp(`(?<![\\p{L}\\p{N}])(${this.forms.map((f) => escapeRe(f.text)).join("|")})(?![\\p{L}\\p{N}])`, "giu")
      : null;
  }

  private formFor(match: string): Form | undefined {
    return this.forms.find((f) => (f.exact ? f.text === match : f.text.toLowerCase() === match.toLowerCase()));
  }

  /** All matches in a text: [start, end, entry]. */
  matches(text: string): { start: number; end: number; entry: KsGlossaryEntry }[] {
    if (!this.re) return [];
    const out: { start: number; end: number; entry: KsGlossaryEntry }[] = [];
    this.re.lastIndex = 0;
    for (const m of text.matchAll(this.re)) {
      const form = this.formFor(m[0]);
      if (form) out.push({ start: m.index!, end: m.index! + m[0].length, entry: form.entry });
    }
    return out;
  }

  /**
   * Build DOM for a text, wrapping glossary terms. `seen` limits highlighting to the first
   * mention of each entry (pass the same set for everything on one slide).
   */
  annotate(text: string, seen: Set<string>): DocumentFragment {
    const frag = document.createDocumentFragment();
    let pos = 0;
    for (const m of this.matches(text)) {
      if (seen.has(m.entry.id)) continue;
      seen.add(m.entry.id);
      if (m.start > pos) frag.append(text.slice(pos, m.start));
      const span = document.createElement("span");
      span.className = "ks-term";
      span.tabIndex = 0;
      span.dataset.term = m.entry.id;
      span.setAttribute("role", "button");
      span.setAttribute("aria-label", `${text.slice(m.start, m.end)}: show definition`);
      span.textContent = text.slice(m.start, m.end);
      frag.append(span);
      pos = m.end;
    }
    if (pos < text.length) frag.append(text.slice(pos));
    return frag;
  }

  /** Entry ids mentioned in a text. */
  idsIn(text: string): Set<string> {
    return new Set(this.matches(text).map((m) => m.entry.id));
  }
}

/** For each glossary entry, the concepts whose label or notes mention it. */
export function glossaryUsage(space: KsSpace): Map<string, string[]> {
  const matcher = new GlossaryMatcher(space.glossary);
  const usage = new Map((space.glossary ?? []).map((e) => [e.id, [] as string[]]));
  for (const it of space.items) {
    for (const id of matcher.idsIn(`${it.label}\n${it.notes}`)) usage.get(id)?.push(it.id);
  }
  return usage;
}

/** Problems worth flagging for an entry. */
export function entryIssues(space: KsSpace, entry: KsGlossaryEntry, usage: Map<string, string[]>): string[] {
  const issues: string[] = [];
  if (!entry.term.trim()) issues.push("No term");
  if (!entry.definition.trim()) issues.push("No definition");
  const key = entry.term.trim().toLowerCase();
  if (key && (space.glossary ?? []).some((e) => e !== entry && e.term.trim().toLowerCase() === key)) issues.push("Duplicate term");
  if (entry.term.trim() && !(usage.get(entry.id)?.length)) issues.push("Not used in any notes");
  return issues;
}

/**
 * Likely technical terms used in notes but not yet defined: abbreviations and
 * mixed-case tokens (INR, aPTT, VKORC1, GPIIb/IIIa).
 */
export function suggestTerms(space: KsSpace, limit = 30): { term: string; count: number; example: string }[] {
  const matcher = new GlossaryMatcher(space.glossary);
  const found = new Map<string, { count: number; example: string }>();
  const tokenRe = /(?<![\p{L}\p{N}])([\p{L}\p{N}][\p{L}\p{N}/-]*[\p{L}\p{N}])(?![\p{L}\p{N}])/gu;
  const common = new Set(["IV", "OK", "TV", "US", "UK", "AM", "PM", "II", "III", "IX", "VI", "VII", "VIII", "XI", "XII", "XIII"]);
  for (const it of space.items) {
    const text = `${it.label}\n${it.notes}`;
    const covered = matcher.matches(text);
    for (const m of text.matchAll(tokenRe)) {
      const tok = m[1];
      const start = m.index!;
      if (covered.some((c) => start >= c.start && start < c.end)) continue;
      const upper = tok.match(/[A-Z]/g)?.length ?? 0;
      const looksAbbrev = upper >= 2 || (upper >= 1 && /\d/.test(tok) && /[A-Za-z]/.test(tok)) || (/^[a-z]+[A-Z]/.test(tok));
      if (!looksAbbrev || /^\d/.test(tok) || /^[IVXL]+[a-z]?$/.test(tok) || common.has(tok) || tok.length > 24) continue;
      const line = text.split("\n").find((l) => l.includes(tok)) ?? "";
      const f = found.get(tok);
      if (f) f.count++;
      else found.set(tok, { count: 1, example: line.replace(/^[-*•]\s*/, "").trim().slice(0, 120) });
    }
  }
  return [...found.entries()]
    .map(([term, v]) => ({ term, ...v }))
    .sort((a, b) => b.count - a.count || a.term.localeCompare(b.term))
    .slice(0, limit);
}

/**
 * Parse pasted glossary text. Accepts a JSON array of { term, definition, aliases? }
 * (optionally in a code block or wrapped as { glossary: [...] }), or one entry per line:
 * "Term: definition", "Term - definition", "Term — definition" or "Term<TAB>definition".
 */
export function parseGlossaryText(text: string): { entries: Omit<KsGlossaryEntry, "id">[]; skipped: string[] } {
  const trimmed = text.trim();
  const tryJson = (s: string): unknown => {
    try {
      return JSON.parse(s);
    } catch {
      return undefined;
    }
  };
  const fence = /```(?:json)?\s*\n([\s\S]*?)\n\s*```/i.exec(trimmed);
  let data = tryJson(trimmed) ?? (fence ? tryJson(fence[1]) : undefined);
  if (data === undefined && trimmed.includes("[")) data = tryJson(trimmed.slice(trimmed.indexOf("["), trimmed.lastIndexOf("]") + 1));
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const d = data as Record<string, unknown>;
    data = d.glossary ?? (d.space as Record<string, unknown> | undefined)?.glossary;
  }
  const entries: Omit<KsGlossaryEntry, "id">[] = [];
  const skipped: string[] = [];
  if (Array.isArray(data)) {
    for (const x of data) {
      const r = (x ?? {}) as Record<string, unknown>;
      const term = String(r.term ?? r.name ?? "").trim();
      const definition = String(r.definition ?? r.meaning ?? "").trim();
      if (!term) {
        skipped.push(JSON.stringify(x).slice(0, 60));
        continue;
      }
      const aliases = Array.isArray(r.aliases) ? r.aliases.map(String).map((a) => a.trim()).filter(Boolean) : [];
      entries.push({ term, definition, ...(aliases.length ? { aliases } : {}) });
    }
    return { entries, skipped };
  }
  for (const raw of trimmed.split("\n")) {
    const line = raw.replace(/^[-*•]\s*/, "").trim();
    if (!line) continue;
    const m = /^(.+?)(?:\t|\s*:\s+|\s+[—–-]\s+)(.+)$/.exec(line);
    if (!m) {
      skipped.push(line.slice(0, 60));
      continue;
    }
    entries.push({ term: m[1].replace(/\*\*/g, "").trim(), definition: m[2].trim() });
  }
  return { entries, skipped };
}

/** Add or update entries by term (case-insensitive). Returns counts. */
export function mergeGlossary(space: KsSpace, incoming: Omit<KsGlossaryEntry, "id">[]): { added: number; updated: number } {
  const list = (space.glossary ??= []);
  let added = 0, updated = 0;
  for (const inc of incoming) {
    const existing = list.find((e) => e.term.trim().toLowerCase() === inc.term.trim().toLowerCase());
    if (existing) {
      if (inc.definition) existing.definition = inc.definition;
      if (inc.aliases?.length) existing.aliases = [...new Set([...(existing.aliases ?? []), ...inc.aliases])];
      updated++;
    } else {
      list.push({ id: uid("t"), term: inc.term.trim(), definition: inc.definition, ...(inc.aliases?.length ? { aliases: inc.aliases } : {}) });
      added++;
    }
  }
  return { added, updated };
}

/** Prompt asking an AI to define terms, returning JSON that Bulk add accepts. */
export function glossaryAIPrompt(space: KsSpace, terms: { term: string; example: string }[]): string {
  return [
    `I'm building a glossary for a lesson titled "${space.title}"${space.description ? ` (${space.description.trim()})` : ""}.`,
    "Define each term below for the intended learners: one or two plain sentences, accurate and consistent with current mainstream references. If an abbreviation, start with its expansion. If something varies by guideline or institution, say so briefly instead of inventing specifics.",
    "",
    "Return ONLY a JSON array in a single ```json code block, like:",
    '[{ "term": "INR", "definition": "International normalized ratio: ...", "aliases": [] }]',
    'Use "aliases" for other forms of the same term that appear in the text (an expansion, a plural); otherwise leave it empty.',
    "",
    "Terms, each with an example of how it's used:",
    ...terms.map((t) => `- ${t.term}: "${t.example}"`),
  ].join("\n");
}


/**
 * Prompt asking an AI model to build (or extend) the whole glossary from the map's text.
 * Its reply (a JSON array) pastes into Bulk add.
 */
export function glossaryBuildPrompt(space: KsSpace): string {
  const byId = new Map(space.items.map((i) => [i.id, i]));
  const flat = (t?: string) => (t ?? "").trim();
  const text: string[] = [];
  if (flat(space.description)) text.push(`Description: ${flat(space.description)}`, "");
  space.sequence.forEach((id, n) => {
    const it = byId.get(id);
    if (!it) return;
    text.push(`${n + 1}. ${it.label}`);
    for (const line of it.notes.split("\n")) if (line.trim()) text.push(`   ${line.trim()}`);
    text.push("");
  });
  const existing = (space.glossary ?? []).filter((g) => g.term.trim());
  return [
    `Build a glossary for a lesson titled "${space.title}". The lesson text is below: each concept's name and slide notes, in teaching order.`,
    "",
    "Find every term a learner might not already know: technical and scientific terms, abbreviations and acronyms, named tests, drugs, structures, processes, laws or people-named concepts. Skip everyday words and the concept names that are explained by their own slide unless they're jargon a learner would look up.",
    "",
    "Rules:",
    '- "term" must appear in the lesson text exactly as written (whole words). Matching ignores case, except for abbreviations with two or more capitals, which must match exactly.',
    '- Put other forms that also appear in the text in "aliases": an abbreviation for a spelled-out term (or the reverse), or a plural. One entry per idea: don\'t make separate entries for "aPTT" and "activated partial thromboplastin time".',
    "- Definitions: one or two plain sentences for the intended learners, accurate and consistent with current mainstream references. Start an abbreviation's definition with its expansion. If something varies by guideline or institution, say so briefly instead of inventing specifics.",
    existing.length
      ? `- These terms are already in the glossary. Don't repeat them unless the definition is wrong or missing; if you correct one, use exactly the same term: ${existing.map((g) => g.term).join(", ")}.`
      : "- The glossary is empty, so build it from scratch.",
    "",
    "Return ONLY a JSON array in a single ```json code block, sorted alphabetically, like:",
    '[{ "term": "International normalized ratio", "definition": "A standardized way of reporting the prothrombin time so results compare across labs.", "aliases": ["INR"] }]',
    "",
    "Before you answer, check that every term or one of its aliases appears word-for-word in the text below.",
    "",
    "--- Lesson text ---",
    "",
    ...text,
  ].join("\n");
}
