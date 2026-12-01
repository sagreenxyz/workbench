import { uid, type ChallengeType, type KsChallenge, type KsChallengeOption, type KsItem, type KsSpace } from "./model";
import { extractJson } from "./store";
import type { GlossaryMatcher } from "./glossary";

/**
 * Challenges: questions attached to a concept that check a learner has mastered it.
 * This module reads them from JSON, checks them, and renders an interactive card that
 * Present mode and Practice mode both use.
 */

export const CHALLENGE_TYPES: { type: ChallengeType; label: string; short: string }[] = [
  { type: "mcq", label: "Multiple choice", short: "Multiple choice" },
  { type: "sata", label: "Select all that apply", short: "Select all" },
  { type: "case", label: "Case scenario", short: "Case" },
  { type: "recall", label: "Flashcard (recall)", short: "Flashcard" },
];
export const typeLabel = (t: ChallengeType) => CHALLENGE_TYPES.find((x) => x.type === t)?.label ?? t;

const TYPE_ALIASES: Record<string, ChallengeType> = {
  mcq: "mcq", "multiple-choice": "mcq", multiplechoice: "mcq", "multiple choice": "mcq", choice: "mcq", single: "mcq",
  sata: "sata", "select-all": "sata", "select all": "sata", "select-all-that-apply": "sata", "select all that apply": "sata", multiple: "sata", multi: "sata",
  case: "case", "case-scenario": "case", scenario: "case", "case study": "case", vignette: "case",
  recall: "recall", flashcard: "recall", card: "recall", "free-recall": "recall", "free recall": "recall",
};

const text = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");

/** Read a concept's challenges from imported JSON, fixing what can be fixed and noting the rest. */
export function parseChallenges(raw: unknown, label: string, warnings: string[]): KsChallenge[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) {
    warnings.push(`"${label}": "challenges" should be a list; it was skipped.`);
    return [];
  }
  const ids = new Set<string>();
  return raw.flatMap((r, n) => {
    const x = (r ?? {}) as Record<string, unknown>;
    const where = `"${label}", challenge ${n + 1}`;
    const prompt = text(x.prompt ?? x.question ?? x.front ?? x.stem);
    if (!prompt) {
      warnings.push(`${where} has no prompt and was skipped.`);
      return [];
    }
    // Options: strings or { text, correct, why }; correct answers may also be given as indexes.
    const correctIdx = new Set<number>(
      (Array.isArray(x.correct) ? x.correct : typeof x.correct === "number" ? [x.correct] : [])
        .map(Number).filter((i) => Number.isInteger(i)),
    );
    const options: KsChallengeOption[] = (Array.isArray(x.options ?? x.choices) ? ((x.options ?? x.choices) as unknown[]) : []).flatMap((o, i) => {
      const y = (typeof o === "string" ? { text: o } : (o ?? {})) as Record<string, unknown>;
      const t = text(y.text ?? y.label ?? y.option);
      if (!t) return [];
      const why = text(y.why ?? y.rationale ?? y.feedback);
      return [{ text: t, ...(y.correct === true || correctIdx.has(i) ? { correct: true } : {}), ...(why ? { why } : {}) }];
    });
    const nCorrect = options.filter((o) => o.correct).length;
    let type = TYPE_ALIASES[text(x.type ?? x.kind).toLowerCase()];
    if (!type) type = options.length ? (nCorrect > 1 ? "sata" : "mcq") : text(x.scenario ?? x.case) ? "case" : "recall";
    if (type === "mcq" && nCorrect > 1) {
      type = "sata";
      warnings.push(`${where} is multiple choice but has ${nCorrect} correct options, so it was made select-all-that-apply.`);
    }
    if ((type === "mcq" || type === "sata") && (options.length < 2 || nCorrect === 0)) {
      warnings.push(`${where} needs at least two options and a correct one; it was skipped.`);
      return [];
    }
    const answer = text(x.answer ?? x.back ?? x.modelAnswer ?? x.model_answer);
    if ((type === "case" || type === "recall") && !answer) {
      warnings.push(`${where} has no answer and was skipped.`);
      return [];
    }
    let id = text(x.id) || uid("c");
    if (ids.has(id)) id = uid("c");
    ids.add(id);
    const scenario = text(x.scenario ?? x.case ?? x.vignette);
    const explanation = text(x.explanation ?? x.rationale ?? x.teachingPoint);
    return [{
      id,
      type,
      ...(scenario ? { scenario } : {}),
      prompt,
      ...(type === "mcq" || type === "sata" ? { options } : {}),
      ...(answer && (type === "case" || type === "recall") ? { answer } : {}),
      ...(explanation ? { explanation } : {}),
    }];
  });
}

/** Problems that make a challenge unusable or weak, for the Design side panel. */
export function challengeIssues(c: KsChallenge): string[] {
  const out: string[] = [];
  if (!c.prompt.trim()) out.push("No question");
  if (c.type === "mcq" || c.type === "sata") {
    const opts = (c.options ?? []).filter((o) => o.text.trim());
    const n = opts.filter((o) => o.correct).length;
    if (opts.length < (c.type === "sata" ? 4 : 3)) out.push(c.type === "sata" ? "Fewer than 4 options" : "Fewer than 3 options");
    if (n === 0) out.push("No correct option");
    if (c.type === "mcq" && n > 1) out.push("More than one correct option");
  }
  if (c.type === "case" && !c.scenario?.trim()) out.push("No scenario");
  if ((c.type === "case" || c.type === "recall") && !c.answer?.trim()) out.push("No answer");
  return out;
}

/** A blank challenge of a type, for the editor. */
export function newChallenge(type: ChallengeType): KsChallenge {
  const base = { id: uid("c"), type, prompt: "" };
  if (type === "mcq") return { ...base, options: [{ text: "", correct: true }, { text: "" }, { text: "" }, { text: "" }] };
  if (type === "sata") return { ...base, options: [{ text: "", correct: true }, { text: "", correct: true }, { text: "" }, { text: "" }, { text: "" }] };
  if (type === "case") return { ...base, scenario: "", answer: "" };
  return { ...base, answer: "" };
}

/** Change a challenge's type, keeping what carries over. */
export function convertChallenge(c: KsChallenge, type: ChallengeType): KsChallenge {
  const fresh = newChallenge(type);
  const out: KsChallenge = { ...fresh, id: c.id, prompt: c.prompt, ...(c.explanation ? { explanation: c.explanation } : {}) };
  if (c.scenario) out.scenario = c.scenario;
  if ((type === "mcq" || type === "sata") && c.options?.length) {
    out.options = c.options.map((o) => ({ ...o }));
    if (type === "mcq") {
      let seen = false;
      for (const o of out.options) if (o.correct) { if (seen) delete o.correct; seen = true; }
    }
  }
  if ((type === "case" || type === "recall") && c.answer) out.answer = c.answer;
  if (type === "case" || type === "recall") delete out.options;
  return out;
}

/** Concepts in the space that have no challenges (digressions are optional and left out). */
export const itemsWithoutChallenges = (items: KsItem[]) => items.filter((i) => i.kind !== "digression" && !i.challenges?.length);

// ------------------------------------------------------------ interactive card

export interface ChallengeResult {
  /** Correct (mcq/sata) or "I got it" (case/recall). */
  correct: boolean;
  /** True when the learner rated themselves rather than being marked. */
  selfRated: boolean;
}

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", t?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (t !== undefined) e.textContent = t;
  return e;
};

const LETTERS = "ABCDEFGHIJ";

/**
 * Render a challenge the learner can answer. Choice questions are checked; case and recall
 * questions reveal the model answer and ask the learner to rate themselves.
 */
export function renderChallenge(
  c: KsChallenge,
  opts: {
    matcher?: GlossaryMatcher;
    seen?: Set<string>;
    onResult?: (r: ChallengeResult) => void;
    /** Called when feedback (verdict, answer, explanation) appears, with the feedback element. */
    onFeedback?: (feedback: HTMLElement) => void;
    idPrefix?: string;
  } = {},
): HTMLElement {
  const seen = opts.seen ?? new Set<string>();
  const rich = (tag: "p" | "div" | "span", cls: string, t: string) => {
    const e = h(tag, cls);
    if (opts.matcher) e.append(opts.matcher.annotate(t, seen));
    else e.textContent = t;
    return e;
  };
  const card = h("div", `ks-challenge ks-challenge-${c.type}`);
  card.dataset.challenge = c.id;
  card.append(h("span", "ks-challenge-type", typeLabel(c.type)));
  if (c.scenario?.trim()) card.append(rich("div", "ks-challenge-scenario", c.scenario));
  card.append(rich("p", "ks-challenge-prompt", c.prompt));
  const feedback = h("div", "ks-challenge-feedback");
  feedback.setAttribute("aria-live", "polite");
  const actions = h("div", "ks-challenge-actions");
  let done = false;
  const finish = (r: ChallengeResult) => {
    if (done) return;
    done = true;
    card.classList.add("answered", r.correct ? "right" : "wrong");
    opts.onResult?.(r);
  };
  const explain = () => {
    if (c.explanation?.trim()) {
      const ex = h("div", "ks-challenge-explanation");
      ex.append(h("span", "ks-why-label", "Why"), rich("p", "", c.explanation));
      feedback.append(ex);
    }
  };

  if (c.type === "mcq" || c.type === "sata") {
    const multi = c.type === "sata";
    const list = h("div", "ks-challenge-options");
    list.setAttribute("role", multi ? "group" : "radiogroup");
    const options = c.options ?? [];
    const chosen = new Set<number>();
    const buttons = options.map((o, i) => {
      const b = h("button", "ks-challenge-option");
      b.type = "button";
      b.setAttribute("role", multi ? "checkbox" : "radio");
      b.setAttribute("aria-checked", "false");
      // Options are plain text: an underlined glossary term inside a button would catch the click.
      b.append(h("span", "ks-challenge-letter", LETTERS[i] ?? String(i + 1)), h("span", "ks-challenge-text", o.text));
      b.addEventListener("click", () => {
        if (done) return;
        if (multi) {
          if (chosen.has(i)) chosen.delete(i);
          else chosen.add(i);
        } else {
          chosen.clear();
          chosen.add(i);
        }
        buttons.forEach((x, j) => {
          x.classList.toggle("chosen", chosen.has(j));
          x.setAttribute("aria-checked", String(chosen.has(j)));
        });
        check.disabled = chosen.size === 0;
      });
      list.append(b);
      return b;
    });
    if (multi && !/select all/i.test(c.prompt)) card.append(h("p", "ks-challenge-hint", "Select all that apply."));
    card.append(list);
    const check = h("button", "ks-challenge-btn primary", "Check answer");
    check.type = "button";
    check.disabled = true;
    check.addEventListener("click", () => {
      if (done || !chosen.size) return;
      const correct = options.every((o, i) => !!o.correct === chosen.has(i));
      buttons.forEach((b, i) => {
        const o = options[i];
        b.disabled = true;
        b.classList.add(o.correct ? "is-correct" : chosen.has(i) ? "is-wrong" : "is-other");
        if (o.why?.trim() && (o.correct || chosen.has(i) || multi)) b.append(h("span", "ks-challenge-why", o.why));
      });
      const right = options.filter((o) => o.correct).length;
      feedback.prepend(h("p", `ks-challenge-verdict ${correct ? "right" : "wrong"}`, correct
        ? "Correct."
        : multi
          ? `Not quite. There ${right === 1 ? "is 1 correct option" : `are ${right} correct options`}, marked in green (dashed if you missed it).`
          : "Not quite. The correct answer is marked in green."));
      explain();
      opts.onFeedback?.(feedback);
      // Keep keyboard focus inside the card (the button is going away).
      card.tabIndex = -1;
      if (card.contains(document.activeElement)) card.focus({ preventScroll: true });
      check.remove();
      finish({ correct, selfRated: false });
    });
    actions.append(check);
  } else {
    let typed: HTMLTextAreaElement | null = null;
    if (c.type === "case") {
      typed = h("textarea", "ks-challenge-input");
      typed.rows = 3;
      typed.placeholder = "Write or think through your answer first (optional)";
      typed.setAttribute("aria-label", "Your answer");
      card.append(typed);
    }
    const reveal = h("button", "ks-challenge-btn primary", c.type === "case" ? "Show model answer" : "Show answer");
    reveal.type = "button";
    reveal.addEventListener("click", () => {
      reveal.remove();
      if (typed) typed.readOnly = true;
      const ans = h("div", "ks-challenge-answer");
      ans.append(h("span", "ks-why-label", c.type === "case" ? "Model answer" : "Answer"), rich("p", "", c.answer ?? ""));
      feedback.append(ans);
      explain();
      const rate = h("div", "ks-challenge-rate");
      rate.append(h("span", "", "How did you do?"));
      const got = h("button", "ks-challenge-btn", "I got it");
      const not = h("button", "ks-challenge-btn", "Not yet");
      for (const [b, ok] of [[got, true], [not, false]] as const) {
        b.type = "button";
        b.addEventListener("click", () => {
          got.disabled = not.disabled = true;
          b.classList.add("chosen");
          finish({ correct: ok, selfRated: true });
        });
      }
      rate.append(got, not);
      feedback.append(rate);
      opts.onFeedback?.(feedback);
      got.focus({ preventScroll: true });
    });
    actions.append(reveal);
  }
  card.append(actions, feedback);
  return card;
}

/** Plain-text form of a challenge, for the AI outline. */
export function challengeText(c: KsChallenge): string[] {
  const out = [`${typeLabel(c.type)}${c.scenario ? `: ${c.scenario}` : ""}`, `Q: ${c.prompt}`];
  for (const [i, o] of (c.options ?? []).entries()) out.push(`${LETTERS[i]}. ${o.text}${o.correct ? " ✓" : ""}`);
  if (c.answer) out.push(`Answer: ${c.answer}`);
  if (c.explanation) out.push(`Why: ${c.explanation}`);
  return out.map((l) => l.replace(/\s*\n\s*/g, " "));
}

// ------------------------------------------------------------ AI generation

/** The rules every challenge writer (person or AI) should follow. Shared by the prompts. */
export const CHALLENGE_RULES = [
  "Each challenge tests the concept it's attached to, using what that concept and its prerequisites teach. Test understanding and clinical judgment (recognize, prioritize, act, evaluate), not trivia or wording from the notes.",
  'Types: "mcq" (multiple choice, 4 options, exactly one correct), "sata" (select all that apply, 5 or 6 options, 2 or more correct, never all), "case" (a short "scenario" plus a question and a model "answer" the learner compares with their own), "recall" (a flashcard: "prompt" on the front, "answer" on the back).',
  "Mix types across the map. For a concept with two challenges, use two different types, and prefer at least one mcq or sata so learners get marked feedback.",
  "Options are plausible to a learner who hasn't mastered the concept (common errors and misconceptions), similar in length and style, and never \"all of the above\" or \"none of the above\". Vary which position holds the correct option.",
  'Give every option a short "why" (why it is right or wrong) and every challenge a one- or two-sentence "explanation" with the teaching point.',
  "Scenarios are brief and realistic (age, setting, the key findings) and use the same terms as the notes. Don't add facts the question doesn't need.",
  "Be accurate and consistent with current mainstream references. Where practice varies by guideline or institution, don't make the variable detail the thing being tested.",
];

export const CHALLENGE_EXAMPLE = `{ "challenges": {
  "concept-id": [
    { "type": "mcq", "prompt": "…?", "options": [
        { "text": "…", "why": "…" },
        { "text": "…", "correct": true, "why": "…" },
        { "text": "…", "why": "…" },
        { "text": "…", "why": "…" } ],
      "explanation": "…" },
    { "type": "case", "scenario": "…", "prompt": "…?", "answer": "…", "explanation": "…" }
  ]
} }`;

/** A prompt asking any AI model to write challenges for this map's concepts. */
export function challengeBuildPrompt(space: KsSpace, opts: { perConcept: number; onlyMissing: boolean }): string {
  const byId = new Map(space.items.map((i) => [i.id, i]));
  const label = (id: string) => byId.get(id)?.label ?? id;
  const prereqs = new Map<string, string[]>();
  for (const e of space.edges) prereqs.set(e.to, [...(prereqs.get(e.to) ?? []), e.from]);
  const lines: string[] = [];
  const targets: string[] = [];
  space.sequence.forEach((id, n) => {
    const it = byId.get(id);
    if (!it) return;
    const wanted = !opts.onlyMissing || (!it.challenges?.length && it.kind !== "digression");
    if (wanted) targets.push(id);
    lines.push(`${n + 1}. ${it.label} (id: ${id})${it.kind === "digression" ? " · digression (optional enrichment)" : ""}${wanted ? "" : " · already has challenges, context only"}`);
    const pre = prereqs.get(id) ?? [];
    lines.push(`   Requires: ${pre.length ? pre.map(label).join(", ") : "nothing"}`);
    for (const l of it.notes.split("\n")) if (l.trim()) lines.push(`   ${l.trim()}`);
    lines.push("");
  });
  return [
    `Write practice challenges for a lesson titled "${space.title}". The lesson is below: every concept in teaching order, with its prerequisites and slide notes.`,
    space.description.trim() ? `\nAbout the lesson: ${space.description.trim()}` : "",
    "",
    `Write ${opts.perConcept} challenge${opts.perConcept === 1 ? "" : "s"} for each of these ${targets.length} concepts${opts.onlyMissing ? " (the others already have challenges)" : ""}: ${targets.map((id) => `${label(id)} (${id})`).join("; ")}.`,
    "",
    "Rules:",
    ...CHALLENGE_RULES.map((r) => `- ${r}`),
    "- Use each concept's id exactly as given.",
    "",
    "Return ONLY JSON in a single ```json code block, shaped like this:",
    CHALLENGE_EXAMPLE,
    "",
    "--- Lesson ---",
    "",
    ...lines,
  ].join("\n");
}

/**
 * Add challenges from an AI reply: { "challenges": { "<concept id>": [ … ] } }, or a list of
 * { "id" | "concept": "<concept id>", "challenges": [ … ] }. Existing challenges are kept.
 */
export function mergeChallenges(space: KsSpace, replyText: string): { added: number; concepts: number; warnings: string[] } {
  const raw = extractJson(replyText) as unknown;
  const warnings: string[] = [];
  const groups = new Map<string, unknown>();
  const root = (raw && typeof raw === "object" && !Array.isArray(raw) && "challenges" in (raw as object) ? (raw as { challenges: unknown }).challenges : raw) as unknown;
  if (Array.isArray(root)) {
    for (const g of root) {
      const x = (g ?? {}) as Record<string, unknown>;
      const id = text(x.id ?? x.concept ?? x.conceptId ?? x.item);
      if (id) groups.set(id, x.challenges ?? x.questions);
    }
  } else if (root && typeof root === "object") {
    for (const [k, v] of Object.entries(root as Record<string, unknown>)) groups.set(k, v);
  } else {
    throw new Error('expected an object like { "challenges": { "concept-id": [ … ] } }');
  }
  const byId = new Map(space.items.map((i) => [i.id, i]));
  const byLabel = new Map(space.items.map((i) => [i.label.toLowerCase(), i]));
  let added = 0, concepts = 0;
  for (const [key, list] of groups) {
    const item = byId.get(key) ?? byLabel.get(key.toLowerCase());
    if (!item) {
      warnings.push(`No concept has the id "${key}"; its challenges were skipped.`);
      continue;
    }
    const parsed = parseChallenges(list, item.label, warnings);
    const have = new Set((item.challenges ?? []).map((c) => c.prompt.trim().toLowerCase()));
    const ids = new Set((item.challenges ?? []).map((c) => c.id));
    const fresh = parsed.filter((c) => !have.has(c.prompt.trim().toLowerCase())).map((c) => (ids.has(c.id) ? { ...c, id: uid("c") } : c));
    if (fresh.length < parsed.length) warnings.push(`"${item.label}": ${parsed.length - fresh.length} challenge(s) repeated an existing question and were skipped.`);
    if (!fresh.length) continue;
    item.challenges = [...(item.challenges ?? []), ...fresh];
    added += fresh.length;
    concepts++;
  }
  return { added, concepts, warnings };
}
