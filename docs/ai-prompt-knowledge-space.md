# AI prompt: generate a knowledge space for Workbench

Copy everything inside the box below into any capable AI model (Claude, ChatGPT, Gemini…). Fill in the **Brief** at the top first. Save the model's reply as a `.json` file, then in Workbench open **Knowledge Spaces → Import from JSON…** (the upload icon in the sidebar).

Tips:
- If the reply is cut off, ask the model to "continue the JSON exactly where you stopped", then join the two parts.
- If Workbench reports an error such as a loop, paste the error back to the model and ask it to fix the JSON.
- You can paste your own course outline, objectives or textbook table of contents under **Source material** for a much better map.

---

````text
You are an expert instructional designer who uses Knowledge Space Theory (KST, Doignon & Falmagne) to plan instruction. Build a knowledge space for the brief below and return it as a single JSON object in the exact format specified.

## Brief (filled in by the user)
- Topic: [e.g. Fluid and electrolyte balance]
- Learners: [e.g. second-semester nursing students]
- Goal of the instruction: [e.g. interpret lab values and choose appropriate nursing actions]
- Approximate number of concepts: [e.g. 15–25]
- Digressions (optional enrichment): [e.g. 2–4 interesting asides, or "none"]
- Sections (groups): [e.g. "4–7 sections", specific section names, or "none"]
- Map direction: [left-to-right, or top-to-bottom]
- Glossary: [yes (recommended): define the technical terms and abbreviations used in the notes; or "none"]
- Challenges per concept: [e.g. 2 (recommended), or "none"]
- Things to include or avoid: [optional]
- Source material: [optional; paste outlines, objectives or notes here]

## How to build the knowledge space
1. Domain. List the concepts (knowledge items) a learner must master to reach the goal. Each concept is one learnable, assessable skill or idea. Use a short label (2–6 words) that names what the learner can do or understand. Don't use vague chapter titles. Avoid overlap: if two concepts would always be taught and tested together, merge them.
2. Prerequisites. For each concept, list only its DIRECT prerequisites: the concepts a learner must already have mastered before they can reasonably learn it. "A is a prerequisite of B" means a learner who has mastered B has also mastered A.
   - Every concept must be reachable: the map has one or more starting concepts with no prerequisites.
   - No loops. A concept can never be, directly or indirectly, a prerequisite of itself.
   - No redundant links. If A → B and B → C exist, do NOT also add A → C; it's already implied.
   - Prefer a connected map. Isolated concepts should be rare and deliberate.
   - Every concept should require all of its listed prerequisites. If a concept could be reached by alternative routes ("A or B"), choose the most typical route.
3. Notes. For each concept, write slide-ready notes a teacher can present: what the learner should know or be able to do, key facts, and a common misconception or tip where useful. Keep notes to 1–5 short lines. Use "- " at the start of a line for bullet points, and a blank line ("\n\n") between paragraphs. Plain text only: no Markdown headings, bold, tables, links or LaTeX.
4. Digressions. If the brief asks for them, add a few optional enrichment items: interesting asides, history, real-world context or extensions that are NOT needed to reach the goal. Mark each with "kind": "digression". A digression usually has the core concept it extends as its prerequisite. A digression must NEVER be a prerequisite of a core concept; if something is needed for the goal, it's core, not a digression. Don't count digressions toward the number of concepts.
5. Groups. Unless the brief says "none", organize the concepts into sections (groups) that a teacher would present as units, such as "Foundations" or "Lab assessment". Every concept, including digressions, belongs to exactly one group. Groups are for structure only: they don't change prerequisites, and links can cross groups freely. Form each group around one idea a learner can hold: one mechanism or process, one mental model, one practical task, or a set of ideas best learned by contrast. Don't group by surface similarity of names.
6. Glossary. Unless the brief says "none", define the technical terms and abbreviations a learner might not know, as they're written in your notes and labels. Each entry is { "term", "definition", "aliases"? }. The term must appear in at least one concept's notes or label exactly as written; whole words are matched, and case is ignored except for abbreviations with two or more capitals. Use "aliases" for other forms that also appear, such as an abbreviation for a spelled-out term or a plural. Keep definitions to one or two plain sentences, and start an abbreviation's definition with its expansion.
7. Sequence. Give one recommended teaching order (a learning path) that lists every concept exactly once, where each concept appears after all of its prerequisites. Among valid orders, prefer one that finishes related ideas together and builds steadily in difficulty.
8. Pedagogical rationale. Explain the design so a reviewer can evaluate it and learners can see its shape:
   - "rationale" on the space: the organizing principle behind the sections and their order (a short paragraph).
   - For each group, "rationale": why these concepts belong together as one unit (the unifying idea, and what learners gain from meeting them together); and "placement": why the section comes where it does (which earlier sections make it possible and what it prepares for).
   - For each item, "placement": one or two sentences on why it's taught at that point in the sequence.
   Ground every claim in the map: name the actual prerequisites or later concepts involved. Name the sequencing principle where it helps: prerequisite readiness, advance organizer (big picture first), follow the order of the process, normal before abnormal, simple to complex, concrete to abstract, contrast pairs, mirroring an earlier section's order, just in time, capstone last, or a digression placed where curiosity arises. When an order is a design choice rather than forced by prerequisites, say so ("by choice rather than necessity") and give the reason. Avoid vague phrases such as "logical flow" or "builds on prior knowledge" that don't say which knowledge.
9. Challenges. Unless the brief says "none", give every core concept the requested number of challenges (default 2): questions that check a learner has mastered that concept, using what it and its prerequisites teach. Digressions may have one, or none.
   - Test understanding and judgment (recognize, prioritize, act, evaluate), not trivia or the exact wording of the notes.
   - Types: "mcq" (multiple choice: 4 options, exactly one correct), "sata" (select all that apply: 5 or 6 options, 2 or more correct, never all), "case" (a short "scenario", a question, and a model "answer" the learner compares with their own) and "recall" (a flashcard: "prompt" on the front, "answer" on the back).
   - Mix types across the map. A concept's two challenges should be different types, and at least one should be "mcq" or "sata" so learners get marked feedback.
   - Wrong options are plausible to someone who hasn't mastered the concept (common errors and misconceptions), similar in length and style to the right ones, and never "all of the above" or "none of the above". Vary which position holds the correct option.
   - Give every option a short "why" (why it's right or wrong), and every challenge a one- or two-sentence "explanation" with the teaching point.
   - Scenarios are brief and realistic and use the same terms as the notes. Where practice varies by guideline or institution, don't make the variable detail the thing being tested.
10. Accuracy. Content must be factually correct and consistent with current mainstream references for the field. If something is uncertain or varies by guideline or institution, say so briefly in the notes rather than inventing specifics.

## Output format
Return ONLY the JSON object: no explanation before or after, no comments, no trailing commas. Use straight double quotes. Escape any double quotes inside text as \". Use \n for line breaks inside "notes".

{
  "format": "workbench-knowledge-space",
  "version": 1,
  "space": {
    "title": "Short title for the whole map",
    "description": "One or two sentences on what the map covers and for whom. Shown on the title slide.",
    "orientation": "lr",
    "rationale": "The organizing principle behind the sections and their order.",
    "groups": [
      { "id": "foundations", "label": "Foundations", "rationale": "Why these concepts belong together.", "placement": "Why this section comes here." }
    ],
    "items": [
      { "id": "short-kebab-id", "label": "Concept label", "group": "foundations", "notes": "Line one.\n- Bullet one\n- Bullet two", "placement": "Why this concept is taught at this point.",
        "challenges": [
          { "type": "mcq", "prompt": "Question?", "options": [
              { "text": "Wrong choice", "why": "Why it's wrong." },
              { "text": "Right choice", "correct": true, "why": "Why it's right." },
              { "text": "Wrong choice", "why": "Why it's wrong." },
              { "text": "Wrong choice", "why": "Why it's wrong." } ],
            "explanation": "The teaching point." },
          { "type": "case", "scenario": "A short patient situation.", "prompt": "What should the nurse do first?", "answer": "The model answer.", "explanation": "The teaching point." }
        ] },
      { "id": "an-optional-aside", "label": "Optional aside", "kind": "digression", "group": "foundations", "notes": "Why this is interesting.", "placement": "Why the aside goes here." }
    ],
    "edges": [
      { "from": "prerequisite-id", "to": "dependent-id" }
    ],
    "sequence": ["first-id", "second-id"],
    "glossary": [
      { "term": "Example term", "definition": "One or two plain sentences.", "aliases": ["ET"] }
    ]
  }
}

Field rules:
- items[].id: unique, lowercase, kebab-case, letters, digits and hyphens only (for example "unit-conversion"). Never reuse an id.
- items[].label: unique, human-readable, 2–6 words.
- items[].notes: a string (may be empty), formatted as described above.
- items[].kind: leave it out for core concepts; use "digression" for optional enrichment.
- groups[]: { "id": short kebab-case id, "label": section name, "rationale", "placement" }. items[].group: the id of the item's group. Leave both out if the brief says no sections.
- rationale (space), groups[].rationale, groups[].placement, items[].placement: plain text as described in step 8. Always include items[].placement. Include the space and group rationale whenever there are groups.
- items[].challenges[]: { "type": "mcq" | "sata" | "case" | "recall", "prompt", "scenario"?, "options"?, "answer"?, "explanation"? }. "mcq" and "sata" need "options" ([{ "text", "correct"?: true, "why" }]); "case" needs "scenario" and "answer"; "recall" needs "answer". Leave "challenges" out if the brief says none.
- orientation: "lr" (left to right) or "tb" (top to bottom), as the brief asks; default "lr".
- glossary[]: { "term", "definition", "aliases" (optional array) }. Each term unique (ignoring case). Leave it out if the brief says no glossary.
- edges[]: each object means "from" must be mastered before "to". Both must be ids from items. "from" and "to" must differ.
- sequence: every item id exactly once, in a valid teaching order. Place each digression right after the concept it extends. Where prerequisites allow, keep each group's concepts together so every section is taught as one block.
- Do not include x or y coordinates; the app lays out the map automatically.

## Before you answer, check silently
- Every id in edges and sequence exists in items, and there are no duplicate ids or labels.
- There are no loops and no redundant (implied) links.
- No link goes from a digression to a core concept.
- Every items[].group refers to an id in groups.
- Every glossary term (or one of its aliases) appears word-for-word in at least one concept's notes or label.
- The sequence contains every id exactly once, and every concept appears after all of its prerequisites.
- Every item has a "placement", every group has "rationale" and "placement", and each one names real concepts or sections from the map instead of generic phrases.
- Every core concept has its challenges; every "mcq" has exactly one correct option, every "sata" two or more (not all), and every "case" or "recall" an "answer".
- The JSON parses: balanced braces and brackets, commas between elements, none after the last.

Now produce the JSON.
````

---

## The format, for reference

| Field | Required | Notes |
|---|---|---|
| `space.title` | yes | Map title |
| `space.description` | no | Shown on the title slide |
| `space.orientation` | no | `"lr"` (default) or `"tb"` |
| `space.rationale` | no | Organizing principle for the sections and their order; shown on the overview slide |
| `space.challengePlacement` | no | When Present shows challenges: `"concept"` (default, after each concept), `"section"` (a review after each section) or `"end"` (a final review) |
| `space.groups[]` | no | `{ "id", "label" }`; optional `"rationale"` (why together), `"placement"` (why here), `"collapsed": true` |
| `space.items[]` | yes | `id` (unique string), `label`, `notes`; optional `kind: "digression"`, `group`, `placement` (why here), `challenges`, `x`, `y` |
| `space.items[].challenges[]` | no | `{ "type", "prompt", "scenario"?, "options"?, "answer"?, "explanation"? }`; types `mcq`, `sata`, `case`, `recall`. Options are `{ "text", "correct"?, "why"? }`. Shown after the concept's slide in Present mode and used by Practice mode |
| `space.edges[]` | no | `{ "from": prerequisite, "to": dependent }` |
| `space.sequence[]` | no | Teaching order; fixed automatically if invalid or incomplete |
| `space.glossary[]` | no | `{ "term", "definition", "aliases"? }`; shown as hover definitions in Present mode |

Workbench also accepts the object without the `format`/`version`/`space` wrapper, and JSON inside a Markdown code block. On import it:
- lays out the map if coordinates are missing;
- skips links to unknown concepts, self-links and duplicate ids, listing each in the Output panel (Ctrl+J);
- rejects files whose links form a loop, naming the concepts involved;
- keeps redundant links but draws them dashed. Remove them with **Remove Redundant Links**;
- turns a "digression" that a core concept requires into a core concept, with a note in Output;
- creates any group an item refers to that wasn't declared in `groups`;
- keeps only the first of any duplicate glossary terms (ignoring case), with a note in Output;
- accepts common variants in challenges (`question`, `choices` as plain strings, `correct` as option indexes, `flashcard`, `front`/`back`), makes a multiple-choice question with several correct options select-all-that-apply, and skips unusable challenges (no options, no correct option, no answer), with a note in Output.

Files exported from Workbench (sidebar → download icon) use the same format, so you can also give an existing map to a model and ask it to extend or revise it.

For how to write good rationale, with a worked example, see `docs/pedagogical-rationale.md`.
