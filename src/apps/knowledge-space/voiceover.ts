/**
 * Recorded voiceover (presentation phase 6): the manifest the Python script writes
 * (tools/voiceover/voiceover.py) and what the map file keeps of it. The file keeps each recorded
 * beat's real length, word start times and the fingerprint of the text it was made from; the audio
 * itself stays in the browser (audio-store.ts). A beat whose text has changed since it was recorded
 * is out of date: its recording is ignored until the voiceover is made again. No browser APIs here.
 */
import { hash } from "./fingerprint";
import type { KsPresentation, KsVoiceover, KsVoiceoverBeat } from "./model";
import { speakable } from "./narration";

/** "<scene id>/<beat id>": the key for measured lengths, recordings and the voiceover script. */
export const beatKey = (sceneId: string, beatId: string) => `${sceneId}/${beatId}`;

/** What the voiceover reads for a beat (as the browser voice does), and its fingerprint. */
export const beatSay = (text: string) => speakable(text);
export const beatHash = (text: string) => hash(beatSay(text));

export interface ManifestBeat {
  id: string;
  file: string;
  ms: number;
  hash: string;
  words?: number[];
}

export interface Manifest {
  version: 1;
  space?: string;
  title?: string;
  engine?: string;
  voice?: string;
  beats: ManifestBeat[];
}

/** Read manifest.json. Throws with a readable message if it isn't one. */
export function parseManifest(text: string): Manifest {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("manifest.json isn't valid JSON");
  }
  if (!raw || raw.version !== 1 || !Array.isArray(raw.beats)) throw new Error("manifest.json isn't a Workbench voiceover manifest (version 1 with a beats list)");
  const beats: ManifestBeat[] = [];
  for (const b of raw.beats as unknown[]) {
    const x = (b ?? {}) as Record<string, unknown>;
    const id = typeof x.id === "string" ? x.id : "";
    const file = typeof x.file === "string" ? x.file : "";
    const ms = typeof x.ms === "number" && Number.isFinite(x.ms) ? Math.round(x.ms) : 0;
    if (!id || !file || ms <= 0) continue;
    const words = Array.isArray(x.words) && x.words.every((w) => typeof w === "number") ? (x.words as number[]) : undefined;
    beats.push({ id, file, ms, hash: typeof x.hash === "string" ? x.hash : "", ...(words ? { words } : {}) });
  }
  return {
    version: 1,
    beats,
    ...(typeof raw.space === "string" ? { space: raw.space } : {}),
    ...(typeof raw.title === "string" ? { title: raw.title } : {}),
    ...(typeof raw.engine === "string" ? { engine: raw.engine } : {}),
    ...(typeof raw.voice === "string" ? { voice: raw.voice } : {}),
  };
}

/** Every beat of the presentation by key, with its current fingerprint. */
export function currentBeats(p: KsPresentation): Map<string, { text: string; hash: string }> {
  const m = new Map<string, { text: string; hash: string }>();
  for (const s of p.scenes) for (const b of s.script) m.set(beatKey(s.id, b.id), { text: b.text, hash: beatHash(b.text) });
  return m;
}

export interface VoiceoverTiming {
  /** Real speaking lengths of beats whose recording matches their text. */
  ms: Map<string, number>;
  words: Map<string, number[]>;
}

/** The recorded lengths and word starts that still apply (text unchanged since recording). */
export function voiceoverTiming(p: KsPresentation): VoiceoverTiming {
  const ms = new Map<string, number>(), words = new Map<string, number[]>();
  const vo = p.voiceover;
  if (!vo) return { ms, words };
  for (const s of p.scenes) {
    for (const b of s.script) {
      const key = beatKey(s.id, b.id);
      const r = vo.beats[key];
      if (!r || r.hash !== beatHash(b.text)) continue;
      ms.set(key, r.ms);
      if (r.words && r.words.length === wordCount(b.text)) words.set(key, r.words);
    }
  }
  return { ms, words };
}

export const wordCount = (text: string) => (text.trim() ? text.trim().split(/\s+/).length : 0);

export interface VoiceoverStatus {
  total: number;
  recorded: number;
  /** Recorded, but the text has changed since. */
  stale: number;
  missing: number;
  /** Keys of stale beats. */
  staleKeys: string[];
}

export function voiceoverStatus(p: KsPresentation): VoiceoverStatus {
  const st: VoiceoverStatus = { total: 0, recorded: 0, stale: 0, missing: 0, staleKeys: [] };
  for (const [key, cur] of currentBeats(p)) {
    st.total++;
    const r = p.voiceover?.beats[key];
    if (!r) st.missing++;
    else if (r.hash !== cur.hash) {
      st.stale++;
      st.staleKeys.push(key);
    } else st.recorded++;
  }
  return st;
}

export interface ImportReport {
  /** Beats taken from the manifest (their audio found). */
  matched: string[];
  /** In the manifest but recorded from different text than the beat has now. */
  stale: string[];
  /** In the manifest but no such beat in the presentation. */
  unknown: string[];
  /** In the manifest but the audio file wasn't among the files given. */
  missingFiles: string[];
}

/**
 * Merge a manifest into the presentation's voiceover (mutates p.voiceover). `hasFile` says whether
 * the audio for a manifest entry was found. Beats already recorded and not in this manifest are kept,
 * so a partial run adds to the voiceover. Recordings made from older text are kept too (they show
 * as out of date), since the text might be changed back.
 */
export function applyManifest(p: KsPresentation, m: Manifest, hasFile: (b: ManifestBeat) => boolean, now = new Date()): ImportReport {
  const cur = currentBeats(p);
  const rep: ImportReport = { matched: [], stale: [], unknown: [], missingFiles: [] };
  const beats: Record<string, KsVoiceoverBeat> = { ...(p.voiceover?.beats ?? {}) };
  for (const b of m.beats) {
    const c = cur.get(b.id);
    if (!c) {
      rep.unknown.push(b.id);
      continue;
    }
    if (!hasFile(b)) {
      rep.missingFiles.push(b.id);
      continue;
    }
    // A manifest without fingerprints (made by hand or another tool) is taken as matching the current text.
    const h = b.hash || c.hash;
    beats[b.id] = { ms: b.ms, hash: h, ...(b.words?.length ? { words: b.words.map((w) => Math.max(0, Math.round(w))) } : {}) };
    if (h === c.hash) rep.matched.push(b.id);
    else rep.stale.push(b.id);
  }
  if (Object.keys(beats).length) {
    const vo: KsVoiceover = {
      version: 1,
      ...(m.engine ? { engine: m.engine } : p.voiceover?.engine ? { engine: p.voiceover.engine } : {}),
      ...(m.voice ? { voice: m.voice } : p.voiceover?.voice ? { voice: p.voiceover.voice } : {}),
      imported: now.toISOString(),
      beats,
    };
    p.voiceover = vo;
  }
  return rep;
}
