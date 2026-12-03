# AI instructions: revise a presentation's narration

Workbench puts the text in the first box below at the top of the prompt that Storyboard's **Narration with AI** copies (side panel, in Storyboard mode). After it come your choices (audience, tone, length, and what to change: the slides and the narration, the slide text only, or the narration only), then the smaller boxes that match that choice, and the scenes as JSON. You don't need to copy this by hand; it's kept here as the single source the app bundles, so you can change how the AI writes.

How the round trip works:
1. In Storyboard, choose the scenes (the selected scene, its section, or the whole presentation) and your options, then **Copy prompt**.
2. Paste it into any AI chat.
3. Paste the JSON it returns into **Add narration from AI**. Workbench matches scenes and beats by id, checks every cue, restores any reveal or answer cue the reply dropped, and reports what it changed or skipped in Output. Reworded on-screen text is stored as the scene's own wording; the map's text stays the source, and *Use the map's text* on an element puts it back. Changed scenes count as edited, so *Update draft* won't overwrite them; *Rebuild from content* returns a scene to the plain draft. The whole paste is one undo step.

---

````text
## Instructions for the AI: presentation narration

Below are scenes from a narrated presentation built in my Workbench app from a knowledge map I designed. Each scene shows some elements on screen (a heading, paragraphs, bullets, a question, a map) and has a narration script: a list of beats, each about one sentence, spoken by a text-to-speech voice. Cues on a beat make things happen on screen: "reveal" shows an element, "hide" hides it, "highlight" lights up concepts on the map, "focus" frames the map on them, "answer" shows a question's answer. A cue fires at the start of its beat, at its end ("at": "end"), or at a word ("at": the 0-based index of a word in the beat's text).

Rewrite the narration so it sounds like a good teacher talking, not notes read aloud. The slide and the voice have different jobs: the slide shows the key words, the voice explains them. The narration should never just read the slide aloud word for word.

What to do:
- Turn clipped note-style phrases into natural spoken sentences. Add short linking phrases between ideas ("So why isn't that enough?", "That's where platelets come in.") where they help the listener follow.
- Keep each beat to one idea, roughly one or two sentences. You may split a long beat into two; give the new beat a new id (for example the old id with "-b"). Don't merge beats that reveal different elements.
- Write for the ear: spell out an abbreviation the first time it's spoken in a scene ("prothrombin time, or PT"), write symbols and numbers as they should be said ("greater than", "seven point four"), and avoid parentheses and lists inside sentences.
- Keep every reveal and answer cue, on the beat where that element is talked about. You may move a cue to the word where the element is first mentioned, using "at" with that word's index in your new text. Highlight and focus cues may stay as they are.
- Questions: the beat that asks the question must not reveal or hint at the answer. Keep its "pause" so the listener has time to think. The answer comes on the beat with the "answer" cue.
- Use only facts that are in the scene's notes, on-screen text or question. Don't add new clinical facts, numbers or drug names. If something in the notes seems wrong, keep the narration faithful and mention it in your list of notes after the JSON.
- Follow the audience, tone and length choices given below.

What not to do:
- Don't change scene ids, existing beat ids or element ids, and don't invent element ids: every "target" must be an element id listed in that scene's "onScreen".
- Don't add scenes. Leave out any scene you don't change.

Reply with:
1. One JSON object in a single ```json code block, exactly in this form:
   { "scenes": [ { "id": "<scene id>", "script": [ { "id": "<beat id>", "text": "…", "cues": [ { "do": "reveal", "target": "<element id>", "at": 3 } ], "pause": 4000 } ] } ] }
   If you change a scene's script, include its complete new script (all its beats, in order), not just the beats you changed. "cues" and "pause" are optional; "pause" is in milliseconds.
2. After the code block, a short bullet list of anything you weren't sure about.

Valid JSON only: straight double quotes, escaped inner quotes (\"), no comments, no trailing commas.
````

When on-screen text may be reworded, this box follows the choices:

````text
## On-screen text: you may reword it

Reword what's on screen so it works as a slide, not as notes. The draft puts the full notes on screen, which is far too wordy: cut it down hard and let the narration carry the explanation.
- Headings: at most about 6 words.
- Bullets: short fragments of at most about 8 words, parallel in form, no full stops. Lead with the key term.
- Paragraphs ("text"): one short line of at most about 12 words, the single point to remember. Not a full sentence copied from the notes.
- Callouts: at most about 20 words; labels of 2 to 4 words.
- Lists: one short item per line.
- Overall, a slide should have well under half the words of its narration. Keep numbers, normal values, drug names and abbreviations exactly as they are.
- Return only the elements you change, in an "onScreen" list on the scene, next to its "script":
  { "id": "<scene id>", "onScreen": [ { "id": "<element id>", "text": "…", "label": "…" } ], "script": [ … ] }
  "label" is only for callouts. A "list" element's text has one line per entry, separated by "\n". A scene may have "onScreen" without "script" if only its screen changes.
- Keep each element saying the same thing. Same facts, nothing new; you may shorten, but don't drop a point an element makes.
- Don't put whole spoken sentences on screen, and don't make the narration repeat the slide word for word.
- Use only element ids from that scene's "onScreen". Don't add, remove or reorder elements, and don't change questions or answers (challenge elements) or the map.
- If you reword an element, make sure the narration still matches it.
````

When on-screen text may not be reworded, this box follows the choices instead:

````text
## On-screen text: leave it as it is

Don't change what's on screen; only the narration (the "script") changes. Don't include "onScreen" in your reply.
````

When only the slide text is to change (the narration stays as it is), this box follows as well:

````text
## Change the slide text only

Change only what's on screen. Keep the narration exactly as it is: don't include "script" in your reply, only "onScreen" for each scene you change. Read each scene's script to see what the voice says, and make the slide the short summary of it: the key terms and numbers the learner should see while they listen.
````

