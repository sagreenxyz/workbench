import type { DialogOptions, PromptOptions, QuickPickOptions } from "./types";

/**
 * Modal UI owned by the shell: quick pick (command palette), dialogs, prompts, toasts.
 * Only one modal is open at a time; opening a new one cancels the previous one.
 */
export class Overlays {
  private host: HTMLElement;
  private toastHost: HTMLElement;
  private closeCurrent: (() => void) | null = null;
  private restoreFocus: HTMLElement | null = null;

  constructor(root: HTMLElement) {
    this.host = document.createElement("div");
    this.host.className = "wb-overlay";
    this.host.hidden = true;
    this.host.addEventListener("mousedown", (e) => {
      if (e.target === this.host) this.closeCurrent?.();
    });
    this.toastHost = document.createElement("div");
    this.toastHost.className = "wb-toasts";
    this.toastHost.setAttribute("role", "status");
    root.append(this.host, this.toastHost);
  }

  get isOpen(): boolean {
    return !this.host.hidden;
  }

  private open(box: HTMLElement, onCancel: () => void, position: "top" | "center"): void {
    this.closeCurrent?.();
    this.restoreFocus = document.activeElement as HTMLElement | null;
    this.host.replaceChildren(box);
    this.host.dataset.position = position;
    this.host.hidden = false;
    this.closeCurrent = onCancel;
  }

  private close(): void {
    this.host.hidden = true;
    this.host.replaceChildren();
    this.closeCurrent = null;
    const target = this.restoreFocus;
    this.restoreFocus = null;
    if (target && document.contains(target)) target.focus();
  }

  quickPick<T>(options: QuickPickOptions<T>): Promise<T | null> {
    return new Promise((resolve) => {
      const box = document.createElement("div");
      box.className = "wb-quickpick";
      box.setAttribute("role", "dialog");
      const input = document.createElement("input");
      input.className = "wb-input";
      input.placeholder = options.placeholder ?? "";
      input.setAttribute("aria-label", options.placeholder ?? "Search");
      input.spellcheck = false;
      const list = document.createElement("ul");
      list.className = "wb-quickpick-list";
      list.setAttribute("role", "listbox");
      box.append(input, list);

      let filtered = options.items;
      let selected = 0;
      let done = false;

      const finish = (value: T | null) => {
        if (done) return;
        done = true;
        this.close();
        resolve(value);
      };

      const render = () => {
        list.replaceChildren();
        if (filtered.length === 0) {
          const li = document.createElement("li");
          li.className = "wb-quickpick-empty";
          li.textContent = "No matching results";
          list.append(li);
          return;
        }
        filtered.forEach((item, i) => {
          const li = document.createElement("li");
          li.className = "wb-quickpick-item" + (i === selected ? " selected" : "");
          li.setAttribute("role", "option");
          li.setAttribute("aria-selected", String(i === selected));
          const label = document.createElement("span");
          label.className = "label";
          label.textContent = item.label;
          li.append(label);
          if (item.description) {
            const desc = document.createElement("span");
            desc.className = "description";
            desc.textContent = item.description;
            li.append(desc);
          }
          if (item.detail) {
            const detail = document.createElement("kbd");
            detail.textContent = item.detail;
            li.append(detail);
          }
          li.addEventListener("mousedown", (e) => {
            e.preventDefault();
            finish(item.value);
          });
          li.addEventListener("mousemove", () => {
            if (selected !== i) {
              selected = i;
              render();
            }
          });
          list.append(li);
        });
        list.children[selected]?.scrollIntoView({ block: "nearest" });
      };

      input.addEventListener("input", () => {
        filtered = filterItems(options.items, input.value);
        selected = 0;
        render();
      });
      input.addEventListener("keydown", (e) => {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          if (filtered.length) selected = (selected + 1) % filtered.length;
          render();
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          if (filtered.length) selected = (selected - 1 + filtered.length) % filtered.length;
          render();
        } else if (e.key === "Enter") {
          e.preventDefault();
          const item = filtered[selected];
          if (item) finish(item.value);
        } else if (e.key === "Escape") {
          e.preventDefault();
          finish(null);
        }
      });

      this.open(box, () => finish(null), "top");
      render();
      input.focus();
    });
  }

  dialog(options: DialogOptions): Promise<string | null> {
    return new Promise((resolve) => {
      const box = document.createElement("div");
      box.className = "wb-dialog";
      box.setAttribute("role", "alertdialog");
      box.setAttribute("aria-modal", "true");
      const title = document.createElement("h2");
      title.textContent = options.title;
      box.append(title);
      if (options.message) {
        const msg = document.createElement("p");
        msg.textContent = options.message;
        box.append(msg);
      }
      const buttons = document.createElement("div");
      buttons.className = "wb-dialog-buttons";
      let done = false;
      const finish = (value: string | null) => {
        if (done) return;
        done = true;
        this.close();
        resolve(value);
      };
      let primary: HTMLButtonElement | null = null;
      for (const b of options.buttons) {
        const btn = document.createElement("button");
        btn.className = "wb-button" + (b.primary ? " primary" : "");
        btn.textContent = b.label;
        btn.addEventListener("click", () => finish(b.id));
        if (b.primary) primary = btn;
        buttons.append(btn);
      }
      box.append(buttons);
      box.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          finish(null);
        }
      });
      this.open(box, () => finish(null), "center");
      (primary ?? (buttons.firstElementChild as HTMLButtonElement | null))?.focus();
    });
  }

  prompt(options: PromptOptions): Promise<string | null> {
    return new Promise((resolve) => {
      const box = document.createElement("form");
      box.className = "wb-dialog";
      box.setAttribute("role", "dialog");
      box.setAttribute("aria-modal", "true");
      const title = document.createElement("h2");
      title.textContent = options.title;
      const input = document.createElement("input");
      input.className = "wb-input";
      input.value = options.value ?? "";
      input.placeholder = options.placeholder ?? "";
      input.setAttribute("aria-label", options.title);
      input.spellcheck = false;
      const error = document.createElement("div");
      error.className = "wb-input-error";
      const buttons = document.createElement("div");
      buttons.className = "wb-dialog-buttons";
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "wb-button";
      cancel.textContent = "Cancel";
      const ok = document.createElement("button");
      ok.type = "submit";
      ok.className = "wb-button primary";
      ok.textContent = "OK";
      buttons.append(cancel, ok);
      box.append(title, input, error, buttons);

      let done = false;
      const finish = (value: string | null) => {
        if (done) return;
        done = true;
        this.close();
        resolve(value);
      };
      const check = () => {
        const msg = options.validate?.(input.value) ?? null;
        error.textContent = msg ?? "";
        ok.disabled = msg !== null;
        return msg === null;
      };
      input.addEventListener("input", check);
      box.addEventListener("submit", (e) => {
        e.preventDefault();
        if (check()) finish(input.value);
      });
      cancel.addEventListener("click", () => finish(null));
      box.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          finish(null);
        }
      });
      this.open(box, () => finish(null), "center");
      input.focus();
      // Select the name part before the extension, like VS Code's rename.
      const dot = input.value.lastIndexOf(".");
      input.setSelectionRange(0, dot > 0 ? dot : input.value.length);
      check();
    });
  }

  toast(message: string, kind: "info" | "error" = "info"): void {
    const el = document.createElement("div");
    el.className = `wb-toast ${kind}`;
    el.textContent = message;
    this.toastHost.append(el);
    setTimeout(() => {
      el.classList.add("leaving");
      setTimeout(() => el.remove(), 200);
    }, kind === "error" ? 5000 : 2500);
  }
}

/** Substring matches first (earlier = better), then in-order subsequence matches. */
export function filterItems<I extends { label: string; description?: string }>(items: I[], query: string): I[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  const scored: { item: I; score: number }[] = [];
  for (const item of items) {
    const label = item.label.toLowerCase();
    const hay = (item.label + " " + (item.description ?? "")).toLowerCase();
    const idx = label.indexOf(q);
    if (idx >= 0) {
      scored.push({ item, score: idx });
      continue;
    }
    if (hay.includes(q)) {
      scored.push({ item, score: 500 });
      continue;
    }
    let pos = 0;
    let ok = true;
    for (const ch of q) {
      if (ch === " ") continue;
      pos = hay.indexOf(ch, pos);
      if (pos < 0) {
        ok = false;
        break;
      }
      pos++;
    }
    if (ok) scored.push({ item, score: 1000 + pos });
  }
  return scored.sort((a, b) => a.score - b.score).map((s) => s.item);
}
