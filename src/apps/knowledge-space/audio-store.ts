/**
 * Voiceover audio kept in this browser (IndexedDB), one entry per recorded beat, keyed by space and
 * beat. Audio is too large for the map file or localStorage; the map file keeps only the lengths
 * (voiceover.ts). Each entry carries the fingerprint of the text it was recorded from, so a stale
 * recording is never played for changed text. Also plays recordings for the player and Storyboard.
 */
import type { KsPresentation } from "./model";
import { voiceoverTiming } from "./voiceover";

const DB_NAME = "workbench-ks-voiceover";
const STORE = "audio";

interface AudioRec {
  id: string;
  space: string;
  beat: string;
  hash: string;
  blob: Blob;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("this browser can't store audio (no IndexedDB)"));
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const st = req.result.createObjectStore(STORE, { keyPath: "id" });
      st.createIndex("space", "space");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error("couldn't open the audio store"));
    };
  });
  return dbPromise;
}

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error("audio store transaction failed"));
  });

/** Store recordings (replacing any for the same beats). */
export async function putAudio(space: string, items: { beat: string; hash: string; blob: Blob }[]): Promise<void> {
  const d = await db();
  const tx = d.transaction(STORE, "readwrite");
  const st = tx.objectStore(STORE);
  for (const it of items) st.put({ id: `${space}\n${it.beat}`, space, beat: it.beat, hash: it.hash, blob: it.blob } satisfies AudioRec);
  await done(tx);
}

/** All recordings of a space, by beat key. */
export async function listAudio(space: string): Promise<Map<string, { hash: string; blob: Blob }>> {
  const d = await db();
  const tx = d.transaction(STORE, "readonly");
  const req = tx.objectStore(STORE).index("space").getAll(space);
  await done(tx);
  return new Map((req.result as AudioRec[]).map((r) => [r.beat, { hash: r.hash, blob: r.blob }]));
}

/** Delete a space's recordings; returns how many. */
export async function deleteAudio(space: string): Promise<number> {
  const d = await db();
  const tx = d.transaction(STORE, "readwrite");
  const st = tx.objectStore(STORE);
  const req = st.index("space").getAllKeys(space);
  let n = 0;
  req.onsuccess = () => {
    for (const k of req.result) st.delete(k);
    n = req.result.length;
  };
  await done(tx);
  return n;
}

/**
 * The recordings that apply to a presentation now: the voiceover lists the beat, its text is
 * unchanged, and this browser has the audio recorded from that text.
 */
export async function usableAudio(space: string, p: KsPresentation): Promise<Map<string, Blob>> {
  const out = new Map<string, Blob>();
  if (!p.voiceover) return out;
  let all: Map<string, { hash: string; blob: Blob }>;
  try {
    all = await listAudio(space);
  } catch {
    return out;
  }
  const valid = voiceoverTiming(p).ms;
  for (const [key] of valid) {
    const a = all.get(key);
    if (a && a.hash === p.voiceover.beats[key]?.hash) out.set(key, a.blob);
  }
  return out;
}

/** Plays recorded beats with an <audio> element; one at a time. */
export class RecordedVoice {
  private blobs = new Map<string, Blob>();
  private urls = new Map<string, string>();
  private el: HTMLAudioElement | null = null;
  private key: string | null = null;
  private onEnd: (() => void) | null = null;

  /** Load the usable recordings of a presentation; returns how many. */
  async load(space: string, p: KsPresentation): Promise<number> {
    this.blobs = await usableAudio(space, p);
    return this.blobs.size;
  }

  get size(): number {
    return this.blobs.size;
  }

  has(key: string): boolean {
    return this.blobs.has(key);
  }

  /** The beat playing and its position in ms, if any. */
  current(): { key: string; ms: number; ended: boolean } | null {
    if (!this.el || !this.key) return null;
    return { key: this.key, ms: this.el.currentTime * 1000, ended: this.el.ended };
  }

  /** Play a beat's recording from `offsetMs`. Returns false if there's none. */
  play(key: string, offsetMs = 0, onEnd?: () => void): boolean {
    const blob = this.blobs.get(key);
    if (!blob) return false;
    this.stop();
    let url = this.urls.get(key);
    if (!url) {
      url = URL.createObjectURL(blob);
      this.urls.set(key, url);
    }
    const el = new Audio(url);
    this.el = el;
    this.key = key;
    this.onEnd = onEnd ?? null;
    el.addEventListener("ended", () => {
      if (this.el !== el) return;
      const f = this.onEnd;
      this.onEnd = null;
      f?.();
    });
    const start = () => {
      if (offsetMs > 0) el.currentTime = Math.min(offsetMs / 1000, Math.max(0, (el.duration || 0) - 0.05));
      void el.play().catch(() => {
        /* Autoplay refused or interrupted: the clock carries on silently. */
      });
    };
    if (offsetMs > 0 && el.readyState < 1) el.addEventListener("loadedmetadata", start, { once: true });
    else start();
    return true;
  }

  stop(): void {
    if (this.el) {
      this.el.pause();
      this.el.removeAttribute("src");
    }
    this.el = null;
    this.key = null;
    this.onEnd = null;
  }

  dispose(): void {
    this.stop();
    for (const u of this.urls.values()) URL.revokeObjectURL(u);
    this.urls.clear();
  }
}
