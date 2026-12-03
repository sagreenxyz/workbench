# Voiceover tool

`voiceover.py` turns a Workbench presentation's voiceover script into audio: one file per beat and a `manifest.json` that Workbench imports (Storyboard → side panel → Voiceover tab). See the top of `voiceover.py` for every engine and option, and `docs/presentation-plan.md` (Voiceover) for the format.

Needs Python 3.9 or later. On Ubuntu and other systems that refuse `pip install` system-wide, use a virtual environment:

```sh
python3 -m venv ~/voiceover-env
~/voiceover-env/bin/pip install edge-tts
~/voiceover-env/bin/python voiceover.py "Coagulation - voiceover.json" voiceover/
```

## Engines

- **edge** (default): Microsoft Edge's online neural voices (`pip install edge-tts`); default voice `en-US-AvaNeural`. `--list-voices en-US` lists the others.
- **kokoro**: Kokoro-82M, an open-weight neural voice that runs on your computer (offline after the first run downloads the model, about 330 MB). Python 3.10–3.12.

  ```sh
  sudo apt install espeak-ng                     # for words Kokoro doesn't know
  ~/voiceover-env/bin/pip install torch --index-url https://download.pytorch.org/whl/cpu
  ~/voiceover-env/bin/pip install kokoro soundfile
  ~/voiceover-env/bin/python voiceover.py script.json voiceover/ --engine kokoro --voice af_heart
  ```

  Voices include `af_heart`, `af_bella`, `af_nicole`, `am_michael`, `am_fenrir`, `bf_emma` and `bm_george` (`a` = American, `b` = British). `--rate 1.1` speeds up by 10%.
- **say** (macOS), **espeak** (eSpeak NG), **pyttsx3**: offline system voices. **test**: tones, for trying the round trip.

## Pronunciations

Put a `pronunciations.txt` in the folder you run the tool from (or beside the tool, or pass `--lexicon FILE`):

```text
hemostasis = hee-moh-stay-sis
von Willebrand = von vill-eh-brand
INR = I N R
heparin = hep-uh-rin | /hˈɛpəɹɪn/
```

- The left side is written as in the narration; the right side spells how it sounds.
- Abbreviations with two or more capitals match exactly; everything else ignores case. `s` and `'s` endings are kept.
- After `|`, optional phonemes (between slashes) for the kokoro engine.
- `python voiceover.py --init-lexicon` writes a starter file; `python voiceover.py --try "A sentence"` says one line into `try.mp3` (or `try.wav`) so you can check an entry.

Running the tool again remakes only the beats whose text or pronunciation changed. Switching engine or voice remakes everything, so the voiceover stays in one voice.
