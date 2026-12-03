#!/usr/bin/env python3
"""
Workbench voiceover: turn a presentation's voiceover script into audio.

Reads the voiceover script that Workbench exports (Storyboard -> Export -> Voiceover script,
"<title> - voiceover.json"), writes one audio file per beat into an output folder, and writes
manifest.json beside them. Import that folder back in Workbench (Storyboard -> Export ->
Voiceover -> Import voiceover...), and the player, the exports and the video use the real
lengths and the recorded voice.

    python voiceover.py "Coagulation - voiceover.json" voiceover/
    python voiceover.py script.json out/ --voice en-US-GuyNeural --rate +5%
    python voiceover.py script.json out/ --engine espeak         # offline (Linux)
    python voiceover.py script.json out/ --engine say            # offline (macOS)
    python voiceover.py script.json out/ --engine pyttsx3        # offline (Windows, macOS, Linux)
    python voiceover.py --list-voices en-US                       # Edge voices for a language

Engines
  edge     (default) Microsoft Edge's online neural voices, through the edge-tts package
           (pip install edge-tts). Natural voices and word timings, so cues placed on a word
           land exactly on it. Needs an internet connection; the narration text is sent to
           Microsoft's speech service.
  say      macOS's built-in voices (offline). --voice is a name from `say -v ?`.
  espeak   eSpeak NG (offline, robotic). --voice is a language such as en-us.
  pyttsx3  The operating system's voices through pyttsx3 (pip install pyttsx3; offline).
  test     A soft tone of the estimated length. For trying the round trip without a voice.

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

DEFAULT_VOICE = {"edge": "en-US-AriaNeural", "espeak": "en-us", "say": "", "pyttsx3": "", "test": ""}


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


ENGINES = {"edge": EdgeEngine, "say": SayEngine, "espeak": EspeakEngine, "pyttsx3": Pyttsx3Engine, "test": TestEngine}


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
    ap.add_argument("--voice", help="voice name (edge default: en-US-AriaNeural)")
    ap.add_argument("--rate", default="", help='speaking rate: edge "+10%%" or "-5%%"; say/espeak/pyttsx3 words per minute')
    ap.add_argument("--force", action="store_true", help="remake every beat, even unchanged ones")
    ap.add_argument("--list-voices", metavar="LANG", nargs="?", const="", help="list Edge voices (optionally for a language like en-US) and exit")
    a = ap.parse_args(argv)

    if a.list_voices is not None:
        list_voices(a.list_voices)
        return 0
    if not a.script or not a.out:
        ap.error("give the voiceover script and an output folder")

    script = json.loads(Path(a.script).read_text(encoding="utf-8"))
    beats = script.get("beats") or []
    if script.get("version") != 1 or not isinstance(beats, list):
        sys.exit("That doesn't look like a Workbench voiceover script (version 1 with a beats list).")
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    voice = a.voice if a.voice is not None else DEFAULT_VOICE[a.engine]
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
        prev = old.get(bid)
        if prev and prev.get("hash") == h and (out / prev.get("file", "")).exists():
            entries.append(prev)
            kept += 1
            continue
        rel = safe_name(bid) + engine.ext
        path = out / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        print(f"[{n}/{total}] {bid}: {text[:70]}{'…' if len(text) > 70 else ''}", flush=True)
        try:
            ms, words = engine.make(text, path)
        except Exception as err:  # keep going; the beat stays unrecorded
            print(f"    failed: {err}", file=sys.stderr)
            continue
        e = {"id": bid, "file": rel, "ms": int(ms), "hash": h}
        if words and len(words) == len(text.split()):
            e["words"] = words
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
