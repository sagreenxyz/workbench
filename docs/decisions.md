# Decision log

Newest first. Each entry records what we chose, the alternatives, and why.

## 2026-12-03 · Slides show key points; the voice explains
**Chose:** the narration AI's slide rules are now concrete limits (headings about 6 words, bullets about 8 as fragments, a paragraph one line of about 12, callouts about 20, a slide well under half the words of its narration), and the narration must not read the slide word for word. Narration with AI's checkbox became a **Change** choice: *Slides and narration* (default), *Slide text only* (keep the narration; the reply's script is ignored) or *Narration only*. Details in `docs/ai-prompt-narration.md` and `docs/presentation-plan.md`.
**Why:** the designer heard the voiceover reading the slides verbatim and found the slides too wordy, while the narration's length was right. The draft deliberately starts from the notes for both; separating them is the AI round trip's job, and *Slide text only* fixes the slides without touching narration (or a voiceover) that's already right.
**Alternatives:** having the draft generator shorten slide text by rule (first clause, word limits): without understanding the content it would cut the wrong words.

## 2026-12-03 · Kokoro as a second voiceover engine; a pronunciations file for the tool
**Chose:** `voiceover.py` gains a **kokoro** engine (Kokoro-82M through the `kokoro` package: an open-weight neural voice that runs locally on CPU, with word timestamps; voices such as `af_heart`, chosen with `--voice`, speed with `--rate`) beside **edge**. Wrong pronunciations are fixed in a plain-text **`pronunciations.txt`** that the tool applies to each beat before speaking: `written = how it sounds`, optionally `| /phonemes/` for Kokoro, which uses them through its inline `[word](/phonemes/)` syntax.
- **A text file, not the map.** The same nursing terms recur across every map, so one file beside the tool serves all presentations, is easy to edit and keep under version control, and needs no app change. The browser's voice doesn't use it (it only matters for the voiceover); moving it into the app is possible later if the browser voice should share it.
- **Only affected beats are remade.** The manifest records what was actually said (`said`) when the file changed it; a beat is reused only if its text and its said text both match. Word timings from the voice are mapped back onto the narration's own words, so word cues still land.
- **Respelling first, phonemes optional.** Respellings work with every engine (Edge's service takes no SSML through `edge-tts`, so it can't take phonemes); Kokoro can use exact phonemes when given. `--try` lets the designer hear a fix before remaking anything.
**Alternatives:** SSML `<phoneme>` tags (not available through edge-tts); a pronunciation list stored in each map (repeated across maps, and the tool would need the map file); replacing words in the narration itself (would change what's on screen and in captions).

## 2026-12-03 · The Knowledge Spaces side panel has tabs
**Chose:** the side panel's sections are grouped into tabs, with a tab strip that stays at the top as the panel scrolls; only the chosen tab's sections show. Each section names its tab (`section(title, tab)` in `designer.ts`), tabs follow one fixed order, and a panel with only one group (Explore, Practice, a link) shows no strip. The chosen tab is remembered per kind of panel (each mode, and in Design whether nothing, a concept or a section is selected) for the session, so moving between scenes or concepts keeps you on the same tab. Arrow keys move between tabs.
- **Storyboard:** Scene (the scene and its elements) · Narration · Voiceover · Video · Export (script, captions) · Settings. Voiceover and Video were parts of Export before and are now tabs of their own.
- **Design:** nothing selected: Map · Sections · Sequence · Challenges · Presentation; a concept: Concept · Links · Challenges; a section: Group · Concepts.
- **Glossary:** Terms · AI · Suggested · Add · Export. **Matrix:** Matrix · Optimize · Sessions.
- Activating a concept (double-click, or adding one) switches to its Concept tab so the name field can take focus.
**Why:** the designer found the panel crammed; Storyboard alone had six long sections in one scrolling column. Tabs keep each task on one screen without changing what the sections do.
**Alternatives:** collapsible sections (still one long column, and the open/closed state is fiddlier to keep); a wider panel (costs the map and stage their space).

## 2026-12-03 · The voiceover is made by a Python tool; the file keeps timings, the browser keeps audio
**Chose:** presentation phase 6. `tools/voiceover/voiceover.py` reads the exported voiceover script and writes one audio file per beat plus `manifest.json`; Storyboard imports that folder. Details in `docs/presentation-plan.md` (Voiceover).
- **Default engine: Microsoft Edge's neural voices via `edge-tts`** (free, no key, natural, and it reports word boundaries, so cues on a word land exactly). Its cost is that the narration goes to Microsoft's service, so offline engines are built in too: macOS `say`, eSpeak NG and pyttsx3. A `test` engine makes tones for trying the round trip.
- **Fingerprints, not trust.** The script carries each beat's speakable text and a fingerprint; the manifest echoes it; the app uses a recording only while the beat's text still matches. Changed beats are flagged and fall back to the estimate and the browser voice. The tool remakes only changed beats on the next run.
- **What goes where.** The map file keeps `presentation.voiceover`: length, word starts and fingerprint per beat (small, travels with the file, so timings, captions and exports agree on any computer). The audio goes into IndexedDB in the browser, keyed by space and beat with its fingerprint; it would make the JSON huge and doesn't fit localStorage. This is the app's first use of IndexedDB for content, which also points the way for images.
- **Recordings drive the clock.** The player plays a beat's recording from wherever *t* is in the beat and follows the audio's position (holding while it loads), so playback and the video share one timeline. Word timings replace the proportional placement of word cues.
- **Video audio** is one mono track built beat by beat (silence, recording trimmed to its slot), fed alongside the frames so nothing large is held in memory; AAC, or Opus where the browser has no AAC encoder.
**Alternatives:** a cloud TTS API called from the browser (needs keys in a static site); recording the browser's voice (not possible); embedding audio in the map file as base64 (too large); a browser-side neural voice (large model downloads, slower and still behind Edge's voices).

## 2026-12-03 · Videos snapshot the player's stage; the AI may reword on-screen text
**Chose:** presentation phase 5, video export in the browser (`video.ts`; Storyboard side panel → Export → Video, and the command palette). Details in `docs/presentation-plan.md` (Video).
- **Snapshot the stage instead of a second renderer.** Each distinct scene state is rendered by the same `stage.ts` the player and Storyboard use, its computed styles are inlined, and it's drawn to a canvas through an SVG `foreignObject`. Fades, transitions and burned-in captions are composited on the canvas. This replaces the plan's SVG/canvas painter: a separate painter would have had to reproduce the map, text wrapping and theme exactly and be kept in step forever; snapshotting gets identical output for free. The cost is that Safari can't read the image back (it treats `foreignObject` images as cross-origin), so videos need Chrome, Edge or Firefox.
- **Mediabunny** (MPL-2.0, about 230 KB in the bundle) muxes the MP4, including a WebVTT captions track, and writes straight to a picked file where the File System Access API exists. WebCodecs does the encoding: H.264 first, then VP9, AV1, VP8.
- **Variable frame rate.** Stills last until the next change (at most one second); only fades and transitions get every frame. An 8½-minute section came out at about 10 MB (720p) in about 9 seconds.
- **No real-time recording fallback** (MediaRecorder): every browser that can read the stage image back also has WebCodecs, so it would never be used.
**Also, revising phase 4:** the narration AI may reword on-screen text (headings, paragraphs, bullets, lists, callouts; not questions or the map), on by default with a toggle. Reworded text is stored as the element's own `text` with its `ref` kept, so the map stays the source of truth: changes to the map still flag the scene, *Use the map's text* restores an element, and *Rebuild from content* restores the scene. The designer asked for it; the earlier narration-only rule was a default while that was open.
**Alternatives:** recording the player in real time (slow, imprecise, and can't capture browser speech); a hand-written canvas painter (see above); a server-side renderer (no server).

## 2026-12-03 · Narration with AI changes narration only; exports use the timeline
**Chose:** presentation phase 4. Storyboard's side panel copies a narration prompt (`docs/ai-prompt-narration.md`) for a scene, a section or the whole presentation, and merges the AI's reply back. It also exports the script (`.md`), the voiceover script (`voiceover.json`) and captions (`.vtt`). Details in `docs/presentation-plan.md`.
- **Narration only.** The AI rewrites what is said, how it's split into beats and where cues fall, but not the on-screen elements, which stay tied to the map. Letting it reword the screen is an open question; keeping it out means the map stays the single source of what's shown.
- **The merge is defensive.** It's tried on a copy first; bad cue targets are dropped, word cues clamped, pauses kept by beat id, and lost reveal and answer cues restored, so a sloppy reply can't hide content or leak an answer. Merged scenes are marked edited so regeneration keeps them, and the whole merge is one undo step.
- **One timeline for everything.** Exports use `timeline.ts`, the same times as the player and Storyboard; with measured lengths from read aloud they match what was heard. Captions are timed proportionally within each beat, since browser speech gives no word timings.
- **`voiceover.json` is the phase 6 contract:** beat ids `<scene>/<beat>` and text; the Python script's manifest will map the same ids to audio files and lengths.
**Alternatives:** letting the AI rewrite whole scenes, elements included (more freedom, but the screen could drift from the map and regeneration couldn't follow it); a timeline view of its own (beat times in the script and the exports covered the need for now).

## 2026-12-03 · The scene player plays presentations on a timeline
**Chose:** presentation phase 3. **▶ Play** (toolbar, Shift+F5, or *Play from here* in Storyboard) plays a map's scenes full screen; it's the production presentation, and Present (F5) stays the designer's slide preview. Details in `docs/presentation-plan.md` (Playing).
- **Timeline first.** `timeline.ts` (no browser APIs) computes scene, beat and cue times from the estimated speaking rate, replaced beat by beat by measured lengths; the player draws the presentation at time *t*, so seeking, skipping and playing are all the same operation. Word cues are placed proportionally through their beat.
- **Read aloud drives the clock** by holding at the end of each beat until the browser finishes speaking, then recording the real length. Browser speech gives no reliable per-word timing across browsers, so this is the most accurate clock available until the voiceover manifest (phase 6) supplies exact lengths through the same `measured` map.
- **Challenges play as in a video** (question, pause, answer), the same in live playback and the future video; the interactive version remains in Present and Practice.
- **One stage for Storyboard and the player** (`stage.ts`). It stays HTML for now: the plan's SVG painter is moved to phase 5, where video needs it, because the timeline and player don't depend on how a frame is painted. This revises the 2026-12-03 decision that phase 3 would build the SVG renderer.
**Bug fixed:** Storyboard's stage used the class `ks-stage`, which Present already uses for its slide area, so since phase 2 Present's slides were mis-sized and its footer (read aloud, auto-play, view toggles) was pushed off screen. The scene stage is now `ks-scene-stage`, and the "text only" layout class no longer collides with the text column (`ks-scene-layout-*`). A test now checks that Present's footer is visible.
**Alternatives:** advancing beat by beat without a timeline (simpler, but scrubbing, total length, captions files and video all need times); interactive challenges inside the player (they'd stop a video; kept to Present and Practice).

## 2026-12-03 · Storyboard mode edits the presentation
**Chose:** a **Storyboard** mode in Knowledge Spaces (Alt+S) for presentation phase 2: a scene list, a stage preview at the selected beat, the script with cue chips, and the scene's properties and elements in the side panel. Details in `docs/presentation-plan.md`.
- **Split and merge stay rebuildable where they can.** Splitting an unedited concept scene between notes parts, or merging two unedited concept scenes, records the parts or concepts in `source` and rebuilds from content, so the scenes keep following the notes and aren't marked edited. Everything else is split or combined as it is and marked edited. Mixed merges become `custom` scenes that remember what they cover (`source.covers`).
- **A concept's name is spoken with its first point**, so a continuation scene doesn't repeat it (it keeps the heading on screen and highlights the concept instead). This changed the generator's output slightly for split scenes only.
- **Layout and transition aren't edits:** regeneration never touches them, so changing them doesn't stop a scene from being rebuilt.
- **Custom scenes** detect changed content by fingerprinting what their refs and source point to.
- **The stage is an HTML preview** at 1600×900 scaled to fit, reusing Present's map arrangement. The plan's single SVG renderer (shared by live playback and video) is phase 3's job; building it now would have meant rendering the map twice while its look is still settling.
**Why:** the designer wanted control of scene size (decompose or combine) without losing the link to content; keeping the common cases rebuildable means most scenes keep updating when the notes change.
**Pane toggles:** the beat bar has show/hide toggles for the scene list (Alt+B, remembered per browser) and the side panel. The side-panel toggle goes through the shell's `shell.toggleSidePanel` command, so the shell's layout button and Storyboard's toggle always agree; with the shell's sidebar hidden too, the stage and script get the full width.
**Alternatives:** drag-and-drop reordering (buttons and arrow keys first; drag later if wanted); editing elements on the stage itself (later, once the SVG renderer exists).

## 2026-12-03 · Presentations live in the map file as scenes with a script
**Chose:** the next phase after developing and sequencing content is a presentation of **scenes**, each with a narration script split into beats and cues (reveal, highlight, map focus, answer, transitions) that can be played live and later rendered to video in the browser. Format and phases: `docs/presentation-plan.md`.
- **One file:** the presentation is an optional `presentation` section of the same JSON as the content. Only recorded audio is kept beside it.
- **References, not copies:** scene elements point to content (`item:<id>.notes#<n>`, `group:<id>.rationale`…) and may override text for that scene. Each scene stores a fingerprint of its source; changed content is flagged, deleted content leaves the scene orphaned and flagged. Regenerating rebuilds scenes not edited by hand and keeps splits, merges, order and hand-written scenes.
- **Scene size:** one scene per sequence step by default; the designer can split a scene at a beat or merge neighbouring scenes.
- **Cues are attached to script beats, not clock times.** Timestamps come from an estimated speaking rate, measured browser speech, or (later) real audio lengths.
- **Narration:** the first draft is the notes as written, made speakable; an AI prompt can revise it and its reply is merged back by id. Placement ("why now") notes are design commentary and left out of the draft.
- **Voice:** browser text to speech for now. A Python script will later produce the voiceover from an exported script; stable beat ids (`<scene>/<beat>`) and an audio manifest (file and length per beat) are the contract.
- **Video:** made in the browser. The player is a function of time and draws each scene as one SVG, so live playback and frame-by-frame export (WebCodecs) share one renderer. Until the voiceover exists, videos are silent with captions.
- **The map:** every scene keeps a map element for now; free-form scenes are an open question to revisit.
**Why:** content and presentation must not drift apart, and the designer asked for development and presentation in one file. References keep one source of truth; flags make drift visible instead of silent. Anchoring cues to the script lets timing survive a change of voice or speed, which matters because the voice will change from browser speech to a generated voiceover.
**Alternatives:** a separate presentation file pointing at the map (rejected by the designer: two files to keep together); copying content into scenes (simpler, but edits to concepts wouldn't reach the presentation); absolute timestamps on cues (breaks whenever narration timing changes); recording the screen for video (the browser's speech can't be captured, and real-time capture is slow and imprecise).
**Builds on** the 2026-12-01 plan for a production Present tool and a Compile tool: the scene player becomes the production presentation, Knowledge Spaces' current Present mode stays the designer's preview, and stand-alone HTML export is the Compile tool.

## 2026-12-02 · Present arranges the map for each slide
**Chose:** Present no longer draws the map at its saved Design positions. For each slide the map is rearranged (`GraphCanvas.setSlideArrangement`, used only by Present; the saved positions are untouched):
- **The open section** is laid out on its own with auto layout (its concepts and the links among them only), so its concepts sit close together instead of spread across the whole map.
- **The folded sections** are placed in presentation order: earlier sections before the open one and later sections after it. Two arrangements are tried and the one that can be shown larger in the slide's map pane is kept (ties favour the first): (a) along the flow (left and right of it for a left-to-right map, above and below for top-to-bottom), in columns layered by the links between sections so those links point forward; (b) across the flow, in rows on either side, read in order.
- **Links** whose target isn't ahead in the flow direction leave and enter across it (top and bottom of the boxes on a left-to-right map), so they don't loop around.
- The Design view frames the whole arranged map; the focused view (**M**) still zooms to the concept and its neighbours. Overview, review and summary slides keep the existing compact layout of all folded sections.
**Why:** on the saved layout the open section often sat in one corner with long gaps between its concepts, and folded sections sat wherever their concepts had been, so slides were small and hard to read. Arranging per slide keeps the current section large and shows where it sits in the sequence.
**Alternatives:** a fixed arrangement (always columns beside the open section), rejected because a tall map pane then shrinks a wide map; zooming into the saved layout, rejected because the saved layout isn't compact per section.

## 2026-12-02 · Present expands the slide's own section and folds the rest
**Chose:** on every slide, in both map views, the section the slide is about is expanded and every other section is folded, whatever is folded in Design mode. A concept or challenge slide expands its concept's section, and a section slide its own. Slides about no single section (overview, reviews, summary) show every section folded. The focused view (**M**) differs only in also zooming to the concept and dimming unrelated concepts. Design mode's folding is left as it was: it's a working aid for the designer, not part of the presentation.
**Why:** the learner sees the concepts being discussed in full and the rest of the map as labeled sections, so a large map stays readable without losing where the current section sits.
**Replaces** an earlier version the same day that expanded every section, and the 2026-11-30 "Present shows the Design view of the map" behavior of keeping Design mode's folding on slides.

## 2026-12-02 · Layout buttons for the sidebar, Output panel and side panel
**Chose:** three buttons at the right end of the tab bar, as in VS Code: **Toggle Sidebar** (Ctrl+B), **Toggle Output Panel** (Ctrl+J) and **Toggle Side Panel** (Ctrl+Alt+B). Each icon is filled while its pane is showing, and the tooltip says Show or Hide. Shell contract addition: `TabLifecycle.sidePanel` (`SidePanelControl`: `visible`, `setVisible`, optional `title`). A tab that has a right-hand panel returns it; the shell then shows the right button and enables `shell.toggleSidePanel` while that tab is active, and hides the button for other tabs. The tab bar now always shows (it held only tabs before, and disappeared with none open).
**Knowledge Spaces:** the side panel (inspector) uses it. Hiding it gives the map, Matrix or Glossary the full width; the choice is remembered per browser. On screens narrower than 760px, where it used to be unavailable, it now floats over the map and starts hidden.
**Alternatives:** a toggle in each app's own toolbar (rejected: every app with a right panel would reinvent it, and it wouldn't sit next to the sidebar toggle); the shell owning the right panel (rejected for now: only Knowledge Spaces has one, and its content and width are app-specific).

## 2026-12-02 · D446 Adult Health II knowledge units become 51 Library maps
**Chose:** the course's knowledge-unit inventory (51 assigned Lewis and Lilley chapters, 369 lectures, 2,263 units) is converted into one map per chapter under `library/knowledge-spaces/courses/d446-adult-health-ii/<section>/`, following the course's seven sections. In each map a lecture is a section, a unit is a concept (a hand-written 2–6 word name as the label, the unit's full wording and its focus tag as the notes), and the unit prerequisites are the links. The teaching order is the lecture order, adjusted only where a prerequisite comes later. One link to a missing unit was dropped and 32 links already implied by others were removed. The maps were laid out by the app's own auto layout. The source (with the Study Notes document ids removed), the names and the converter are in `tools/d446/` so the maps can be rebuilt. Ids are `kst-d446-<book>-<chapter>`.
**Why a course folder:** these maps follow a syllabus (chapter by chapter, in the course's sections), unlike the topic maps under `nursing/<body system>/`; mixing them would scatter a course across body-system folders and bury the topic maps.
**Also:** Library folders holding more than 8 maps start collapsed (with a count) until opened; the sidebar remembers what the user opens or closes.
**Not yet:** pedagogical rationale, glossaries and challenges for these maps. Because they're kept in a public repo, they're visible to anyone.

## 2026-12-01 · Knowledge Spaces' Present mode is a development preview
**Chose:** Present mode in Knowledge Spaces is a development tool: it shows the designer how the presentation design behaves (sequence, sections, rationale, challenges and their placement, narration, auto-play) while the map is being built. It is not the production presentation. A separate **Present** tool will deliver the finished presentation, and a **Compile** tool will generate a stand-alone presentation exportable as a web page or other formats.
**Implications:** design-facing extras in Present mode (rationale callouts, the map view toggle, development toggles) don't need to be production-polished. Presentation behavior that the production tools will need (challenge placement, narration and auto-play settings, the slide sequence) should stay as data on the space or in clearly separable code, so Present and Compile can reuse it instead of reimplementing it.
**Replaces** the earlier plan for a general "Presentation app" that would reuse Present mode.

## 2026-12-01 · Read aloud and auto-play in Present mode
**Chose:** Present has **Read aloud** (S) and **Auto-play** (P) in the footer. Read aloud uses the browser's built-in speech (Web Speech API, `speechSynthesis`); it reads each slide's heading, notes, rationale (when shown), section summaries, challenge scenarios, questions and options, and, after answering, the verdict, model answer and explanation. A speed choice (0.75–1.5×) and a voice list (the page's language first) appear while it's on; read-aloud, speed and voice are remembered per browser. Auto-play moves to the next slide when the reading finishes, or after an estimated reading time when read aloud is off. On challenge slides it waits for the learner to answer (and, for case and flashcard questions, to rate themselves), reads the feedback, then continues. It stops at the last slide; any key or button still works while it runs. The text spoken is built from the slide data (`narration.ts`, `speechFor`), not scraped from the page, so labels styled in capitals aren't spelled out. Long text is split into sentence chunks, because some browsers cut off long utterances.
**Why:** learners can listen while looking at the map, review hands-free, or use the deck on their own; read aloud also helps learners who prefer or need audio.
**Alternatives:** a cloud text-to-speech service (better voices, but needs keys, a server and sending content out); recorded narration per slide (best quality, but a lot of authoring). Voice quality depends on the device: system voices vary by browser and operating system. The button is hidden where the browser has no speech support; auto-play still works silently.

## 2026-12-01 · Designers choose when Present shows challenges
**Chose:** `space.challengePlacement` is `"concept"` (default: right after each concept's slide), `"section"` (gathered into a "Review: <section>" block at the end of each section) or `"end"` (one "Final review" before the summary). It's set in the Design side panel (Challenges, with nothing selected), is undoable, and travels in the JSON and the AI round trip. Section and final reviews open with a slide giving the number of questions and concepts; each question's kicker names the review, and its heading names the concept it checks. **C** still shows or skips all challenge slides.
**Why:** each placement serves a different purpose. Right after a concept checks understanding while it's fresh; after a section adds a short delay and mixes the section's concepts (retrieval practice with some spacing and interleaving); at the end works as a cumulative review. Practice mode is unaffected: it always follows the learner's knowledge state.

## 2026-12-01 · Challenges on every concept; Practice mode places and advances learners
**Chose:** `items[].challenges` holds questions that check a learner has mastered a concept. Four types: `mcq` (one correct option), `sata` (select all that apply, all-or-nothing marking, as on the NCLEX), `case` (a scenario and question; the learner writes or thinks an answer, sees a model answer and rates themselves) and `recall` (a flashcard with self-rating). Options carry a `why`, and every challenge an `explanation`. They're edited in the Design side panel (add, reorder, change type, preview as a learner; problems are flagged), travel through JSON export, the AI round trip and both AI prompts, and can be generated for a whole map with **Copy prompt to generate challenges…** and pasted back with **Add challenges from AI**. The importer accepts common variants (`question`, `choices`, `correct` as indexes, `flashcard`, `front`/`back`) and skips unusable challenges with a note.
**Present:** each concept's challenges follow its slide as interactive "Check your understanding" slides; **C** shows or skips them; answered cards keep their state when going back; the summary slide shows the score.
**Practice mode (Alt+P):** questions on the left, the map on the right lighting up. The learner answers challenges for concepts in the outer fringe of their knowledge state (core before digressions, teaching order, never the same concept twice in a row when there's a choice). A concept is mastered when all its challenges have been answered correctly, which unlocks what builds on it. Concepts without challenges can be marked mastered by the learner or skipped. **Placement check** finds a starting state quickly, KST-style: it asks about the concept whose answer settles the most others (a correct answer implies its prerequisites are mastered; a wrong one implies its dependents aren't), then sets the state. The knowledge state and correct answers are saved per space in this browser (`progress:<space id>`) and shared with Explore mode, which previously reset on every open.
**Why:** a knowledge state should come from evidence, not self-marking; challenges supply it, and KST's prerequisite structure makes placement efficient. Self-rated types (case, recall) keep room for open-ended clinical reasoning that multiple choice can't capture.
**Alternatives:** a separate quiz app (rejected: the questions belong to concepts and travel with the map); probabilistic assessment (the full KST stochastic approach, possible later); requiring only one correct answer for mastery (rejected: two independent checks are stronger evidence).
**Library maps:** all five nursing maps now have two challenges per core concept (different types, at least one marked) and one per digression: 323 in all. Correct options are spread evenly across positions.

## 2026-12-01 · Library maps are downloaded on demand, not bundled
**Chose:** the app no longer contains the Library's map content. At build time a Vite plugin (`knowledgeLibrary` in `vite.config.ts`) reads `library/knowledge-spaces/` in the repo, builds a small index (path, title, description, id, concept count and a content fingerprint) that the app imports as `virtual:ks-library`, and copies the files into `dist/library/knowledge-spaces/`. The deployed site therefore serves the repo's files. Opening a Library map downloads just that file (`fetch` with `cache: "no-cache"`); nothing is downloaded when the app loads. The dev server serves the files straight from the repo folder.
**Fingerprint:** `contentKey` is now a short hash (53-bit, cyrb53-style) of the content, so the index stays tiny while the sidebar can still show **Added** or **Differs** without downloading anything.
**Trade-offs:** the app is about 200 KB smaller (≈860 KB), and adding maps no longer grows it. A saved copy of `index.html` opened from disk can list the Library but can't open it; it says so and points to the web address. Each file is downloaded when it's opened (or when Replace is chosen), so opening needs a connection.
**Alternatives:** fetching from `raw.githubusercontent.com` or the GitHub API (new maps would appear without a deploy, but the listing would need an API call that's rate-limited to 60 an hour per visitor, and it would break if the repo became private); downloading the index at runtime too (no benefit, since the index and the files come from the same deploy).
**Replaces** the earlier same-day decision to bundle the map files into the app.

## 2026-12-01 · A Library and local folders for Knowledge Spaces maps
**Chose:** the maps kept in the claude.ai Project (`knowledge-spaces/…`) are mirrored into the repo at `library/knowledge-spaces/`. The sidebar shows them in a **Library** section as a folder tree, and **Open from Library…** (Alt+O) offers them in a quick pick. A **Local folder** section opens a folder on the user's computer with the File System Access API (Chrome, Edge). The folder is remembered in IndexedDB, and permission is asked again after a reload. Other browsers fall back to a folder picker (`<input webkitdirectory>`) that lasts for the session only.
**Matching:** each library or folder file is compared with the user's spaces by a content fingerprint (`contentKey`) that ignores positions and fold state. Rows show **Added** when the user's copy matches and **Differs** when it doesn't. Opening a matching file just opens the space. Opening a different version shows the usual Replace (undoable) / Import as Copy dialog, plus **Open Mine**. The same path (`bringIn`) now handles file imports, so importing an identical file opens the existing space instead of asking.
**Alternatives:** fetching from the Project at runtime (not possible: the Project has no public API reachable from a static GitHub Pages site, and it would need the user's claude.ai sign-in).
**Maintenance:** new or updated maps must be written to both the Project and `library/knowledge-spaces/`.

## 2026-11-30 · A first import keeps the file's space id
**Bug fixed:** importing a file for the first time gave the space a new random id, so importing a later version of the same file never matched it. **Replace** wasn't offered, and a duplicate was created. Now a first import keeps the file's `space.id`, and **Import as Copy** still gets a fresh id. Spaces imported before this fix keep their random ids: import the file once more, delete the older copy, and later versions will offer Replace.

## 2026-11-30 · Present shows the Design view of the map; AI builds the glossary
**Map on slides:** Present mode now shows the map as it looks in Design mode by default. Nothing is dimmed, and groups are folded only as they're folded in Design (since 2026-12-02, the slide's own section is expanded and the others folded instead). The current concept is highlighted, and a section slide outlines its concepts. On large maps, the view frames the current concept's section so labels stay readable, with the rest of the map around it; wheel-zoom and drag still work. **M**, or the footer toggle, switches to the earlier focused view: other groups folded, unrelated concepts dimmed, mastered concepts colored, zoomed to the concept and its neighbors.
**Glossary with AI:** Glossary mode has a **Copy prompt to generate the glossary…** button (**…to find more terms** once a glossary exists). The prompt contains every concept's name and notes in teaching order, plus the terms already defined, and asks any AI model to return a JSON list of new terms using the text's exact wording, with aliases for abbreviations and plurals. The reply pastes into Bulk add. After merging, any term that doesn't appear word-for-word in the notes is reported in Output, because it would never be underlined. The rationale text is left out of the prompt: glossary usage, underlining checks and the glossary slides count concept names and notes only.
**Why:** the designer wanted slides to match the map they built. A whole-map fit on a large map is unreadable, so framing the section keeps the Design look without shrinking labels to nothing. For the glossary, the per-term "define these" prompt needed terms to be listed first. Generating from the full text covers maps imported without a glossary.

## 2026-11-30 · Pedagogical rationale is part of the map
**Chose:** optional text fields for the designer's reasoning, at three levels:
- `space.rationale`: the organizing principle behind the sections and their order.
- `groups[].rationale` and `groups[].placement`: why a section's concepts belong together, and why the section comes where it does.
- `items[].placement`: why a concept is taught at its point in the sequence.

They're edited in the Design side panel. A section's panel shows its context (position, which sections it builds on and leads into), and a concept's panel shows the concepts before and after it, so the rationale is written against the real structure. The Groups panel lists missing rationale. Present mode shows the rationale as labeled callouts: "How it's organized" on the overview slide, "Why these belong together" and "Why it comes here" on section slides, and "Why now" on concept slides. **W** toggles them. The fields go through JSON export, import and the AI round trip. Both AI prompts ask models to write the rationale and keep it current, grounded in actual prerequisites, and to say when an order is a choice rather than forced. Applying an optimized sequence logs a reminder to review the placement notes. The guide and worked example are in `docs/pedagogical-rationale.md`, starting with the coagulation map.
**Why:** prerequisites say what's *possible*, but grouping and most ordering decisions are design choices. Writing them down makes the design reviewable, helps an AI extend it consistently, and gives learners an advance organizer.
**Alternatives:** putting the rationale in concept notes (rejected: it mixes design commentary into slide content and can't be hidden); a separate design document (rejected: it drifts from the map); generating rationale automatically from the structure (possible later as a draft aid, but the reasons are pedagogical judgments the structure alone can't supply).

## 2026-11-30 · Concept boxes fit their full label; auto layout packs tightly
**Chose:** a concept box is sized from its measured label: text wraps at about 176px, words that are too long are hyphenated, and the box grows in height to fit every line. Labels are never truncated. `measure.ts` does the measuring (canvas text metrics, cached), and the map and auto layout both use it. Auto layout is now size-aware and compact:
- Layers come from the longest prerequisite path, and each layer is only as deep as its largest box.
- Sources are pulled forward to just before their first dependent.
- Grouped concepts move within their slack toward their section's median layer, so each section is shorter.
- Barycenter sweeps reduce crossings (or teaching order is used, with `followSequence`).
- Section lanes are packed skyline-style: a lane slides into free space left by earlier lanes in the layers it spans. Five lane orders are tried and the smallest result is kept.
- Gaps are tighter.

On the coagulation map this cut the area by about 35% left-to-right and 41% top-to-bottom, and the number of truncated labels went from 24 to 0.
**Existing maps** keep their saved positions until **Auto layout** is clicked. The box sizes update right away, so a hand-placed map may need a nudge.
**Alternatives:** fixed-size boxes with truncation and tooltips (the old behavior, which hid text); a general-purpose graph layout library (dagre or ELK), rejected because of bundle size and because neither knows about section lanes.

## 2026-11-30 · Glossary with hover definitions in Present mode
**Chose:** `space.glossary` is a list of `{ id, term, definition, aliases? }`, stored in the space JSON (export, import and the AI round trip). In Present mode the first mention of each defined term on a slide (in notes and the title-slide description) is underlined. Hovering, focusing (Tab) or tapping it shows a popup with the definition; Escape closes the popup before it would exit the presentation. Closing **Glossary** slides list the defined terms used in the deck, 12 per slide.
**Matching:** whole words, case-insensitive. The exception is single-word forms with two or more capitals (INR, vWF, GPIIb/IIIa), which match exactly so "PT" doesn't match ordinary words. Aliases cover abbreviations, expansions and plurals, and the longest form wins.
**Maintenance:** a Glossary mode with a filterable table (term, aliases, definition, where used). It flags missing definitions, duplicates and unused terms, and suggests undefined abbreviations from the notes. It also has bulk add ("Term: definition" lines or a JSON list; existing terms are updated), an AI prompt for defining terms whose reply pastes into bulk add, and Markdown export. In Design mode, each concept lists the glossary terms in its notes, and *Define selected text* adds a term from a selection. Every edit is undoable.
**Alternatives:** inline markup in notes (such as `[[term]]`), rejected because it adds syntax authors and AI models must maintain; one shared glossary across spaces (possible later).

## 2026-11-30 · Applying an optimized sequence rearranges the map
**Chose:** by default, **Apply** in Matrix mode also re-runs auto layout with `followSequence`. Section lanes are ordered by first appearance in the new sequence, and concepts within each column are stacked in teaching order, so Design and Explore visibly reflect the plan. A checkbox keeps the manual layout instead. The sequence change and the layout change are one undo step.

## 2026-11-30 · Dependency structure matrix for planning the sequence
**Chose:** a Matrix (DSM) mode beside Design and Explore. Rows and columns are concepts in teaching order, and a mark at (row, column) means "row requires column" (the row-reads-inputs convention). Section blocks are shaded on the diagonal. A Sections view aggregates links between sections and flags backward ones (a section relying on a later section).
**Why it optimizes secondary goals:** the prerequisite relation is acyclic and the sequence is a topological order, so the concept matrix is always lower-triangular, with no feedback marks to remove. The optimizer instead scores valid orders on:
- **span:** the sum of prerequisite-to-use distances, which favors short gaps;
- **section switches:** which favor contiguous sections.

There are three weightings: *Keep sections together*, *Shortest gaps* and *Balanced*. The search is greedy list scheduling plus local search: single-concept moves within each concept's feasible window, and whole-section block moves for the section-aware goals. Several starting orders run within a time budget of about 0.4 seconds. Results are previewed with current-versus-proposed metrics, and **Apply** is one undo step.
**Also:** "Minimum stages" (the longest prerequisite chain) is shown as a lower bound on depth. A session roadmap splits the order by concepts per session, optionally at section boundaries, and can be copied as Markdown. Session settings are per-browser preferences, not part of the space data.
**Alternatives:** an exact solver (the constrained linear arrangement problem is NP-hard); automatic clustering to suggest sections (possible later).

## 2026-11-30 · Map direction, groups and folding
**Direction:** `space.orientation` is `"lr"` (default) or `"tb"`. Switching transposes positions with scaled spacing instead of re-running layout, so manual arrangements survive. Edges, ports, layout and slides all follow the direction.
**Groups:** `space.groups` (`{ id, label, collapsed? }`) and `item.group` divide the domain into sections. They're for structure and presentation only. They don't change the surmise relation, states or paths, and links may cross groups. Auto layout gives each group its own lane (a band across the prerequisite layers), so sections never overlap.
**Folding:** a folded group is drawn as one summary node. Edges to its members are merged, and in Explore it shows progress ("3/7 mastered"). Fold state is saved as a view preference and isn't an undo step. In Present, the overview and summary show every group folded; each section or concept slide unfolds only its own group. A section slide opens each group ("Section 2 of 6", or "Continuing section" when the sequence returns to one).
**Alternatives:** grouping as a separate outline view, or groups that constrain the sequence. Rejected for now: groups on the map keep one source of truth, and the sequence still follows prerequisites first.
**Also:** the inspector can be resized by dragging its left edge; the width is saved per browser.

## 2026-11-30 · Digressions are items outside the goal domain
**Chose:** concepts can be marked `kind: "digression"` (optional enrichment). A digression may have prerequisites (usually the concept it extends), but no core concept may depend on it. This is enforced when linking, when changing an item's type, and on import, where an offending "digression" becomes core.
**KST basis:** with that rule the core concepts are closed downward, so the trace (projection) of the full knowledge structure onto the core domain is exactly the structure of the core items alone. Knowledge states, learning-path counts, Explore progress ("goal reached") and Present step numbers use that trace. Digressions sit around it as optional branches.
**Present:** digression slides are labeled "Digression · optional enrichment" and appear right after the concept they extend. **D**, or the footer toggle, shows or skips them mid-presentation.
**Alternatives:** keeping digressions outside the map as notes attached to a concept. Rejected because digressions can have their own prerequisites and belong on the map visually.

## 2026-11-30 · Shell contract: `shareText` and `registerAIExport`
**Chose:** two additions to `ShellAPI`.
- `shareText({ title, text, filename })` offers Copy to Clipboard or Download in one standard dialog. It falls back to a download if the clipboard is blocked.
- `registerAIExport({ exportForAI })` lets each app contribute a Markdown section to **Export Workspace for AI Session…** (command palette and Welcome tab). The shell adds a header telling the AI to read first, wait for a request, and return changes in each section's format.
**Why:** taking work back into an AI session is a cross-app need. Every app should describe its own data and how changes come back, and the shell assembles the package.

## 2026-11-30 · Round trip for knowledge spaces goes through the same JSON
**Chose:** Export for AI packages the continuation instructions (`docs/ai-prompt-continue-knowledge-space.md`, bundled at build time), a readable outline and the import-format JSON with the space id. On import, a matching `space.id` offers **Replace** (one undo step) or **Import as Copy**. The importer picks the first fenced JSON block that contains `items`, so an AI reply, or the exported package itself, can be imported directly.
**Why:** one format for export, AI generation and import keeps things simple. Stable ids let revisions replace the original instead of piling up copies.

## 2026-11-30 · AI-generated maps come in through the JSON importer
**Chose:** a written prompt (`docs/ai-prompt-knowledge-space.md`) tells any model to output the same JSON format as Workbench's export. The app bundles the prompt from that file for its Copy AI Prompt command. The importer is forgiving: it strips code fences and chat text, lays out maps without coordinates, skips bad links with notes in Output, and names the concepts in any loop.
**Alternatives:** calling an AI API from the app.
**Why:** no API keys or server, it works with whichever model the designer prefers, and the file is a reviewable artifact before import.

## 2026-11-30 · Knowledge Spaces v1 models quasi-ordinal spaces only
**Chose:** a knowledge space is defined by a prerequisite (surmise) relation that is a partial order. An edge means "A must be learned before B". Knowledge states are the prerequisite-closed sets of concepts.
**Alternatives:** general knowledge spaces with alternative prerequisites ("A *or* B before C"), via surmise systems or by listing states directly.
**Why:** this is the most common case in instructional design, it's easy to draw and explain, and it keeps states, fringes and learning paths cheap to compute. Loops are rejected. Links implied by other paths are flagged as redundant (the Hasse diagram view). States are enumerated up to 20,000, after which only a lower bound is shown.

## 2026-11-30 · Knowledge Spaces stays self-contained for now
**Chose:** each concept's notes live inside the knowledge space, not in Text Editor files.
**Alternatives:** link concepts to files in the Text Editor.
**Why:** linking needs apps to talk to each other, which the contract doesn't support yet. Revisit when there's a second reason for cross-app links, likely the Presentation app.

## 2026-11-30 · Present mode lives inside the Knowledge Spaces app
**Chose:** Knowledge Spaces has its own Design / Explore / Present modes. Present mode builds slides from the instruction sequence (title, overview map, one slide per concept with a highlighted map, summary) and uses the browser Fullscreen API on the app's own tab element.
**Why:** the designer wanted to design and present from one tool. This needs no new shell capability. A general Presentation app can still come later.

## 2026-11-30 · Added `--success` and `--warning` theme tokens
**Why:** Knowledge Spaces needs a "mastered" color and a caution color that work in light and dark themes. Other apps should use these too, not hard-coded colors.

## 2026-11-30 · Sub-apps are in-process modules, not iframes
**Chose:** each sub-app is a TypeScript module that renders into DOM elements the shell gives it.
**Alternatives:** iframes per app; module federation.
**Why:** every app is ours, so we don't need isolation. In-process apps share the theme, keyboard handling and dialogs with no messaging layer. The contract in `types.ts` only exposes DOM elements and callbacks, so a later move to iframes is still possible.

## 2026-11-30 · No UI framework in the shell
**Chose:** plain TypeScript and DOM for the shell.
**Alternatives:** React, Svelte, Vue.
**Why:** the shell is a small, stable frame. Staying framework-free means each sub-app can use whatever suits it, or nothing, without the shell forcing a choice.

## 2026-11-30 · CodeMirror 6 for text editing
**Chose:** CodeMirror 6.
**Alternatives:** Monaco (VS Code's editor); a plain `<textarea>`.
**Why:** it's modular and much smaller than Monaco, bundles into a single file cleanly and works well on mobile. A textarea lacks syntax highlighting, search and line numbers.

## 2026-11-30 · Storage is browser localStorage
**Chose:** each app gets namespaced key/value storage backed by localStorage, with an in-memory fallback.
**Alternatives:** IndexedDB; a backend; GitHub as storage.
**Why:** it's the simplest thing that works on GitHub Pages. The trade-offs are a limit of about 5 MB per site and data that stays on one browser. Revisit when the presentation app needs images, which will likely mean IndexedDB, or when sync becomes a goal.

## 2026-11-30 · Single-file build, deployed to GitHub Pages via Actions
**Chose:** Vite with `vite-plugin-singlefile` and `base: "./"`, deployed by a GitHub Actions workflow.
**Why:** relative paths work at `/<repo>/`, and a single-file build can be previewed anywhere.

## 2026-11-30 · Unsaved edits are kept as drafts
**Chose:** dirty editor contents are written to storage as drafts (debounced, and flushed when the page hides). Closing a dirty tab asks Save / Don't Save / Cancel.
**Why:** a browser tab can be closed or reloaded at any time. This mirrors VS Code's "hot exit".
