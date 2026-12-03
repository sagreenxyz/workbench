# Voiceover tool

`voiceover.py` turns a Workbench presentation's voiceover script into audio: one file per beat and a `manifest.json` that Workbench imports (Storyboard → side panel → Export → Voiceover). See the top of `voiceover.py` for engines and options, and `docs/presentation-plan.md` (Voiceover) for the format.

```sh
pip install edge-tts                     # for the default engine (Edge's online voices)
python voiceover.py "Coagulation - voiceover.json" voiceover/
python voiceover.py script.json voiceover/ --engine say      # offline, macOS
python voiceover.py --list-voices en-US
```

Needs Python 3.9 or later. Running it again remakes only beats whose text changed.
