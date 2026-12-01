import { closeDown, isDigression, outerFringe, Relations, type KsItem, type KsSpace } from "./model";
import { GlossaryMatcher } from "./glossary";
import { renderChallenge } from "./challenges";
import { renderNotes } from "./presenter";

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
};

export interface PracticeHost {
  readonly space: KsSpace;
  /** The learner's knowledge state (shared with Explore mode). */
  getMastered(): Set<string>;
  setMastered(ids: Set<string>): void;
  /** Ids of challenges answered correctly (kept per browser). */
  getCorrect(): Set<string>;
  setCorrect(ids: Set<string>): void;
  /** The view's state changed; refresh the side panel. */
  changed(): void;
}

type View =
  | { kind: "learn"; itemId: string; challengeId: string | null }
  | { kind: "placement"; itemId: string; challengeId: string; asked: number }
  | { kind: "placement-done"; mastered: number; asked: number }
  | { kind: "done" };

/**
 * Practice mode: the learner answers challenges for concepts they're ready to learn (the
 * outer fringe of their knowledge state). A concept is mastered once every one of its
 * challenges has been answered correctly, which unlocks the concepts that build on it.
 * A placement check finds a starting state quickly by testing concepts in the middle of
 * the structure and inferring the rest from the prerequisites.
 */
export class PracticeView {
  readonly el: HTMLDivElement;
  private body: HTMLDivElement;
  private view: View | null = null;
  /** Concepts skipped this session (no challenges, or "skip for now"). */
  private skipped = new Set<string>();
  private lastItem: string | null = null;
  private answered = false;
  /** Placement: concepts known to be mastered (true) or not (false). */
  private known = new Map<string, boolean>();
  /** This session's results, for the side panel. */
  session = { right: 0, wrong: 0 };

  constructor(private host: PracticeHost) {
    this.el = h("div", "ks-practice");
    this.el.setAttribute("aria-label", "Practice");
    this.body = h("div", "ks-practice-body");
    this.el.append(this.body);
  }

  get placing(): boolean {
    return this.view?.kind === "placement";
  }

  /** Called when the mode opens or the space changes. Keeps the current question if it's still valid. */
  render(): void {
    const v = this.view;
    const s = this.host.space;
    const valid = v && (v.kind === "done" || v.kind === "placement-done" || s.items.some((i) => i.id === v.itemId));
    if (!valid || (v.kind === "learn" && this.host.getMastered().has(v.itemId) && !this.answered)) this.next();
    else this.draw();
  }

  // ------------------------------------------------------------ choosing what to ask

  /** Move on to the next concept the learner is ready for. */
  next(): void {
    this.answered = false;
    if (this.view?.kind === "learn") this.lastItem = this.view.itemId;
    const s = this.host.space;
    const mastered = this.host.getMastered();
    const order = new Map(s.sequence.map((id, i) => [id, i]));
    const ready = outerFringe(s, mastered)
      .map((id) => s.items.find((i) => i.id === id)!)
      .filter((it) => !this.skipped.has(it.id))
      .sort((a, b) => Number(isDigression(a)) - Number(isDigression(b)) || (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    const coreLeft = ready.some((i) => !isDigression(i));
    const pool = coreLeft ? ready.filter((i) => !isDigression(i)) : ready;
    // Interleave: don't ask about the same concept twice in a row when there's a choice.
    const pick = pool.find((i) => i.id !== this.lastItem) ?? pool[0];
    if (!pick) {
      if (this.skipped.size && outerFringe(s, mastered).length) {
        this.skipped.clear();
        return this.next();
      }
      this.view = { kind: "done" };
    } else {
      this.view = { kind: "learn", itemId: pick.id, challengeId: this.challengeFor(pick)?.id ?? null };
    }
    this.draw();
    this.host.changed();
  }

  /** The first of a concept's challenges not yet answered correctly. */
  private challengeFor(it: KsItem) {
    const correct = this.host.getCorrect();
    return it.challenges?.find((c) => !correct.has(c.id)) ?? it.challenges?.[0];
  }

  /** Start a placement check: find the learner's knowledge state with as few questions as possible. */
  startPlacement(): void {
    this.known = new Map();
    this.answered = false;
    this.placementStep(0);
  }

  private placementStep(asked: number): void {
    const s = this.host.space;
    const rel = new Relations(s);
    const core = s.items.filter((i) => !isDigression(i));
    const open = new Set(core.filter((i) => !this.known.has(i.id)).map((i) => i.id));
    const order = new Map(s.sequence.map((id, i) => [id, i]));
    // Ask about the concept whose answer settles the most others either way.
    let best: KsItem | null = null, bestScore = -1;
    for (const it of core) {
      if (!open.has(it.id) || !it.challenges?.length) continue;
      const up = [...rel.ancestors(it.id)].filter((a) => open.has(a)).length;
      const down = [...rel.descendants(it.id)].filter((d) => open.has(d)).length;
      const score = Math.min(up, down) * 1000 + up + down;
      if (score > bestScore || (score === bestScore && best && (order.get(it.id) ?? 0) < (order.get(best.id) ?? 0))) {
        best = it;
        bestScore = score;
      }
    }
    if (!best) {
      const yes = [...this.known].filter(([, v]) => v).map(([id]) => id);
      const state = closeDown(s, yes);
      this.host.setMastered(state);
      this.view = { kind: "placement-done", mastered: [...state].filter((id) => !isDigression(s.items.find((i) => i.id === id))).length, asked };
    } else {
      const c = best.challenges!.find((x) => x.type === "mcq" || x.type === "sata") ?? best.challenges![0];
      this.view = { kind: "placement", itemId: best.id, challengeId: c.id, asked: asked + 1 };
    }
    this.draw();
    this.host.changed();
  }

  private placementAnswer(itemId: string, correct: boolean): void {
    const rel = new Relations(this.host.space);
    const ids = correct ? [itemId, ...rel.ancestors(itemId)] : [itemId, ...rel.descendants(itemId)];
    for (const id of ids) if (!this.known.has(id)) this.known.set(id, correct);
  }

  stopPlacement(): void {
    this.view = null;
    this.next();
  }

  // ------------------------------------------------------------ drawing

  private draw(): void {
    const v = this.view;
    const s = this.host.space;
    const matcher = new GlossaryMatcher(s.glossary);
    const box = h("div", "ks-practice-card");
    if (!v) return;
    if (v.kind === "done") {
      const core = s.items.filter((i) => !isDigression(i));
      const mastered = this.host.getMastered();
      const all = core.length > 0 && core.every((i) => mastered.has(i.id));
      box.append(h("p", "ks-kicker", "Practice"), h("h2", "", all ? "Goal reached" : "Nothing left to practice"));
      box.append(h("p", "ks-lede", all
        ? `Every core concept is mastered${s.items.some(isDigression) ? ", and there are no digressions left that are ready" : ""}. Retest to practice the challenges again.`
        : "There are no more concepts you're ready for. Some concepts may not have challenges yet."));
      const row = h("div", "ks-row");
      const again = h("button", "wb-button primary", "Retest from the start");
      again.addEventListener("click", () => this.resetProgress());
      row.append(again);
      box.append(row);
    } else if (v.kind === "placement-done") {
      const core = s.items.filter((i) => !isDigression(i)).length;
      box.append(h("p", "ks-kicker", "Placement check"), h("h2", "", "Your starting point"));
      box.append(h("p", "ks-lede", `${v.asked} question${v.asked === 1 ? "" : "s"} placed you at ${v.mastered} of ${core} core concepts mastered. The map shows your state; practice continues from the concepts you're ready for.`));
      const go = h("button", "wb-button primary", "Start practicing");
      go.addEventListener("click", () => this.stopPlacement());
      box.append(go);
    } else {
      const it = s.items.find((i) => i.id === v.itemId)!;
      const placing = v.kind === "placement";
      const rel = new Relations(s);
      const section = s.groups?.find((g) => g.id === it.group)?.label;
      box.append(h("p", "ks-kicker", placing
        ? `Placement check · question ${v.asked}`
        : `${isDigression(it) ? "Optional digression" : "Ready to learn"}${section ? ` · ${section}` : ""}`));
      box.append(h("h2", "", it.label));
      const pre = rel.prereqs.get(it.id) ?? [];
      if (!placing && pre.length) {
        const b = h("div", "ks-builds");
        b.append(h("span", "ks-builds-label", "Builds on"));
        for (const p of pre) b.append(h("span", "ks-chip ks-chip-mastered", s.items.find((i) => i.id === p)?.label ?? p));
        box.append(b);
      }
      const notes = h("details", "ks-practice-notes");
      notes.append(h("summary", "", placing ? "Show the notes (counts as a guess)" : "Review the notes"), renderNotes(it.notes || "No notes.", matcher));
      const c = v.challengeId ? it.challenges?.find((x) => x.id === v.challengeId) : undefined;
      if (!c) {
        box.append(h("p", "ks-lede", "This concept has no challenges yet, so it can't be checked here."));
        notes.open = true;
        box.append(notes);
        const row = h("div", "ks-row");
        const know = h("button", "wb-button primary", "I know this: mark mastered");
        know.addEventListener("click", () => this.master(it.id));
        const skip = h("button", "wb-button", "Skip for now");
        skip.addEventListener("click", () => {
          this.skipped.add(it.id);
          this.next();
        });
        row.append(know, skip);
        box.append(row);
      } else {
        const total = it.challenges!.length;
        const correct = this.host.getCorrect();
        if (!placing && total > 1) {
          const done = it.challenges!.filter((x) => correct.has(x.id)).length;
          box.append(h("p", "ks-practice-count", `Challenge ${it.challenges!.indexOf(c) + 1} of ${total} · ${done} answered correctly so far`));
        }
        if (!placing) box.append(notes);
        const after = h("div", "ks-practice-after");
        const card = renderChallenge(c, {
          matcher,
          onResult: (r) => {
            this.answered = true;
            if (r.correct) this.session.right++;
            else this.session.wrong++;
            const now = new Set(this.host.getCorrect());
            if (r.correct) now.add(c.id);
            this.host.setCorrect(now);
            if (placing) {
              this.placementAnswer(it.id, r.correct);
              const nextBtn = h("button", "wb-button primary", "Next question");
              nextBtn.addEventListener("click", () => this.placementStep(v.asked));
              after.append(nextBtn);
              nextBtn.focus({ preventScroll: true });
            } else {
              const allRight = it.challenges!.every((x) => now.has(x.id));
              if (allRight) {
                const before = new Set(this.host.getMastered());
                this.host.setMastered(closeDown(s, [...before, it.id]));
                const unlocked = outerFringe(s, this.host.getMastered()).filter((id) => !outerFringe(s, before).includes(id));
                const msg = h("p", "ks-practice-mastered", `Mastered: ${it.label}.`);
                if (unlocked.length) msg.append(` Unlocked: ${unlocked.map((id) => s.items.find((i) => i.id === id)?.label ?? id).join(", ")}.`);
                after.append(msg);
              } else if (!r.correct) {
                after.append(h("p", "ks-help", "Review the notes above; this concept will come back after you try others."));
                notes.open = true;
              }
              const nextBtn = h("button", "wb-button primary", "Next");
              nextBtn.addEventListener("click", () => this.next());
              after.append(nextBtn);
              nextBtn.focus({ preventScroll: true });
            }
            this.host.changed();
          },
        });
        box.append(card, after);
        if (!placing) {
          const skip = h("button", "ks-link-btn ks-practice-skip", "Skip this concept for now");
          skip.addEventListener("click", () => {
            this.skipped.add(it.id);
            this.next();
          });
          box.append(skip);
        }
      }
    }
    this.body.replaceChildren(box);
    this.body.scrollTop = 0;
  }

  private master(id: string): void {
    this.host.setMastered(closeDown(this.host.space, [...this.host.getMastered(), id]));
    this.next();
  }

  /** Forget the learner's progress in this space and start again. */
  resetProgress(): void {
    this.host.setMastered(new Set());
    this.host.setCorrect(new Set());
    this.skipped.clear();
    this.session = { right: 0, wrong: 0 };
    this.view = null;
    this.next();
  }
}
