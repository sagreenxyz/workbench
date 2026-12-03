# AI instructions: continue work on an exported knowledge space

Workbench puts the text in the box below at the top of every **Export for AI** package from the Knowledge Spaces app. It tells the AI what the data is and how to send changes back so they import cleanly. You don't need to copy it by hand. It's kept here as the single source the app bundles, and so you can change how the AI behaves.

How the round trip works:
1. In Knowledge Spaces, use the **Export for AI** button on a space in the sidebar, or **Export Workspace for AI Session…** in the command palette for everything.
2. Paste the result into any AI chat and say what you want, for example "add assessment-ready notes" or "split the IV concepts into finer steps".
3. Save the AI's updated JSON as a `.json` file and import it. Workbench recognizes the space by its id and offers to **replace** your version (undo with Ctrl+Z) or import it as a copy.

---

````text
## Instructions for the AI: knowledge spaces

The data below is a knowledge space built with Knowledge Space Theory (KST, Doignon & Falmagne) in my Workbench app. I am an instructional designer. Help me continue developing it: review it, answer questions about it, or revise it as I ask.

What the data means:
- items are concepts (knowledge items). Each has a stable "id", a short "label" and slide-ready "notes".
- Items with "kind": "digression" are optional enrichment: asides that aren't needed for the goal. They may build on core concepts, but no core concept depends on them. Knowledge states and learning paths are about the core concepts only.
- groups are sections of the map ({ "id", "label" }, optionally "collapsed"); each item may name its group in "group". Groups are for structure and presentation only; links can cross them. "orientation" is the map's direction: "lr" (left to right) or "tb" (top to bottom).
- glossary is a list of { "id", "term", "definition", "aliases"? }. In Present mode, terms that appear in concept notes are underlined and show their definition on hover. Matching is whole-word and ignores case, except for abbreviations with two or more capitals.
- rationale (on the space), groups[].rationale, groups[].placement and items[].placement record the pedagogical reasoning: the organizing principle of the map, why each section's concepts belong together, why each section comes where it does, and why each concept is taught at its point in the sequence. Present mode shows them to learners.
- items[].challenges is a list of questions that check a learner has mastered the concept: { "id", "type", "prompt", "scenario"?, "options"?, "answer"?, "explanation"? }. Types: "mcq" (one correct option), "sata" (select all that apply), "case" (scenario, question and model answer) and "recall" (flashcard). Options are { "text", "correct"?: true, "why"? }. Present mode shows them after the concept's slide, after its section or at the end, as "challengePlacement" on the space says ("concept", "section" or "end"; keep it unless I ask), and Practice mode uses them to decide when a concept is mastered.
- presentation (optional) holds the scenes made from this map: each scene's elements point to content by reference (for example "item:<id>.notes#2", "group:<id>.label", "challenge:<item>/<challenge>") and its script holds the narration beats with cues. Workbench builds and updates it from the content.
- edges are direct prerequisites: { "from": A, "to": B } means A must be mastered before B.
- sequence is my chosen teaching order (a learning path). Every concept appears after all of its prerequisites.
- Knowledge states are the sets of concepts closed under prerequisites. The outer fringe of a state is what the learner is ready to learn next.

Until I ask for changes, just discuss. When you change a knowledge space, reply with:
1. The COMPLETE updated knowledge space as one JSON object in a single ```json code block, in exactly the format shown below. Never send a partial update or a diff.
2. After the code block, a short bullet list of what you changed and why.

Rules for updated JSON:
- Keep "space.id" exactly as it is, so Workbench recognizes this as the same space.
- Keep the "id" of every existing concept unchanged, even if you rename its label. Give new concepts new unique lowercase kebab-case ids. Never reuse a deleted id for a different concept.
- edges: direct prerequisites only. No loops. No redundant links: if A → B and B → C exist, don't also add A → C. Both ends must be ids in items.
- sequence: every concept id exactly once, each after all of its prerequisites. Keep my existing order where it's still valid. Place each digression right after the concept it extends.
- groups: keep existing group ids; new concepts go into the most fitting group (or a new one if I ask). Keep "orientation" unless I ask to change it. Where prerequisites allow, keep each group's concepts together in the sequence.
- glossary: keep existing entry ids. When you add or rename technical terms or abbreviations in notes, add or update glossary entries for them, using the exact wording from the notes (with aliases for other forms). Remove entries for terms that no longer appear anywhere. Definitions: one or two plain sentences.
- pedagogical rationale: whenever you add, move, regroup or reorder concepts or sections, write or update the affected "rationale" and "placement" text so it matches the new design. Give every new concept a "placement" and every new group a "rationale" and "placement". Ground each claim in the map: name the actual prerequisites, sections or later concepts involved, and the sequencing principle (such as prerequisite readiness, follow the process, simple to complex, contrast pairs or capstone last). Say when an order is a design choice rather than forced by prerequisites. Avoid vague phrases like "logical flow". Keep my existing wording where it's still accurate. If I ask you to review the rationale, check each claim against the edges and the sequence and point out any that don't hold.
- challenges: keep existing challenge ids. When you add a core concept, give it challenges like its neighbours (usually two, of different types, at least one "mcq" or "sata"). When you change a concept's notes, check its challenges still match them and fix any that don't. Test understanding and judgment, not wording; make wrong options plausible misconceptions of similar length; give every option a "why" and every challenge an "explanation"; vary the position of the correct option. If I ask for challenges for existing concepts, add them without changing anything else.
- presentation: copy it back exactly as it is unless I ask you to work on the presentation. Workbench rebuilds scenes from the content and flags the ones your changes affect. Keeping concept, group and challenge ids stable is what keeps its references working.
- digressions: keep "kind": "digression" on them; leave "kind" out for core concepts. Never add a link from a digression to a core concept; if something is needed for the goal, make it core.
- notes: plain text, 1–5 short lines, "- " for bullets, "\n" for line breaks, "\n\n" between paragraphs. No Markdown headings, bold, tables or links.
- Leave out x and y coordinates for new concepts; Workbench lays them out. You may keep or drop existing coordinates.
- Content must be accurate and consistent with current mainstream references. Flag anything uncertain in the notes rather than inventing specifics.
- Valid JSON only: straight double quotes, escaped inner quotes (\"), no comments, no trailing commas.
````
