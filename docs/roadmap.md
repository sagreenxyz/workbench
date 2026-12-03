# Roadmap

## Now: v0.1 (shipped)
- Shell: activity bar, sidebar, tabs, Output panel, status bar, command palette, light/dark theme, resizable sidebar and panel, saved layout. Layout buttons beside the tabs show or hide the sidebar (Ctrl+B), the Output panel (Ctrl+J) and the active tab's side panel (Ctrl+Alt+B).
- Text Editor: included in the workspace AI export (all files, including unsaved edits). Explorer (create, rename, delete, folders), CodeMirror tabs with syntax highlighting, save, unsaved-changes prompt, drafts that survive reload, Go to File, Go to Line, word wrap, import from computer (picker or drag-and-drop), download.
- Knowledge Spaces:
  - **Design mode:** draw concepts and prerequisite links; loops are blocked; redundant links are flagged; undo and redo. Boxes size to their full, wrapped label, and **Auto layout** packs the map compactly (size-aware layers, tighter section lanes, fewer crossings).
  - **Live structure stats:** knowledge states and learning paths.
  - **Editable instruction sequence:** reorder steps, constrained by prerequisites.
  - **Challenges:** multiple choice, select all that apply, case scenarios and flashcards on each concept, with explanations. Edited in Design, shown in Present after each concept, after each section or at the end (the designer chooses; C to skip), generated with an AI prompt. The five Library maps have two per concept.
  - **Practice mode** (Alt+P): answer challenges for the concepts you're ready to learn; mastering a concept unlocks what builds on it. A placement check finds your starting point with a few questions. Progress is saved per map in the browser.
  - **Explore mode:** click concepts to build a knowledge state; see the outer fringe (ready to learn) and inner fringe (most recently learned).
  - **Present mode** (a development preview of the presentation design, not the production presentation): full-screen slides walking the sequence. Each slide's map is arranged for the slide: its own section expanded and laid out compactly, the other sections folded and placed before or after it in presentation order, and the current concept highlighted. **M** switches to a focused view (also dimmed and zoomed to the concept and its neighbors). **Read aloud** (S) narrates each slide with the browser's voices, with speed and voice choices; **Auto-play** (P) advances on its own and waits for answers on challenge slides.
  - **Direction and groups:** switch between left-to-right and top-to-bottom (Alt+R). Group concepts into sections (Shift+click, then Ctrl+G, or set Group in the side panel). Fold or unfold groups, or all at once. Auto layout gives each group its own lane. Present adds section slides and folds the other groups on each slide.
  - **Matrix (DSM) mode** (Alt+M): a concept and section dependency structure matrix with gap shading. It reports sequence-quality metrics (average and longest gap, section switches, split sections, backward section links, minimum stages). An optimizer with three goals previews changes. Apply is undoable and, by default, rearranges the map to follow the new order. A session roadmap can be copied as Markdown.
  - **Glossary** (Alt+G): terms with definitions stored in the space JSON. In Present mode, defined terms in notes are underlined, with a definition popup on hover, tap or Tab, plus closing glossary slides. Glossary mode is a table editor with issue flags, suggested terms, bulk add, export, and AI prompts that generate the whole glossary from the notes or define selected terms. In Design, each concept lists its terms, and *Define selected text* adds one.
  - **Pedagogical rationale:** write why the map is organized as it is, why each section's concepts belong together and where the section sits, and why each concept comes when it does. It shows on slides (toggle with W), travels with exports and the AI round trip, and missing pieces are flagged. Guide and worked example (coagulation) in `docs/pedagogical-rationale.md`.
  - **Resizable side panel with tabs:** its sections are grouped into tabs (in Storyboard: Scene, Narration, Voiceover, Video, Export, Settings); the chosen tab is kept as you move between scenes or concepts. Drag its left edge to resize; double-click to reset. Hide or show it with the layout button beside the tabs (Ctrl+Alt+B); on narrow screens it floats over the map.
  - **Digressions:** optional enrichment items that core concepts never depend on. They're drawn dashed and left out of goal statistics, and their slides can be shown or skipped while presenting (D). See `decisions.md`.
  - **Presentation draft (phase 1 of presentations):** *Generate draft presentation* (Design side panel with nothing selected, or the command palette) turns the map into scenes saved in the same file: title, overview, section openers, one scene per concept with its notes as narration and bullets revealed as they're spoken, challenge scenes (question, pause, answer) where Present shows them, and a summary. *Update draft* rebuilds scenes whose content changed (unless edited by hand), adds scenes for new content and flags orphans; the side panel lists scenes with their status. Scenes travel with export, import, the Library and the AI export. Plan: `docs/presentation-plan.md`.
  - **Storyboard mode** (Alt+S, phase 2 of presentations): scene list with start times and flags; stage preview at any beat (with hidden elements as ghosts); the narration script with cues (show, hide, highlight, frame the map, show answer), pauses and *Play scene*; split and merge scenes, add your own, reorder, delete; scene layout, transition and elements in the side panel; *Rebuild from content*; presentation settings; toggles to show or hide the scene list (Alt+B) and the side panel (Ctrl+Alt+B). All undoable.
  - **Scene player** (▶ Play, Shift+F5, or *Play from here* in Storyboard; phase 3 of presentations): plays the scenes full screen on a timeline, with transitions, cues at their times, fading reveals, captions, read aloud that sets the pace and measures real lengths, a scrubbable timeline with scene marks, and keyboard controls. Present (F5) stays the designer's slide preview.
  - **Narration with AI and exports** (phase 4 of presentations): in Storyboard's side panel, copy a prompt for a scene, a section or the whole presentation (audience, tone, length), paste the AI's reply back to rewrite the narration and, optionally, tighten the on-screen wording (checked and merged, one undo step; the map's text stays the source); export the script (`.md`), the voiceover script (`voiceover.json`) and captions (`.vtt`) with timestamps; beat start times in the script.
  - **Video export** (phase 5 of presentations): Storyboard's side panel → Export → Video, or the command palette. Makes an MP4 (1080p or 720p) of the whole presentation, a section or a scene in the browser, much faster than real time, looking exactly like the player: fading reveals, transitions, a captions track, optional burned-in captions, progress and Cancel. With the recorded voice once there's a voiceover.
  - **Voiceover** (phase 6 of presentations): a Python tool (`tools/voiceover/voiceover.py`, also downloadable from Storyboard) turns the exported voiceover script into one audio file per beat with Edge's neural voices or an offline engine. Importing its folder gives real timings and word timings everywhere, plays the recorded voice in the player and Storyboard, mixes it into videos, and flags beats whose text changed since recording. Audio is kept in the browser; the map file keeps the timings.
  - **Import and export:** JSON files, plus a sample domain.
  - **Library:** the maps kept in the Project (mirrored in the repo) are listed by body system in the sidebar (Open from Library…, Alt+O). A map is downloaded from the site only when you open it. Badges show whether a map is already added or differs from your copy. It includes 51 D446 Adult Health II chapter maps (one per assigned Lewis and Lilley chapter, built from the course's knowledge units), in a course folder that starts collapsed.
  - **Local folder:** open a folder of map files from your computer (remembered in Chrome and Edge).
  - **Export for AI:** per space (sparkle icon on each space) or the whole workspace (command palette → Export Workspace for AI Session…, also on the Welcome tab). The package includes instructions, an outline and import-ready JSON. Re-importing the AI's reply offers Replace (undoable) or Import as Copy.
  - **AI generation:** a copy-paste prompt (`docs/ai-prompt-knowledge-space.md`, also available from the sparkle icon in the sidebar) makes any AI model produce an importable map. The importer tolerates code fences, missing coordinates and bad links.

## Next
- **Knowledge Spaces:**
  - Link concepts to lesson files in the Text Editor.
  - Alternative prerequisites ("A or B").
  - Assessment: probabilistic (stochastic KST) placement, spaced review of mastered concepts, and per-question statistics.
  - DSM: suggest sections by clustering; session breaks as slides in Present mode.
  - Rationale check: flag "why here" text that names a concept no longer before or after it, after reordering.
  - D446 maps: add pedagogical rationale, glossaries and challenges, and links between related chapters (e.g. Lewis disease chapters and Lilley drug chapters).
- **Presentations (scenes):** turn a knowledge space into scenes with a narration script and timed cues, in the same file. Plan and format: `docs/presentation-plan.md`.
  1. ~~Data format, persistence and the draft generator (with changed and orphaned flags).~~ Shipped 2026-12-03.
  2. ~~Storyboard mode: scenes, elements, script and cues; split and merge.~~ Shipped 2026-12-03.
  3. ~~Time-based scene player (browser speech, cues, transitions, auto-play). This is the production presentation; the current Present mode stays as the designer's preview.~~ Shipped 2026-12-03.
  4. ~~Narration AI round trip, script export, timeline with timestamps, captions.~~ Shipped 2026-12-03.
  5. ~~Video export in the browser (silent, with captions).~~ Shipped 2026-12-03.
  6. ~~Python voiceover: script export, audio manifest import, real timings, audio in the video.~~ Shipped 2026-12-03.
  - Later: stand-alone HTML export (the Compile tool), free-form scenes without the map, images.
- Decide on storage for images (probably IndexedDB, as voiceover audio now uses). See `decisions.md`.
- Markdown preview in the text editor (side-by-side or as its own tab).

## Later
- Split editor (two tab groups side by side).
- Drag to reorder tabs; drag to move files between folders in the explorer.
- Settings UI (font size, tab size, default theme).
- Export and import the whole workspace as a .zip for backup.
- Optional sync (for example, save to a GitHub repo).
