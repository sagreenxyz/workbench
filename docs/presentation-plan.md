# Presentations from knowledge spaces

Knowledge Spaces already covers developing content (concepts, links, notes, glossary, rationale, challenges) and sequencing it. This plan adds the next phase: turning that content into a **presentation made of scenes**, each with a narration script and timed cues (reveals, highlights, map moves, transitions), which can be played live and, later, rendered to video in the browser.

Decisions behind it are in `decisions.md` (2026-12-03). This document holds the data format and the phases.

## Principles

1. **One file.** The presentation is an optional `presentation` section inside the same map file as the content. Recorded audio is the only thing kept outside it: in the voiceover folder, and in the browser once imported (see Voiceover).
2. **Scenes point to content; they don't copy it.** A scene element says "concept i2's notes, part 3", not the text. Editing a concept updates its scenes. A scene can override text for itself only; the original stays the source.
3. **Changes are flagged, never silently overwritten.** Each scene stores a fingerprint of the content it was built from. If that content changes, the scene shows as *changed*; scenes pointing to deleted content show as *orphaned*. Regenerating updates scenes you haven't edited by hand and leaves edited ones alone (still flagged).
4. **Cues are attached to the script, not to clock times.** Timestamps are worked out: from an estimated speaking rate while drafting, from the browser's speech when read aloud, and from real audio lengths once a voiceover exists. Changing voice or speed keeps everything in sync.
5. **The player is a function of time.** It draws "the presentation at time t". Live playback advances t in real time; video export steps t frame by frame. The player and the video draw scenes with the same stage, so they look the same and cues land on exact frames.
6. **Beat ids are a contract.** Every beat has a stable id (`<scene id>/<beat id>`). The voiceover script, the voiceover tool's manifest and the recordings use these ids.

## Data format

```jsonc
"presentation": {
  "version": 1,
  "settings": {
    "aspect": "16:9",          // "16:9" | "4:3" | "1:1"
    "wpm": 150,                // speaking rate for estimated timings
    "transition": { "type": "fade", "ms": 400 }
  },
  "scenes": [
    {
      "id": "sc-concept-i2",
      "kind": "concept",       // title | overview | section | concept | challenge | review | summary | custom
      "source": { "items": ["i2"] },   // what the scene covers (see below)
      "hash": "1f3a…",          // fingerprint of that content when the scene was built
      "edited": true,           // set when edited by hand; regenerate won't rebuild it
      "layout": "map-right",    // map-right | map-full | text
      "elements": [
        { "id": "h", "type": "heading", "ref": "item:i2.label" },
        { "id": "i2-n1", "type": "text", "ref": "item:i2.notes#1" },
        { "id": "i2-n2", "type": "bullet", "ref": "item:i2.notes#2", "hidden": true },
        { "id": "map", "type": "map", "focus": ["i2"] }
      ],
      "script": [
        { "id": "i2-n1", "text": "Injured vessels constrict right away, slowing blood loss.",
          "cues": [{ "do": "highlight", "targets": ["i2"] }] },
        { "id": "i2-n2", "text": "This works alone only for small vessels.",
          "cues": [{ "do": "reveal", "target": "i2-n2" }] }
      ],
      "transition": { "type": "fade", "ms": 400 }
    }
  ],
  "voiceover": {                // optional: added by importing a voiceover (see Voiceover)
    "version": 1, "engine": "edge", "voice": "en-US-AvaNeural", "imported": "2026-12-03T19:40:00Z",
    "beats": { "sc-concept-i2/i2-n1": { "ms": 3820, "hash": "9c1e…", "words": [0, 410, 880] } }
  }
}
```

### Source

`source` says what content a scene covers. It's how regeneration, split and merge work.

| Field | Meaning |
|---|---|
| `items` | Concept ids, in sequence order. One by default; several after a merge. |
| `parts` | Optional: which notes parts of those concepts, as `"<item>#<n>"`. Set after splitting a concept across scenes. |
| `group` | A section id (section opener and section review scenes). |
| `challenge` | `"<item id>/<challenge id>"` for a challenge scene. |
| `key` | Generated scenes only: the plan key the scene came from (`title`, `overview`, `section:<group>:<n>`, `concept:<item>`, `challenge:<item>/<challenge>`, `review:<group or end>`, `summary`). Regeneration matches on it. |
| `covers` | After a merge: the other plan keys the scene now covers, so regeneration doesn't add them back. |

### Elements

| Type | Shows | Typical ref |
|---|---|---|
| `heading` | Scene heading | `item:<id>.label`, `group:<id>.label`, `space.title` |
| `text` | A paragraph | `item:<id>.notes#<n>`, `space.description` |
| `bullet` | One bullet | `item:<id>.notes#<n>` |
| `list` | A list (for example, a section's concepts) | `text` lines |
| `callout` | A labelled box (rationale and similar) | `group:<id>.rationale`, `space.rationale` |
| `challenge` | A question, then its answer and explanation | `challenge:<item>/<challenge>` |
| `map` | The map, arranged as in Present; `focus` lists concept or section ids | — |

An element either has a `ref` (live content) or its own `text` (written for the scene). If it has both, `text` is an override and the ref is kept so changes can still be flagged. `hidden: true` means it starts hidden and is shown by a cue.

**Notes parts.** A concept's notes are split the same way Present renders them: each paragraph (lines separated by a blank line) and each bullet (`- `, `* `, `• `) is one part, numbered from 1. `item:i2.notes#3` is the third part.

### Script and cues

- `script` is a list of **beats**, about one sentence or bullet each. A beat has an `id`, `text` (what's spoken) and optional `cues`.
- A **cue** has `do` and a target:
  - `reveal` / `hide` an element (`target`);
  - `highlight` concepts or sections on the map (`targets`);
  - `focus` the map on concepts or sections (`targets`);
  - `answer` shows a challenge element's answer (`target`).
- `at` says when in the beat the cue fires: `"start"` (default), `"end"`, or a word index (0-based) within the beat's text.
- A beat can have `pause` (milliseconds of silence after it), for example to let a viewer think before an answer is shown.
- The scene's `transition` is how it enters. Types: `cut`, `fade`, `slide`.

### Timing

Duration of a beat = speaking time + its `pause`. Speaking time is the recorded voiceover's length where there is one (and the beat's text hasn't changed since), otherwise the estimate from the word count and `settings.wpm`; while the player reads aloud with the browser's voice, measured lengths replace both for the session. A scene lasts as long as its beats plus its transition. Timestamps for every cue follow from that, so they are never stored by hand.

## Generating the draft

**Generate draft presentation** builds scenes from what's already in the map:

- **Title:** the map's title and description.
- **Overview:** a "big picture" scene listing the sections, with the map's rationale as a callout.
- **Section openers:** one per section the first time the sequence enters it, with its label and "why these belong together" rationale.
- **Concepts:** one scene per concept in teaching order (digressions included, marked optional). Paragraphs are shown from the start; bullets start hidden and are revealed as their beat begins. The concept is highlighted on the map at the first beat.
- **Challenges:** placed as `challengePlacement` says (after each concept, each section, or at the end, with review scenes). A challenge scene reads the scenario and question, pauses, then shows the answer and explanation, so it works in a video as well as live.
- **Summary:** the sections and number of concepts covered.

The narration is the notes as written, made speakable (bullets become sentences, symbols like → are spoken as words). The "why now" and "why it comes here" placement notes are design commentary and are left out; they can be added to a scene by hand.

**Running it again** keeps the structure you've made (splits, merges, hand-written scenes, order) and:

- rebuilds scenes whose content changed and that you haven't edited;
- leaves edited scenes alone but flags them as changed;
- adds scenes for new concepts, sections and challenges in their place in the sequence;
- keeps scenes whose content was deleted, flagged as orphaned, until you delete them.

**AI round trip.** An AI can rewrite the draft narration for speaking; see Narration with AI below.

## Split and merge (scene size)

- **Split:** cut a scene before a beat; beats from that point move into a new scene after it.
  - An unedited concept scene is split between notes parts, `source.parts` records which parts each half covers, and both halves are rebuilt from content, so they stay in step with the notes and aren't marked edited. A concept's name is spoken with its first point, so the split can't fall between them; the second half keeps the heading on screen and highlights the concept on its first beat.
  - Any other scene (edited, or a challenge, section and so on) is split as it is: elements that only appear later leave the first half, elements already shown stay shown in the second, and both halves count as edited. Splitting a challenge scene between question and answer is the typical use.
- **Merge:** join a scene with the next one.
  - Two unedited concept scenes become one concept scene rebuilt from both concepts (and their parts), not marked edited.
  - Anything else is combined as it is: elements and beats are appended with ids kept unique (cues follow renamed elements), the maps merge into one map focused on both, and the result counts as edited. Scenes of different kinds become a `custom` scene; `source.covers` keeps what both covered.
- A merged scene whose concepts aren't next to each other in the teaching order, or that spans sections, gets a note in the side panel, not an error.
- Each is one undo step, and regeneration keeps them.

**Edited.** Changing a scene's elements or script marks it edited (regeneration then leaves it alone). Its layout and transition are presentation choices that regeneration never touches, so changing them doesn't. *Rebuild from content* discards a scene's edits. A `custom` scene's change detection uses a fingerprint of what its refs and source point to, since there's no builder to compare with.

## Storyboard mode

The Knowledge Spaces mode where presentations are edited (Alt+S, or **Storyboard** in the mode switch):

- **Scene list** (left): number, kind, title, start time and flags (edited, changed, orphaned). Buttons: add a scene of your own, split before the selected beat, merge with the next scene, move up or down, delete. Arrow keys move through the list.
- **Stage** (centre): the scene as it looks during the selected beat, at 1600×900 scaled to fit, with the map arranged as in Present (the focused concepts' sections open, the rest folded) and the highlighted concept marked. *Show hidden elements* draws elements that aren't shown yet as dashed ghosts.
- **Beat bar:** previous and next beat, scene length, *Play scene* (reads the beats aloud with the browser's speech, moving the stage along), show hidden, and toggles that show or hide the scene list (Alt+B, remembered per browser) and the side panel (Ctrl+Alt+B, the same as the shell's right-hand layout button).
- **Script:** each beat's narration (editable), estimated length, cues as chips (add: Show, Hide, Highlight, Frame map on, Show answer; at the start or end of the beat), pause after it; speak, move, add, split here, delete.
- **Side panel** (tabs: Scene, Narration, Voiceover, Video, Export, Settings): the scene's kind, what it covers, status and notes, *Rebuild from content*, layout, transition; its elements (text from the map or own wording with *Use the map's text*, callout label, starts hidden, move, delete, add); presentation settings (speaking rate, default transition, aspect).
- Every change is undoable; a typing session in one field is one undo step.

## Playing (the scene player)

**▶ Play** in the Knowledge Spaces toolbar (shown once a map has a presentation), Shift+F5, or *Play from here* in Storyboard plays the scenes full screen. It's the production presentation; Present (F5) stays the designer's slide preview.

- **A function of time.** `timeline.ts` works out when every scene, beat and cue happens; the player draws the presentation at time *t* (`stateAtTime`). Scrubbing, skipping and playing all just move *t*.
- **Silent:** *t* runs in real time over the estimated timings, with captions of each beat.
- **Read aloud:** each beat is spoken from its start with the browser's voice (the speed and voice chosen in Present). The clock holds at the end of a beat until speaking has finished, and the measured length replaces the estimate for the rest of the session, so later timings move to match. Changing the speed clears the measurements.
- **Cues** fire at their times: at the start of a beat, at its end (when speaking ends), or at a word, placed proportionally through the beat. Newly shown elements fade in; the map recolours on a highlight and re-arranges only when its focus changes.
- **Transitions:** the old scene stays underneath while the new one fades or slides in over the transition's length; a cut switches at once.
- **Controls:** play/pause (Space or K), previous/next beat (← →, J L), previous/next scene (Shift+← →, Page Up/Down), Home/End, a timeline bar with a mark at every scene (bigger for section openers) that seeks on click and names the scene on hover, the time, the scene's name, read aloud (S) with speed, captions (C, remembered), exit (Esc, or leaving full screen). The controls and pointer hide after a few seconds of playing without the mouse moving.
- **Challenges** play as in a video: the question, a pause to think, then the answer. Pause the player to think longer.
- **Rendering:** the player and Storyboard draw scenes with the same stage (`stage.ts`, HTML at 1600×900 scaled to fit). The video export snapshots the same stage (see Video).

## Narration with AI

The draft puts the notes on screen and reads the same words aloud, so slide and voice start out identical. **Narration with AI** (Storyboard's side panel → Narration tab) separates them: the slide becomes short key points and the voice a fuller spoken explanation, with the designer's facts kept.

1. Choose the scope (this scene, this section, or the whole presentation), the audience, the tone (conversational, warm or formal), the length (keep, tighten or expand) and **what to change**: *Slides and narration* (default), *Slide text only* (cut the slides down, keep what's said, for when the narration is already right) or *Narration only*, then **Copy prompt…**. The prompt (`docs/ai-prompt-narration.md`) carries each scene's on-screen text, the concept notes, any question, and the current script with its beat ids and cues.
2. Paste it into any AI chat, then paste the reply into **Add narration from AI** and choose **Use this narration**.

The AI changes what is said, how it's split into beats, and where cues fall within the words. It may split a beat (new ids), spell out abbreviations and move a cue to a word (`at`). When the slides may change, it returns new wording for headings, paragraphs, bullets, lists and callouts (an `onScreen` list per scene, only the elements it changes), held to slide lengths: headings about 6 words, bullets about 8 (fragments, no full stops), a paragraph one line of about 12, callouts about 20, and well under half the words of the narration; questions, answers and the map stay as they are, and it can't add, remove or reorder elements. It must not add facts or reveal an answer before its `answer` cue. Merging checks the reply before anything changes: unknown scenes are skipped, cues that point at nothing are dropped, word cues are clamped to the beat, a beat that keeps its id keeps its pause, and any reveal or answer cue the reply lost is put back at the end of the scene's last beat. Changed scenes are marked edited, so regeneration won't overwrite them. It's one undo step, and the notes about what was fixed go to Output.

Reworded text is stored as the element's own `text`, with its `ref` kept, so the map's text stays the source: *Use the map's text* on the element puts it back, changes to the map still flag the scene, and *Rebuild from content* returns the whole scene to the draft. With *Narration only*, any `onScreen` in a reply is skipped with a note; with *Slide text only*, any `script` is.

## Exports

Storyboard's side panel → **Export** (all use the timeline: recorded lengths where there's a voiceover, otherwise estimates):

- **Script** (`.md`): a heading per scene with its start time, each beat with its time, cue notes and pauses. For reading, recording by hand or review.
- **Voiceover script** (`voiceover.json`): in the Voiceover tab (see Voiceover).
- **Captions** (`.vtt`): WebVTT, each beat split into caption blocks of about 42 characters per line, timed proportionally within the beat.

Beat start times also show in Storyboard's script.

## Voiceover

The browser's voice can't be recorded into a file, so a Python tool makes the voiceover (`tools/voiceover/voiceover.py`; Storyboard's side panel → **Voiceover** tab → **Python tool** downloads it):

1. **Voiceover script** (Voiceover tab) downloads `voiceover.json`: every beat's id (`<scene>/<beat>`), its text, what to read (`say`, the text made speakable as the browser voice reads it) and a fingerprint of that (`hash`).
2. Run the tool: `python voiceover.py "<title> - voiceover.json" voiceover/`. It writes one audio file per beat and `manifest.json`:
   ```json
   { "version": 1, "space": "…", "engine": "edge", "voice": "en-US-AvaNeural", "rate": "",
     "beats": [ { "id": "sc-concept-i2/i2-n1", "file": "sc-concept-i2/i2-n1.mp3", "ms": 3820, "hash": "9c1e…", "words": [0, 410, 880] } ] }
   ```
   `ms` is the file's real length; `words` (when the engine reports word timings) is when each word starts. Engines: **edge** (default; Microsoft Edge's online neural voices through the `edge-tts` package, with word timings; the narration is sent to Microsoft's speech service), **kokoro** (Kokoro-82M, an open-weight neural voice that runs on the computer, offline after a one-time model download, with word timings; default voice `af_heart`), **say** (macOS, offline), **espeak** (eSpeak NG, offline), **pyttsx3** (the operating system's voices, offline) and **test** (a tone of the estimated length). `--voice`, `--rate`, `--list-voices en-US`. Running it again remakes only beats whose text changed.
   **Pronunciations.** A `pronunciations.txt` (found in the current folder, beside the script or beside the tool, or given with `--lexicon`) fixes words a voice says wrong, one entry per line: `hemostasis = hee-moh-stay-sis`, `von Willebrand = von vill-eh-brand`, `INR = I N R`. Matching ignores case except for abbreviations with two or more capitals, keeps `s` and `'s` endings, and prefers longer phrases. An optional `| /phonemes/` after the respelling gives Kokoro an exact pronunciation in its phonetic alphabet. `--init-lexicon` writes a starter file and `--try "a sentence"` says one line into `try.mp3`/`try.wav`. The manifest records what was actually said (`said`) when it differs, so changing the file remakes only the beats it affects, and word timings are mapped back onto the narration's own words. The browser's voice doesn't use the file.
3. **Import voiceover…** and choose that folder. The lengths, word timings and fingerprints go into the map file (`presentation.voiceover`); the audio is stored in this browser (IndexedDB), never in the file. A partial run adds to what's there.

Then:

- **Timings are real.** Storyboard, the player, the exports and the video use the recorded lengths; cues placed on a word land on that word.
- **Out of date is flagged, not used.** Changing a beat's text makes its recording out of date: the beat shows *voice out of date*, its scene shows *voice*, the beat goes back to the estimate and the browser voice, and the Export section counts them. Make the voiceover again (only changed beats are remade) and import it.
- **Hearing it.** The player's **Voiceover** button (S) plays the recordings (the browser voice reads any beat without one); the audio drives the clock, and seeking starts a recording mid-beat. Storyboard's *Play scene* and the beat ▶ play them too.
- **On another computer** the map file has the timings but not the audio: import the folder there too to hear it (the Export section says how many recordings this browser lacks).
- **Remove** clears the voiceover (undo restores the timings) and deletes this browser's audio.

## Video (in the browser)

Storyboard's side panel → **Video** tab, or *Export Presentation Video (MP4)…* in the command palette: choose the scenes (whole presentation, this section or this scene), the size (1080p or 720p) and whether to burn in captions, then **Make video…**. It's made in the browser, much faster than real time (an 8½-minute section took about 9 seconds in testing), with a progress bar and Cancel.

- **Same look as the player.** For each distinct scene state (a scene after each cue), `video.ts` renders the player's stage (`stage.ts`) off screen, copies every element's computed style inline, and draws it as an image (the stage inside an SVG `foreignObject`) at the output size. So the video uses the same layout, fonts and theme as Storyboard and the player, and no second renderer has to be kept in step.
- **Frames are composited on a canvas:** a reveal, hide or highlight fades in over 350 ms (a cross-fade from the state before), scene transitions fade or slide as in the player, and burned-in captions are drawn at the bottom.
- **Encoding:** WebCodecs through Mediabunny, into an MP4. H.264 where the browser has it, else VP9, AV1 or VP8. Frames are only as frequent as needed: one per frame during motion, otherwise a still lasts until the next change (at most a second, so seeking stays accurate), which keeps files small (about 10 MB for 8½ minutes at 720p).
- **Captions:** always included as a WebVTT subtitle track players can switch on; optionally burned in too.
- **Saving:** where the browser allows it (Chrome, Edge) you pick the file first and the video is written straight to it, so long videos don't have to fit in memory; elsewhere it's built in memory and downloaded.
- **Voice:** with *Include the recorded voice* (shown once there's a voiceover), the recordings are mixed into an audio track at their beat times, each trimmed so it never runs into the next beat; beats without a recording are silent. AAC where the browser can encode it, else Opus (Chrome on Linux). Without a voiceover the video is silent.
- **Limits:** the browser must support WebCodecs (Chrome, Edge, Firefox; Safari blocks reading back the stage image). The stage is 16:9 for now, so `settings.aspect` doesn't affect videos yet. Keep the tab open while it's being made.

## Phases

**Status:** phase 1 shipped 2026-12-03 (`src/apps/knowledge-space/presentation.ts`; Design side panel → Presentation). Phase 2 shipped 2026-12-03 (`storyboard.ts`; Storyboard mode). Phase 3 shipped 2026-12-03 (`timeline.ts`, `stage.ts`, `player.ts`; ▶ Play). Phase 4 shipped 2026-12-03 (`narration-ai.ts`, `script-export.ts`, `docs/ai-prompt-narration.md`; Storyboard side panel → Narration with AI, Export); the AI may reword on-screen text too since the same day. Phase 5 shipped 2026-12-03 (`video.ts`; Storyboard side panel → Export → Video). Phase 6 shipped 2026-12-03 (`tools/voiceover/voiceover.py`, `voiceover.ts`, `audio-store.ts`; Storyboard side panel → Voiceover tab).

| Phase | Delivers |
|---|---|
| 1 | This data format; the presentation section survives import, export, the Library and the AI export; the draft generator with regeneration, changed and orphaned flags; a summary and Generate button in the Design side panel |
| 2 | Storyboard mode: scene list, stage preview, script with cue markers, element and cue editing, split and merge |
| 3 | Time-based player in Present: browser speech, cues, transitions, auto-play from the script |
| 4 | Narration AI round trip; script export; timeline view with estimated timestamps; captions file |
| 5 | Video export in the browser (silent, with captions), snapshotting the player's stage |
| 6 | Python voiceover: script export contract, manifest import, real timings and word timings, recorded voice in the player and audio mixed into video |
| Later | Stand-alone HTML export; free-form scenes without the map (open question); images (tied to the image-storage decision) |

## Open questions

- **The map in every scene.** For now every scene keeps a map element. Whether some scenes should be free-form (text, images or diagrams without the map) is to be revisited.
- **Images.** Inside one JSON file they'd make it large; this waits on the image-storage decision.
