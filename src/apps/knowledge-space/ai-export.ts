import { challengeText } from "./challenges";
import { analyzeStructure, coreSpace, isDigression, Relations, type KsSpace } from "./model";
import generateDoc from "../../../docs/ai-prompt-knowledge-space.md?raw";
import continueDoc from "../../../docs/ai-prompt-continue-knowledge-space.md?raw";

/** The text inside the ````text fence of a prompt doc (the docs are the single source of truth). */
const fenced = (doc: string) => /````text\n([\s\S]*?)\n````/.exec(doc)?.[1] ?? doc;

/** Prompt for generating a brand-new space with any AI model. */
export const GENERATE_PROMPT = fenced(generateDoc);
/** Instructions placed at the top of an "Export for AI" package. */
export const CONTINUE_INSTRUCTIONS = fenced(continueDoc);

/** The JSON Workbench exports and imports. */
export function spaceJson(space: KsSpace): string {
  const { id, title, description, items, edges, sequence, groups, orientation, glossary, rationale, challengePlacement, presentation } = space;
  return JSON.stringify(
    {
      format: "workbench-knowledge-space",
      version: 1,
      space: {
        id,
        title,
        description,
        ...(orientation === "tb" ? { orientation } : {}),
        ...(rationale?.trim() ? { rationale } : {}),
        ...(challengePlacement && challengePlacement !== "concept" ? { challengePlacement } : {}),
        ...(groups?.length
          ? { groups: groups.map(({ id, label, collapsed, rationale, placement }) => ({
              id,
              label,
              ...(rationale?.trim() ? { rationale } : {}),
              ...(placement?.trim() ? { placement } : {}),
              ...(collapsed ? { collapsed } : {}),
            })) }
          : {}),
        items: items.map(({ id, label, notes, x, y, kind, group, placement, challenges }) => ({
          id,
          label,
          ...(kind === "digression" ? { kind } : {}),
          ...(group ? { group } : {}),
          notes,
          ...(placement?.trim() ? { placement } : {}),
          ...(challenges?.length ? { challenges } : {}),
          x: Math.round(x),
          y: Math.round(y),
        })),
        edges,
        sequence,
        ...(glossary?.length ? { glossary: glossary.map(({ id, term, definition, aliases }) => ({ id, term, definition, ...(aliases?.length ? { aliases } : {}) })) } : {}),
        ...(presentation ? { presentation } : {}),
      },
    },
    null,
    2,
  );
}

/** A readable outline plus the importable JSON, for pasting into an AI chat. */
export function spaceToMarkdown(space: KsSpace): string {
  const rel = new Relations(space);
  const label = new Map(space.items.map((i) => [i.id, i.label || "Untitled"]));
  const stats = analyzeStructure(coreSpace(space));
  const byId = new Map(space.items.map((i) => [i.id, i]));
  const digressions = space.items.filter(isDigression).length;
  const states = stats.capped ? `${stats.states.toLocaleString()}+` : stats.states.toLocaleString();
  const paths = stats.paths === null ? "too many to count" : stats.paths.toLocaleString();
  const lines: string[] = [
    `## Knowledge space: ${space.title || "Untitled"}`,
    "",
    `- Space id: \`${space.id}\``,
  ];
  if (space.description.trim()) lines.push(`- Description: ${space.description.trim().replace(/\s*\n\s*/g, " ")}`);
  if (space.items.some((i) => i.challenges?.length)) {
    const where = { concept: "after each concept", section: "after each section", end: "at the end" }[space.challengePlacement ?? "concept"];
    lines.push(`- Challenges are shown in Present mode ${where}`);
  }
  if (space.rationale?.trim()) lines.push(`- Organizing rationale: ${space.rationale.trim().replace(/\s*\n\s*/g, " ")}`);
  if (space.presentation) {
    const p = space.presentation;
    lines.push(`- Presentation: ${p.scenes.length} scenes with ${p.scenes.reduce((n, s) => n + s.script.length, 0)} narration beats (the \`presentation\` section of the JSON; its scenes refer to concept, section and challenge ids, so keep those ids stable)`);
  }
  lines.push(
    `- ${space.items.length - digressions} core concepts · ${digressions} digressions · ${space.edges.length} prerequisite links`,
    `- Core structure (digressions excluded): ${states} knowledge states · ${paths} learning paths`,
    "",
    "### Concepts in teaching order (digressions are optional enrichment)",
    "",
  );
  const groupById = new Map((space.groups ?? []).map((g) => [g.id, g]));
  const flat = (t?: string) => t?.trim().replace(/\s*\n\s*/g, " ") ?? "";
  let lastGroup: string | undefined = "\u0000";
  space.sequence.forEach((id, i) => {
    const g = byId.get(id)?.group;
    if (space.groups?.length && g !== lastGroup) {
      const grp = g ? groupById.get(g) : undefined;
      lines.push("", `#### ${g ? `Group: ${grp?.label ?? g} (\`${g}\`)` : "Ungrouped"}`, "");
      if (grp?.rationale?.trim()) lines.push(`Why these belong together: ${flat(grp.rationale)}`, "");
      if (grp?.placement?.trim()) lines.push(`Why this section comes here: ${flat(grp.placement)}`, "");
      lastGroup = g;
    }
    const pre = rel.prereqs.get(id) ?? [];
    lines.push(`${i + 1}. **${label.get(id)}** (\`${id}\`)${isDigression(byId.get(id)) ? " · digression (optional)" : ""}`);
    lines.push(`   - Requires: ${pre.length ? pre.map((p) => label.get(p)).join(", ") : "nothing (starting point)"}`);
    const place = byId.get(id)?.placement?.trim();
    if (place) lines.push(`   - Why here: ${flat(place)}`);
    const notes = space.items.find((it) => it.id === id)?.notes.trim();
    if (notes) {
      lines.push("   - Notes:");
      for (const n of notes.split("\n")) lines.push(n.trim() ? `     ${n.trim()}` : "");
    }
    const chs = byId.get(id)?.challenges ?? [];
    if (chs.length) {
      lines.push(`   - Challenges (${chs.length}):`);
      chs.forEach((c, n) => challengeText(c).forEach((l, k) => lines.push(`     ${k === 0 ? `${n + 1}) ` : "   "}${l}`)));
    }
  });
  if (space.glossary?.length) {
    lines.push("", "### Glossary", "");
    for (const g of [...space.glossary].sort((a, b) => a.term.localeCompare(b.term))) {
      lines.push(`- **${g.term}**${g.aliases?.length ? ` (also: ${g.aliases.join(", ")})` : ""}: ${g.definition || "(no definition yet)"}`);
    }
  }
  lines.push("", "### Data (Workbench import format)", "", "```json", spaceJson(space), "```");
  return lines.join("\n");
}

/** A complete package for one space: instructions, then the space. */
export function spacePackage(space: KsSpace): string {
  return [
    `# Knowledge space for an AI session: ${space.title || "Untitled"}`,
    "",
    `Exported from Workbench on ${new Date().toLocaleDateString("en-CA")}. Read everything, then wait for my request.`,
    "",
    CONTINUE_INSTRUCTIONS,
    "",
    "---",
    "",
    spaceToMarkdown(space),
  ].join("\n");
}

/** Section for the whole-workspace export: instructions once, then every space. */
export function workspaceSection(spaces: KsSpace[]): string {
  if (!spaces.length) return "";
  return [CONTINUE_INSTRUCTIONS, "", ...spaces.flatMap((s) => [spaceToMarkdown(s), ""])].join("\n");
}
