/** Export/Import der kompletten Bibliothek als JSON-Datei. */
import { mergeDeep, store, uid } from '../core/store';
import { defaultSettings } from '../core/defaults';
import type { Glyph, PaperTemplate, Settings } from '../core/types';
import * as db from '../core/db';

const FORMAT = 'strichbibliothek';
const VERSION = 1;

interface PaperJson extends Omit<PaperTemplate, 'file' | 'preview'> {
  fileBase64?: string;
}

interface BackupJson {
  format: typeof FORMAT;
  version: number;
  exportedAt: string;
  settings: Settings;
  text: string;
  glyphs: Glyph[];
  papers: PaperJson[];
}

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode(...bytes.subarray(i, i + CH));
  return btoa(s);
}

function fromBase64(b64: string): ArrayBuffer {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out.buffer;
}

export async function createBackup(): Promise<File> {
  await store.flushSettings();
  const data: BackupJson = {
    format: FORMAT,
    version: VERSION,
    exportedAt: new Date().toISOString(),
    settings: store.settings,
    text: store.text,
    glyphs: store.allGlyphs(),
    papers: store.papers.map((p) => {
      const { file, preview: _preview, ...rest } = p;
      return { ...rest, fileBase64: file ? toBase64(file) : undefined };
    }),
  };
  const json = JSON.stringify(data);
  const d = new Date();
  const p = (x: number) => String(x).padStart(2, '0');
  const name = `strichbibliothek-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.json`;
  return new File([json], name, { type: 'application/json' });
}

export function markBackedUp(): void {
  store.updateSettings((s) => {
    s.lastBackupAt = Date.now();
    s.changedSinceBackup = false;
  });
}

export interface ParsedBackup {
  data: BackupJson;
  glyphs: number;
  papers: number;
}

function isGlyph(g: unknown): g is Glyph {
  const x = g as Glyph;
  return (
    !!x &&
    typeof x.id === 'string' &&
    typeof x.key === 'string' &&
    Array.isArray(x.strokes) &&
    x.strokes.every((s) => Array.isArray(s) && s.every((n) => typeof n === 'number')) &&
    typeof x.advance === 'number'
  );
}

export async function parseBackup(file: File): Promise<ParsedBackup> {
  let data: BackupJson;
  try {
    data = JSON.parse(await file.text());
  } catch {
    throw new Error('Die Datei ist kein gültiges JSON.');
  }
  if (!data || data.format !== FORMAT) throw new Error('Das ist kein Backup der Strichbibliothek.');
  if (typeof data.version !== 'number' || data.version > VERSION) throw new Error('Das Backup stammt aus einer neueren App-Version.');
  data.glyphs = (Array.isArray(data.glyphs) ? data.glyphs : []).filter(isGlyph);
  data.papers = Array.isArray(data.papers) ? data.papers.filter((p) => p && typeof p.id === 'string' && p.calib) : [];
  return { data, glyphs: data.glyphs.length, papers: data.papers.length };
}

function restorePaper(p: PaperJson): PaperTemplate {
  const { fileBase64, ...rest } = p;
  return { ...rest, file: fileBase64 ? fromBase64(fileBase64) : undefined };
}

function fixGlyph(g: Glyph): Glyph {
  let minY = Infinity, maxY = -Infinity, maxX = 0;
  for (const s of g.strokes)
    for (let i = 0; i < s.length; i += 4) {
      maxX = Math.max(maxX, s[i]);
      minY = Math.min(minY, s[i + 1]);
      maxY = Math.max(maxY, s[i + 1]);
    }
  return {
    ...g,
    key: g.key.normalize('NFC'),
    kind: g.kind === 'word' ? 'word' : 'char',
    width: typeof g.width === 'number' ? g.width : maxX,
    minY: typeof g.minY === 'number' ? g.minY : minY,
    maxY: typeof g.maxY === 'number' ? g.maxY : maxY,
    created: typeof g.created === 'number' ? g.created : Date.now(),
  };
}

/** replace: alles ersetzen · merge: Fehlendes ergänzen, eigene Einstellungen behalten */
export async function applyBackup(b: ParsedBackup, mode: 'replace' | 'merge'): Promise<{ glyphs: number; papers: number }> {
  const glyphs = b.data.glyphs.map(fixGlyph);
  const papers = b.data.papers.map(restorePaper);
  if (mode === 'replace') {
    await store.replaceGlyphs(glyphs);
    await store.replacePapers(papers);
    const merged = mergeDeep(defaultSettings(), b.data.settings);
    store.updateSettings((s) => Object.assign(s, merged, { lastBackupAt: Date.now(), changedSinceBackup: false }));
    await store.flushSettings();
    if (typeof b.data.text === 'string') {
      store.setText(b.data.text);
      await db.put('kv', b.data.text, 'draft');
    }
    return { glyphs: glyphs.length, papers: papers.length };
  }
  const newGlyphs = glyphs.filter((g) => !store.hasGlyphId(g.id));
  await store.addGlyphs(newGlyphs);
  let addedPapers = 0;
  for (const p of papers) {
    if (store.papers.some((x) => x.id === p.id)) {
      if (p.builtin) continue;
      // gleiche ID, evtl. andere Kalibrierung: als Kopie übernehmen
      const existing = store.papers.find((x) => x.id === p.id)!;
      if (JSON.stringify(existing.calib) === JSON.stringify(p.calib) && existing.name === p.name) continue;
      await store.savePaper({ ...p, id: uid(), name: p.name + ' (Import)' });
    } else await store.savePaper(p);
    addedPapers++;
  }
  // Listen zusammenführen
  const s = b.data.settings?.capture;
  if (s) {
    store.updateSettings((cur) => {
      const addTokens = (a: string, b2: string, sep: string) => {
        const have = new Set(a.split(/\s+/));
        const extra = b2.split(/\s+/).filter((t) => t && !have.has(t));
        return extra.length ? a.trimEnd() + sep + extra.join(sep) : a;
      };
      if (typeof s.charList === 'string') cur.capture.charList = addTokens(cur.capture.charList, s.charList, ' ');
      if (typeof s.wordList === 'string') cur.capture.wordList = addTokens(cur.capture.wordList, s.wordList, '\n');
    });
  }
  return { glyphs: newGlyphs.length, papers: addedPapers };
}
