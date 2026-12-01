export const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

/** Normalize a binding string ("mod+shift+p") to canonical form ("Mod+Shift+P"). */
export function normalizeBinding(binding: string): string {
  const parts = binding.split("+").map((p) => p.trim()).filter(Boolean);
  const mods = new Set<string>();
  let key = "";
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === "mod" || lower === "ctrl" || lower === "cmd" || lower === "meta") mods.add("Mod");
    else if (lower === "shift") mods.add("Shift");
    else if (lower === "alt" || lower === "option") mods.add("Alt");
    else key = part.length === 1 ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1);
  }
  return [...["Mod", "Alt", "Shift"].filter((m) => mods.has(m)), key].join("+");
}

export function parseBindings(spec: string | undefined): string[] {
  if (!spec) return [];
  return spec.split(",").map((s) => normalizeBinding(s)).filter(Boolean);
}

/** Canonical binding string for a keyboard event. Uses `code` for letters/digits so Alt/Option combos work on Mac. */
export function eventToBinding(e: KeyboardEvent): string {
  let key: string;
  if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
  else if (/^Digit[0-9]$/.test(e.code)) key = e.code.slice(5);
  else if (e.key.length === 1) key = e.key.toUpperCase();
  else key = e.key;
  const mods: string[] = [];
  if (e.ctrlKey || e.metaKey) mods.push("Mod");
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey) mods.push("Shift");
  return [...mods, key].join("+");
}

/** Human-readable form for menus: "Ctrl+Shift+P" or "⌘⇧P". */
export function formatBinding(binding: string): string {
  if (isMac) {
    return binding
      .replace("Mod+", "⌘")
      .replace("Alt+", "⌥")
      .replace("Shift+", "⇧");
  }
  return binding.replace("Mod", "Ctrl");
}
