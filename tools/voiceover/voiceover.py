#!/usr/bin/env python3
"""
Workbench voiceover: turn a presentation's voiceover script into audio.

Reads the voiceover script that Workbench exports (Storyboard -> side panel -> Voiceover tab ->
Voiceover script, "<title> - voiceover.json"), writes one audio file per beat into an output
folder, and writes manifest.json beside them. Import that folder back in Workbench (Voiceover
tab -> Import voiceover...), and the player, the exports and the video use the real lengths and
the recorded voice.

    python voiceover.py "Coagulation - voiceover.json" voiceover/
    python voiceover.py script.json out/ --voice en-US-GuyNeural --rate +5%
    python voiceover.py script.json out/ --engine kokoro         # offline neural voice (Kokoro)
    python voiceover.py script.json out/ --engine espeak         # offline (Linux)
    python voiceover.py script.json out/ --engine say            # offline (macOS)
    python voiceover.py script.json out/ --engine pyttsx3        # offline (Windows, macOS, Linux)
    python voiceover.py --list-voices en-US                       # Edge voices for a language
    python voiceover.py --try "Hemostasis and thrombin"           # hear one line (try.mp3 / try.wav)
    python voiceover.py --init-lexicon                            # start a pronunciations.txt

Engines
  edge     (default) Microsoft Edge's online neural voices, through the edge-tts package
           (pip install edge-tts). Natural voices and word timings, so cues placed on a word
           land exactly on it. Needs an internet connection; the narration text is sent to
           Microsoft's speech service.
  kokoro   Kokoro-82M, an open-weight neural voice that runs on your computer (offline after
           the first run downloads the model, about 330 MB). pip install kokoro soundfile, and
           eSpeak NG for words it doesn't know (sudo apt install espeak-ng). Install the CPU build
           of PyTorch first to keep the download small:
             pip install torch --index-url https://download.pytorch.org/whl/cpu
           Voices: af_heart (default), af_bella, af_nicole, am_michael, am_fenrir, bf_emma,
           bm_george and more (the first letter is the accent: a = American, b = British).
           --rate is a speed such as 1.1 or +10%. Gives word timings.
  say      macOS's built-in voices (offline). --voice is a name from `say -v ?`.
  espeak   eSpeak NG (offline, robotic). --voice is a language such as en-us.
  pyttsx3  The operating system's voices through pyttsx3 (pip install pyttsx3; offline).
  test     A soft tone of the estimated length. For trying the round trip without a voice.

Pronunciations
  A pronunciations file fixes words a voice says wrong. It's used when it's given with
  --lexicon, or found as pronunciations.txt in the current folder, next to the script, or next
  to this tool (--no-lexicon turns it off). One entry per line:

      hemostasis = hee-moh-stay-sis
      von Willebrand = von vill-eh-brand
      INR = I N R
      heparin = hep-uh-rin | /hˈɛpəɹɪn/

  The left side is a word or phrase as it's written in the narration; the right side is how to
  say it, spelled the way it sounds. Matching ignores case, except for abbreviations with two or
  more capitals (INR, PT), which match exactly; "s" and "'s" endings are kept (heparins). After
  "|", an optional pronunciation in Kokoro's phonetic alphabet (IPA-like, between slashes) is used
  by the kokoro engine instead of the respelling. Lines starting with # are comments. Try an entry
  with --try "the sentence" before remaking the voiceover. Changing the file remakes only the beats
  it affects on the next run.

Running it again only makes audio for beats whose text changed (or that have no audio yet),
unless --force is given. Uses only the standard library apart from the engine's package;
ffprobe (from FFmpeg), if installed, measures MP3 lengths exactly.

Manifest (the contract with Workbench, docs/presentation-plan.md):
    { "version": 1, "space": "...", "engine": "edge", "voice": "...",
      "beats": [ { "id": "<scene>/<beat>", "file": "<scene>/<beat>.mp3", "ms": 3820,
                   "hash": "...", "words": [0, 310, 620] } ] }
"words" (optional) is when each word of the beat's text starts, in ms from the start of its file.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import math
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

DEFAULT_VOICE = {"edge": "en-US-AvaNeural", "kokoro": "af_heart", "espeak": "en-us", "say": "", "pyttsx3": "", "test": ""}
LEXICON_NAME = "pronunciations.txt"
LEXICON_TEMPLATE = """# Pronunciations for the Workbench voiceover tool (voiceover.py).
# One entry per line:   written word or phrase = how to say it
# Spell the right side the way it sounds; hyphens between syllables usually help.
# Abbreviations with two or more capitals (INR, PT) match exactly; everything else ignores case.
# Optional for the kokoro engine: add | /phonemes/ in Kokoro's phonetic alphabet.
# Test an entry:  python voiceover.py --try "A sentence with the word"
#
# hemostasis = hee-moh-stay-sis
# von Willebrand = von vill-eh-brand
# INR = I N R
"""


# ---------------------------------------------------------------------------------------- helpers

def safe_name(beat_id: str) -> str:
    """A file path for a beat id: one folder per scene, characters that are unsafe in file names replaced."""
    parts = [re.sub(r'[^A-Za-z0-9._-]+', "_", p) or "_" for p in beat_id.split("/")]
    return "/".join(parts)


def wav_ms(path: Path) -> int:
    with wave.open(str(path), "rb") as w:
        return round(w.getnframes() * 1000 / w.getframerate())


def probe_ms(path: Path) -> int | None:
    """Length of any audio file with ffprobe, if it's installed."""
    if not shutil.which("ffprobe"):
        return None
    try:
        out = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", str(path)],
            capture_output=True, text=True, timeout=30,
        ).stdout.strip()
        return round(float(out) * 1000) if out else None
    except (ValueError, subprocess.SubprocessError):
        return None


def audio_ms(path: Path, fallback_kbps: int | None = None) -> int:
    if path.suffix.lower() == ".wav":
        return wav_ms(path)
    ms = probe_ms(path)
    if ms is not None:
        return ms
    if fallback_kbps:  # constant-bitrate MP3: length from size
        return round(path.stat().st_size * 8 / fallback_kbps)
    raise RuntimeError(f"can't measure {path.name}: install FFmpeg (ffprobe)")


def write_tone(path: Path, ms: int, rate: int = 24000, hz: float = 440.0, level: float = 0.1) -> None:
    n = max(1, round(rate * ms / 1000))
    amp = int(32767 * level)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(b"".join(struct.pack("<h", int(amp * math.sin(2 * math.pi * hz * i / rate))) for i in range(n)))


def norm(s: str) -> str:
    return re.sub(r"[\W_]+", "", s.lower())


def word_starts(text: str, bounds: list[tuple[str, int]]) -> list[int] | None:
    """
    Map the engine's word boundaries (word, start ms) onto the beat's words as Workbench counts them
    (split on whitespace), so a cue "at" word n can use words[n]. Tokens with no letters or digits
    (a dash) take the start of the next word. Returns None if the two don't line up.
    """
    tokens = text.split()
    if not tokens or not bounds:
        return None
    out: list[int | None] = []
    bi = 0
    for tok in tokens:
        n = norm(tok)
        if not n or bi >= len(bounds):
            out.append(None)
            continue
        out.append(bounds[bi][1])
        acc = ""
        while bi < len(bounds) and len(acc) < len(n):
            acc += norm(bounds[bi][0])
            bi += 1
    # Fill gaps from the next known start (or the previous one at the end).
    nxt = None
    for i in range(len(out) - 1, -1, -1):
        if out[i] is None:
            out[i] = nxt
        else:
            nxt = out[i]
    prev = 0
    for i, v in enumerate(out):
        if v is None:
            out[i] = prev
        prev = out[i]  # type: ignore[assignment]
    starts = [int(v) for v in out]  # type: ignore[arg-type]
    if any(b < a for a, b in zip(starts, starts[1:])):
        return None
    return starts


# ---------------------------------------------------------------------------------------- pronunciations

class Entry:
    def __init__(self, words: list[str], say: str, ipa: str, exact: bool):
        self.words, self.say, self.ipa, self.exact = words, say, ipa, exact


def _core(tok: str) -> tuple[str, str, str]:
    """Split a token into leading punctuation, the word, and trailing punctuation."""
    m = re.match(r"^([^\w]*)(.*?)([^\w]*)$", tok, re.UNICODE)
    return (m.group(1), m.group(2), m.group(3)) if m else ("", tok, "")


def _is_abbrev(word: str) -> bool:
    return sum(1 for c in word if c.isupper()) >= 2


def load_lexicon(path: Path) -> list[Entry]:
    """Read a pronunciations file. Bad lines are reported and skipped."""
    entries: list[Entry] = []
    for n, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        if "=" not in line:
            print(f"{path.name}:{n}: no '=' in this line; skipped", file=sys.stderr)
            continue
        left, right = (x.strip() for x in line.split("=", 1))
        say, _, ipa = (x.strip() for x in right.partition("|"))
        ipa = ipa.strip("/").strip()
        words = left.split()
        if not words or not (say or ipa):
            print(f"{path.name}:{n}: an entry needs a word and how to say it; skipped", file=sys.stderr)
            continue
        entries.append(Entry(words, say, ipa, any(_is_abbrev(w) for w in words)))
    # Longest phrases first, so "von Willebrand factor" wins over "von Willebrand".
    entries.sort(key=lambda e: -len(e.words))
    return entries


def find_lexicon(arg: str | None, off: bool, script: Path | None) -> Path | None:
    if off:
        return None
    if arg:
        p = Path(arg)
        if not p.exists():
            sys.exit(f"Pronunciations file not found: {p}")
        return p
    for d in [Path.cwd()] + ([script.parent] if script else []) + [Path(__file__).resolve().parent]:
        if (d / LEXICON_NAME).exists():
            return d / LEXICON_NAME
    return None


def apply_lexicon(text: str, lex: list[Entry], kokoro: bool = False) -> tuple[str, list[int]]:
    """
    Rewrite `text` with the pronunciations. Returns the text to speak and, for each word of `text`
    (split on whitespace), the index of the first word of the result that says it, so word timings
    from the voice can be mapped back onto the narration's own words.
    """
    toks = text.split()
    out: list[str] = []
    first: list[int] = []
    i = 0
    while i < len(toks):
        hit = None
        for e in lex if lex else []:
            n = len(e.words)
            if i + n > len(toks):
                continue
            parts = [_core(t) for t in toks[i:i + n]]
            # Inner words of a phrase can't carry punctuation that breaks it (a full stop, a comma).
            if any(p[2] for p in parts[:-1]) or any(p[0] for p in parts[1:]):
                continue
            last = parts[-1][1]
            suffix = ""
            for suf in ("'s", "’s", "s"):
                if not _same(last, e.words[-1], e.exact) and last.endswith(suf) and _same(last[: -len(suf)], e.words[-1], e.exact):
                    suffix, last = suf, last[: -len(suf)]
                    break
            if all(_same(p[1] if k < n - 1 else last, w, e.exact) for k, (p, w) in enumerate(zip(parts, e.words))):
                hit = (e, n, parts, suffix)
                break
        if not hit:
            first.append(len(out))
            out.append(toks[i])
            i += 1
            continue
        e, n, parts, suffix = hit
        lead, trail = parts[0][0], parts[-1][2]
        if kokoro and e.ipa:
            written = " ".join(p[1] for p in parts)
            spoken = f"[{written}](/{e.ipa}/)" + suffix
        else:
            spoken = (e.say or " ".join(p[1] for p in parts)) + suffix
        start = len(out)
        out.extend((lead + spoken + trail).split())
        first.extend([start] * n)
        i += n
    return " ".join(out), first


def _same(a: str, b: str, exact: bool) -> bool:
    return a == b if exact else a.lower() == b.lower()


# ---------------------------------------------------------------------------------------- engines

class Engine:
    ext = ".wav"

    def __init__(self, voice: str, rate: str, wpm: int):
        self.voice, self.rate, self.wpm = voice, rate, wpm

    def make(self, text: str, path: Path) -> tuple[int, list[int] | None]:
        """Write the audio for `text` to `path`; return its length in ms and the word starts (or None)."""
        raise NotImplementedError

    def close(self) -> None:
        pass


class EdgeEngine(Engine):
    ext = ".mp3"

    def __init__(self, voice: str, rate: str, wpm: int):
        super().__init__(voice, rate, wpm)
        try:
            import edge_tts  # noqa: F401
        except ImportError:
            sys.exit("The edge engine needs the edge-tts package: pip install edge-tts\n"
                     "(or use an offline engine: --engine say | espeak | pyttsx3)")

    def make(self, text, path):
        import edge_tts

        async def run():
            com = edge_tts.Communicate(text, self.voice, rate=self.rate or "+0%", boundary="WordBoundary")
            bounds: list[tuple[str, int]] = []
            with open(path, "wb") as f:
                async for chunk in com.stream():
                    if chunk["type"] == "audio":
                        f.write(chunk["data"])
                    elif chunk["type"] == "WordBoundary":
                        bounds.append((chunk["text"], round(chunk["offset"] / 10000)))  # 100 ns units
            return bounds

        bounds = asyncio.run(run())
        ms = audio_ms(path, fallback_kbps=48)  # edge-tts writes 24 kHz, 48 kbit/s mono MP3
        return ms, word_starts(text, bounds)


class KokoroEngine(Engine):
    ext = ".wav"
    RATE = 24000

    def __init__(self, voice, rate, wpm):
        super().__init__(voice or "af_heart", rate, wpm)
        try:
            from kokoro import KPipeline
        except ImportError:
            sys.exit("The kokoro engine needs Kokoro:\n"
                     "  pip install torch --index-url https://download.pytorch.org/whl/cpu\n"
                     "  pip install kokoro soundfile\n"
                     "and eSpeak NG for unusual words (sudo apt install espeak-ng).")
        lang = self.voice[0].lower() if self.voice[:1].isalpha() else "a"
        try:
            self.pipe = KPipeline(lang_code=lang, repo_id="hexgrad/Kokoro-82M")
        except TypeError:  # older Kokoro without repo_id
            self.pipe = KPipeline(lang_code=lang)
        r = str(rate or "").strip()
        if r.endswith("%"):
            self.speed = 1 + float(r[:-1]) / 100
        else:
            self.speed = float(r) if r else 1.0

    def make(self, text, path):
        import numpy as np

        chunks = []
        bounds: list[tuple[str, int]] = []
        offset = 0.0
        for res in self.pipe(text, voice=self.voice, speed=self.speed, split_pattern=r"\n+"):
            audio = res.audio if hasattr(res, "audio") else res[2]
            if audio is None:
                continue
            a = audio.detach().cpu().numpy() if hasattr(audio, "detach") else np.asarray(audio)
            for t in getattr(res, "tokens", None) or []:
                st = getattr(t, "start_ts", None)
                if st is not None and getattr(t, "text", "").strip():
                    bounds.append((t.text, round((offset + st) * 1000)))
            chunks.append(a)
            offset += len(a) / self.RATE
        if not chunks:
            raise RuntimeError("Kokoro made no audio for this text")
        pcm = np.clip(np.concatenate(chunks), -1, 1)
        with wave.open(str(path), "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(self.RATE)
            w.writeframes((pcm * 32767).astype("<i2").tobytes())
        return round(len(pcm) * 1000 / self.RATE), word_starts(text, bounds)


class SayEngine(Engine):
    def __init__(self, voice, rate, wpm):
        super().__init__(voice, rate, wpm)
        if not shutil.which("say"):
            sys.exit("The say engine needs macOS.")

    def make(self, text, path):
        cmd = ["say", "-o", str(path), "--data-format=LEI16@22050"]
        if self.voice:
            cmd += ["-v", self.voice]
        if self.rate:
            cmd += ["-r", str(self.rate)]
        subprocess.run(cmd + [text], check=True)
        return wav_ms(path), None


class EspeakEngine(Engine):
    def __init__(self, voice, rate, wpm):
        super().__init__(voice, rate, wpm)
        self.bin = shutil.which("espeak-ng") or shutil.which("espeak")
        if not self.bin:
            sys.exit("The espeak engine needs eSpeak NG (e.g. sudo apt install espeak-ng).")

    def make(self, text, path):
        cmd = [self.bin, "-w", str(path), "-v", self.voice or "en-us"]
        if self.rate:
            cmd += ["-s", str(self.rate)]
        subprocess.run(cmd + [text], check=True)
        return wav_ms(path), None


class Pyttsx3Engine(Engine):
    def __init__(self, voice, rate, wpm):
        super().__init__(voice, rate, wpm)
        try:
            import pyttsx3
        except ImportError:
            sys.exit("The pyttsx3 engine needs pyttsx3: pip install pyttsx3")
        self.tts = pyttsx3.init()
        if voice:
            self.tts.setProperty("voice", voice)
        if rate:
            self.tts.setProperty("rate", int(rate))

    def make(self, text, path):
        self.tts.save_to_file(text, str(path))
        self.tts.runAndWait()
        ms = probe_ms(path) if path.suffix != ".wav" else None
        return (ms if ms is not None else wav_ms(path)), None


class TestEngine(Engine):
    def make(self, text, path):
        words = len(text.split())
        ms = max(600, round(words / self.wpm * 60000))
        write_tone(path, ms)
        step = ms / max(1, words)
        return ms, [round(i * step) for i in range(words)]


ENGINES = {"edge": EdgeEngine, "kokoro": KokoroEngine, "say": SayEngine, "espeak": EspeakEngine, "pyttsx3": Pyttsx3Engine, "test": TestEngine}


# ---------------------------------------------------------------------------------------- main

def list_voices(lang: str) -> None:
    try:
        import edge_tts
    except ImportError:
        sys.exit("Listing voices needs edge-tts: pip install edge-tts")
    voices = asyncio.run(edge_tts.list_voices())
    for v in sorted(voices, key=lambda v: v["ShortName"]):
        if not lang or v["Locale"].lower().startswith(lang.lower()):
            print(f'{v["ShortName"]:32} {v["Gender"]:7} {v["Locale"]}')


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Make a voiceover (one audio file per beat, plus manifest.json) from a Workbench voiceover script.")
    ap.add_argument("script", nargs="?", help="the voiceover script exported from Workbench (… - voiceover.json)")
    ap.add_argument("out", nargs="?", help="output folder (created if needed); import this folder in Workbench")
    ap.add_argument("--engine", choices=sorted(ENGINES), default="edge", help="text-to-speech engine (default: edge)")
    ap.add_argument("--voice", help="voice name (edge default: en-US-AvaNeural; kokoro default: af_heart)")
    ap.add_argument("--rate", default="", help='speaking rate: edge "+10%%" or "-5%%"; kokoro 1.1 or +10%%; say/espeak/pyttsx3 words per minute')
    ap.add_argument("--lexicon", metavar="FILE", help=f"pronunciations file (default: {LEXICON_NAME} in the current folder, beside the script or beside this tool)")
    ap.add_argument("--no-lexicon", action="store_true", help="don't use a pronunciations file")
    ap.add_argument("--try", dest="try_text", metavar="TEXT", help="say TEXT into try.mp3 or try.wav (with the pronunciations) and exit")
    ap.add_argument("--init-lexicon", action="store_true", help=f"write a starter {LEXICON_NAME} in the current folder and exit")
    ap.add_argument("--force", action="store_true", help="remake every beat, even unchanged ones")
    ap.add_argument("--list-voices", metavar="LANG", nargs="?", const="", help="list Edge voices (optionally for a language like en-US) and exit")
    a = ap.parse_args(argv)

    if a.list_voices is not None:
        list_voices(a.list_voices)
        return 0
    if a.init_lexicon:
        p = Path.cwd() / LEXICON_NAME
        if p.exists():
            sys.exit(f"{p} already exists.")
        p.write_text(LEXICON_TEMPLATE, encoding="utf-8")
        print(f"Wrote {p}. Add a line per word to fix, then remake the voiceover (only affected beats are remade).")
        return 0
    voice = a.voice if a.voice is not None else DEFAULT_VOICE[a.engine]
    lexpath = find_lexicon(a.lexicon, a.no_lexicon, Path(a.script) if a.script else None)
    lex = load_lexicon(lexpath) if lexpath else []
    if lexpath:
        print(f"Pronunciations: {lexpath} ({len(lex)} entries)")
    if a.try_text:
        engine = ENGINES[a.engine](voice, a.rate, 150)
        said, _ = apply_lexicon(a.try_text, lex, kokoro=a.engine == "kokoro")
        path = Path.cwd() / ("try" + engine.ext)
        ms, _ = engine.make(said, path)
        engine.close()
        print(f"Said: {said}\nWrote {path} ({ms / 1000:.1f} s).")
        return 0
    if not a.script or not a.out:
        ap.error("give the voiceover script and an output folder")

    script = json.loads(Path(a.script).read_text(encoding="utf-8"))
    beats = script.get("beats") or []
    if script.get("version") != 1 or not isinstance(beats, list):
        sys.exit("That doesn't look like a Workbench voiceover script (version 1 with a beats list).")
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    engine = ENGINES[a.engine](voice, a.rate, int(script.get("wpm") or 150))

    # Reuse audio from an earlier run when the text, engine, voice and rate are unchanged.
    old: dict[str, dict] = {}
    mpath = out / "manifest.json"
    if mpath.exists() and not a.force:
        try:
            prev = json.loads(mpath.read_text(encoding="utf-8"))
            if (prev.get("engine"), prev.get("voice"), prev.get("rate", "")) == (a.engine, voice, a.rate):
                old = {b["id"]: b for b in prev.get("beats", []) if isinstance(b, dict) and "id" in b}
        except (OSError, ValueError):
            pass

    entries = []
    made = kept = 0
    total = len(beats)
    for n, b in enumerate(beats, 1):
        bid, text = str(b.get("id", "")), str(b.get("say") or b.get("text") or "").strip()
        if not bid or not text:
            continue
        h = str(b.get("hash", ""))
        said, first = apply_lexicon(text, lex, kokoro=a.engine == "kokoro")
        prev = old.get(bid)
        if prev and prev.get("hash") == h and prev.get("said", text) == said and (out / prev.get("file", "")).exists():
            entries.append(prev)
            kept += 1
            continue
        rel = safe_name(bid) + engine.ext
        path = out / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        print(f"[{n}/{total}] {bid}: {said[:70]}{'…' if len(said) > 70 else ''}", flush=True)
        try:
            ms, words = engine.make(said, path)
        except Exception as err:  # keep going; the beat stays unrecorded
            print(f"    failed: {err}", file=sys.stderr)
            continue
        e = {"id": bid, "file": rel, "ms": int(ms), "hash": h}
        if said != text:
            e["said"] = said
        # Word starts are for the narration's own words: map back through the pronunciations.
        if words and len(words) == len(said.split()):
            e["words"] = [words[k] for k in first]
        entries.append(e)
        made += 1
    engine.close()

    manifest = {
        "version": 1,
        "space": script.get("space", ""),
        "title": script.get("title", ""),
        "engine": a.engine,
        "voice": voice,
        "rate": a.rate,
        "beats": entries,
    }
    tmp = Path(tempfile.mkstemp(dir=out, suffix=".json")[1])
    tmp.write_text(json.dumps(manifest, indent=1, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, mpath)
    secs = sum(e["ms"] for e in entries) / 1000
    print(f"Done: {made} made, {kept} unchanged, {len(entries)} of {total} beats, "
          f"{math.floor(secs / 60)}:{round(secs % 60):02d} of speech. Import the folder {out} in Workbench.")
    return 0 if entries else 1


if __name__ == "__main__":
    sys.exit(main())
