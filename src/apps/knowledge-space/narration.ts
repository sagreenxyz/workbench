/**
 * Text to speech for Present mode, using the browser's Web Speech API (speechSynthesis).
 * Nothing is sent anywhere by this code; the browser or operating system supplies the voices.
 */

export const speechAvailable = typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";

/** Turn slide text into speakable sentences: bullets become sentences, lines get end punctuation. */
export function speakable(text: string): string {
  return text
    .split("\n")
    .map((l) => l.trim().replace(/^[-*•]\s+/, ""))
    .filter(Boolean)
    .map((l) => (/[.!?:;]$/.test(l) ? l : `${l}.`))
    .join(" ")
    .replace(/\s*[–—]\s*/g, ", ")
    .replace(/→/g, " to ")
    .replace(/×/g, " times ")
    .replace(/÷/g, " divided by ")
    .replace(/≥/g, " at least ")
    .replace(/≤/g, " at most ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Split text into chunks of whole sentences of at most ~220 characters. Some browsers stop
 * long utterances part-way, and short chunks also make stopping and skipping respond quickly.
 */
export function chunks(text: string, max = 220): string[] {
  const sentences = text.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? [text];
  const out: string[] = [];
  let cur = "";
  for (const s of sentences) {
    if ((cur + s).length > max && cur) {
      out.push(cur.trim());
      cur = "";
    }
    if (s.length > max) {
      // A very long sentence: split at commas or spaces.
      let rest = s;
      while (rest.length > max) {
        let cut = rest.lastIndexOf(", ", max);
        if (cut < max / 2) cut = rest.lastIndexOf(" ", max);
        if (cut <= 0) cut = max;
        out.push(rest.slice(0, cut + 1).trim());
        rest = rest.slice(cut + 1);
      }
      cur = rest;
    } else {
      cur += s;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out.filter(Boolean);
}

/** Speaks a list of texts in order. Starting new speech or calling stop() cancels what's playing. */
export class Narrator {
  rate = 1;
  voiceURI = "";
  private run = 0;
  speaking = false;

  /** Voices for the page's language first, then the rest. */
  voices(): SpeechSynthesisVoice[] {
    if (!speechAvailable) return [];
    const lang = (document.documentElement.lang || navigator.language || "en").slice(0, 2).toLowerCase();
    const all = speechSynthesis.getVoices();
    return [...all.filter((v) => v.lang.toLowerCase().startsWith(lang)), ...all.filter((v) => !v.lang.toLowerCase().startsWith(lang))];
  }

  /** Speak the texts one after another; onDone runs once, unless this speech is cancelled. */
  speak(texts: string[], onDone?: () => void): void {
    this.stop();
    if (!speechAvailable) return;
    const run = ++this.run;
    const parts = texts.flatMap((t) => chunks(speakable(t)));
    if (!parts.length) {
      onDone?.();
      return;
    }
    const voice = this.voices().find((v) => v.voiceURI === this.voiceURI);
    this.speaking = true;
    parts.forEach((p, i) => {
      const u = new SpeechSynthesisUtterance(p);
      u.rate = this.rate;
      if (voice) {
        u.voice = voice;
        u.lang = voice.lang;
      }
      if (i === parts.length - 1) {
        const finish = () => {
          if (run !== this.run) return;
          this.speaking = false;
          onDone?.();
        };
        u.onend = finish;
        u.onerror = (e) => {
          // "interrupted" and "canceled" come from our own stop(); anything else still moves on.
          if (e.error !== "interrupted" && e.error !== "canceled") finish();
        };
      }
      speechSynthesis.speak(u);
    });
  }

  stop(): void {
    this.run++;
    this.speaking = false;
    if (speechAvailable) speechSynthesis.cancel();
  }
}

/** Roughly how long it takes to read text silently (for auto-play without sound). */
export function readingTimeMs(texts: string[]): number {
  const words = texts.join(" ").split(/\s+/).filter(Boolean).length;
  return Math.min(60000, Math.max(3000, (words / 180) * 60000 + 1500));
}
