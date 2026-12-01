import { icons, iconEl } from "../../shell/icons";
import { uid, type KsGlossaryEntry, type KsSpace } from "./model";
import { entryIssues, glossaryUsage } from "./glossary";

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
};

export interface GlossaryHost {
  readonly space: KsSpace;
  /** Called once at the start of each editing session (for undo). */
  beginEdit(): void;
  /** Save after an edit; `panel` refreshes the side panel's counts. */
  changed(panel?: boolean): void;
  selectConcept(id: string): void;
}

/** Table editor for a space's glossary (Glossary mode's main area). */
export class GlossaryView {
  readonly el: HTMLDivElement;
  private body: HTMLDivElement;
  private searchInput: HTMLInputElement;
  private countEl: HTMLSpanElement;
  private search = "";
  private editing = false;

  constructor(private host: GlossaryHost) {
    this.el = h("div", "ks-gloss");
    const bar = h("div", "ks-gloss-bar");
    this.searchInput = h("input", "wb-input ks-gloss-search");
    this.searchInput.type = "search";
    this.searchInput.placeholder = "Filter terms and definitions";
    this.searchInput.setAttribute("aria-label", "Filter glossary");
    this.searchInput.addEventListener("input", () => {
      this.search = this.searchInput.value.trim().toLowerCase();
      this.render();
    });
    this.countEl = h("span", "ks-gloss-count");
    const add = h("button", "wb-button primary", "Add term");
    add.addEventListener("click", () => this.addEntry());
    bar.append(this.searchInput, this.countEl, add);
    this.body = h("div", "ks-gloss-body");
    this.el.append(bar, this.body);
  }

  /** Add a new entry (optionally pre-filled) and focus it. */
  addEntry(term = "", definition = ""): void {
    this.host.beginEdit();
    const entry: KsGlossaryEntry = { id: uid("t"), term, definition };
    (this.host.space.glossary ??= []).unshift(entry);
    this.search = "";
    this.searchInput.value = "";
    this.host.changed(true);
    this.render();
    this.focusEntry(entry.id, term ? "definition" : "term");
  }

  focusEntry(id: string, field: "term" | "definition" = "definition"): void {
    const row = this.body.querySelector<HTMLElement>(`[data-entry="${id}"]`);
    if (!row) {
      // It may be filtered out: clear the filter and retry.
      if (this.search) {
        this.search = "";
        this.searchInput.value = "";
        this.render();
        return this.focusEntry(id, field);
      }
      return;
    }
    row.scrollIntoView({ block: "nearest" });
    row.classList.add("flash");
    setTimeout(() => row.classList.remove("flash"), 900);
    row.querySelector<HTMLElement>(field === "term" ? ".ks-gloss-term" : ".ks-gloss-def")?.focus();
  }

  render(): void {
    const space = this.host.space;
    const list = space.glossary ?? [];
    const shown = list
      .filter((e) => !this.search || `${e.term} ${(e.aliases ?? []).join(" ")} ${e.definition}`.toLowerCase().includes(this.search))
      .sort((a, b) => (a.term ? 0 : -1) - (b.term ? 0 : -1) || a.term.localeCompare(b.term, undefined, { sensitivity: "base" }));
    this.countEl.textContent = this.search ? `${shown.length} of ${list.length}` : `${list.length} term${list.length === 1 ? "" : "s"}`;
    this.body.replaceChildren();
    if (!list.length) {
      const empty = h("div", "ks-gloss-empty");
      empty.append(
        h("p", "", "No glossary yet."),
        h("p", "ks-help", "Add terms here, accept suggestions in the side panel, or select a word in a concept's notes (Design mode) and choose Define selected text. In Present mode, defined terms in notes show their definition on hover."),
      );
      this.body.append(empty);
      return;
    }
    const head = h("div", "ks-gloss-row ks-gloss-head");
    head.append(h("span", "", "Term"), h("span", "", "Also matches"), h("span", "", "Definition"), h("span", "", "Used in"), h("span", "", ""));
    this.body.append(head);
    for (const e of shown) this.body.append(this.row(e));
    if (!shown.length) this.body.append(h("p", "ks-help ks-gloss-nomatch", "No terms match the filter."));
  }

  private row(entry: KsGlossaryEntry): HTMLElement {
    const space = this.host.space;
    const row = h("div", "ks-gloss-row");
    row.dataset.entry = entry.id;

    const term = h("input", "wb-input ks-gloss-term");
    term.value = entry.term;
    term.placeholder = "Term";
    term.setAttribute("aria-label", "Term");
    const aliases = h("input", "wb-input ks-gloss-alias");
    aliases.value = (entry.aliases ?? []).join(", ");
    aliases.placeholder = "e.g. abbreviation, plural";
    aliases.setAttribute("aria-label", "Also matches (comma-separated)");
    const def = h("textarea", "wb-input ks-gloss-def");
    def.value = entry.definition;
    def.rows = 2;
    def.placeholder = "Definition shown on hover in Present mode";
    def.setAttribute("aria-label", "Definition");
    const autosize = () => {
      def.style.height = "auto";
      def.style.height = `${Math.min(220, def.scrollHeight + 2)}px`;
    };
    requestAnimationFrame(autosize);

    const used = h("div", "ks-gloss-used");
    const issues = h("div", "ks-gloss-issues");
    const refreshMeta = () => {
      const u = glossaryUsage(space);
      const ids = u.get(entry.id) ?? [];
      used.replaceChildren();
      if (ids.length) {
        for (const id of ids.slice(0, 3)) {
          const it = space.items.find((i) => i.id === id);
          const b = h("button", "ks-chip ks-gloss-chip", it?.label ?? id);
          b.title = "Show this concept";
          b.addEventListener("click", () => this.host.selectConcept(id));
          used.append(b);
        }
        if (ids.length > 3) used.append(h("span", "ks-help", `+${ids.length - 3} more`));
      } else {
        used.append(h("span", "ks-help", "—"));
      }
      issues.replaceChildren(...entryIssues(space, entry, u).map((i) => h("span", "ks-gloss-issue" + (i === "Not used in any notes" ? " minor" : ""), i)));
    };
    refreshMeta();

    const startEdit = () => {
      if (!this.editing) {
        this.host.beginEdit();
        this.editing = true;
      }
    };
    for (const input of [term, aliases, def]) {
      input.addEventListener("focus", () => (this.editing = false));
      input.addEventListener("blur", () => (this.editing = false));
    }
    term.addEventListener("input", () => {
      startEdit();
      entry.term = term.value;
      refreshMeta();
      this.host.changed(true);
    });
    aliases.addEventListener("input", () => {
      startEdit();
      const list = aliases.value.split(",").map((a) => a.trim()).filter(Boolean);
      if (list.length) entry.aliases = list;
      else delete entry.aliases;
      refreshMeta();
      this.host.changed(true);
    });
    def.addEventListener("input", () => {
      startEdit();
      entry.definition = def.value;
      autosize();
      refreshMeta();
      this.host.changed(true);
    });

    const del = h("button", "wb-icon-btn ks-gloss-del");
    del.title = "Delete term";
    del.setAttribute("aria-label", `Delete ${entry.term || "term"}`);
    del.append(iconEl(icons.trash));
    del.addEventListener("click", () => {
      this.host.beginEdit();
      space.glossary = (space.glossary ?? []).filter((e) => e !== entry);
      this.host.changed(true);
      this.render();
    });

    const termCell = h("div", "ks-gloss-termcell");
    termCell.append(term, issues);
    row.append(termCell, aliases, def, used, del);
    return row;
  }
}
