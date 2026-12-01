/**
 * Box sizing for concept nodes: labels wrap onto several lines so the full text
 * always shows, and each box is only as large as its text needs.
 */

export const LABEL_FONT = "500 13px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
export const LINE_HEIGHT = 17;
const PAD_X = 14;
const PAD_Y = 12;
/** Widest a line of text may get before it wraps. */
const MAX_TEXT = 176;
const MIN_W = 64;
export const MIN_H = 40;

let ctx: CanvasRenderingContext2D | null = null;

export function textWidth(text: string, font = LABEL_FONT): number {
  ctx ??= document.createElement("canvas").getContext("2d");
  if (!ctx) return text.length * 7;
  ctx.font = font;
  return ctx.measureText(text).width;
}

/** Break a label into lines no wider than MAX_TEXT (splitting over-long words). */
export function wrapLabel(label: string): string[] {
  const words = (label || "Untitled").split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  const push = (w: string) => {
    // A single word wider than a line is split by characters.
    if (textWidth(w) > MAX_TEXT) {
      let part = "";
      for (const ch of w) {
        if (textWidth(part + ch + "-") > MAX_TEXT && part) {
          lines.push(part + "-");
          part = "";
        }
        part += ch;
      }
      cur = part;
      return;
    }
    cur = w;
  };
  for (const w of words) {
    if (!cur) push(w);
    else if (textWidth(`${cur} ${w}`) <= MAX_TEXT) cur = `${cur} ${w}`;
    else {
      lines.push(cur);
      push(w);
    }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : ["Untitled"];
}

export interface NodeSize {
  w: number;
  h: number;
  lines: string[];
}

const cache = new Map<string, NodeSize>();

/** Size of a concept box for a label. */
export function nodeSize(label: string): NodeSize {
  const hit = cache.get(label);
  if (hit) return hit;
  const lines = wrapLabel(label);
  const w = Math.ceil(Math.max(MIN_W, Math.max(...lines.map((l) => textWidth(l))) + PAD_X * 2));
  const h = Math.max(MIN_H, lines.length * LINE_HEIGHT + PAD_Y * 2);
  const size = { w, h, lines };
  if (cache.size > 2000) cache.clear();
  cache.set(label, size);
  return size;
}
