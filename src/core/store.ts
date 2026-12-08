import * as db from './db';
import { builtinPapers, defaultSettings, parseList } from './defaults';
import type { Glyph, PaperTemplate, Settings } from './types';
import { STRIDE } from './types';

type Topic = 'glyphs' | 'papers' | 'settings';
type Listener = () => void;

export function uid(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

export function mergeDeep<T>(base: T, over: unknown): T {
  if (!over || typeof over !== 'object' || Array.isArray(over)) return base;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(over as Record<string, unknown>)) {
    const b = out[k];
    if (b && typeof b === 'object' && !Array.isArray(b)) out[k] = mergeDeep(b, v);
    else if (v !== undefined && (b === undefined || typeof v === typeof b)) out[k] = v;
  }
  return out as T;
}

class Store {
  settings: Settings = defaultSettings();
  papers: PaperTemplate[] = [];
  text = '';
  private byKey = new Map<string, Glyph[]>();
  private byId = new Map<string, Glyph>();
  private listeners = new Map<Topic, Set<Listener>>();
  private saveTimer = 0;
  private textTimer = 0;
  private pRefCache: number | null = null;
  private version = 0;

  async init(): Promise<void> {
    const [glyphs, papers, settings, text] = await Promise.all([
      db.getAll<Glyph>('glyphs'),
      db.getAll<PaperTemplate>('papers'),
      db.get<Settings>('kv', 'settings'),
      db.get<string>('kv', 'draft'),
    ]);
    this.settings = mergeDeep(defaultSettings(), settings);
    this.text = text ?? DEMO_TEXT;
    for (const g of glyphs) this.index(g);
    // eingebaute Papiere ergänzen (Kalibrierung des Nutzers bleibt erhalten)
    const have = new Map(papers.map((p) => [p.id, p]));
    for (const b of builtinPapers()) if (!have.has(b.id)) await db.put('papers', b);
    this.papers = await db.getAll<PaperTemplate>('papers');
    this.sortPapers();
  }

  on(topic: Topic, fn: Listener): () => void {
    let set = this.listeners.get(topic);
    if (!set) this.listeners.set(topic, (set = new Set()));
    set.add(fn);
    return () => set!.delete(fn);
  }

  emit(topic: Topic): void {
    this.listeners.get(topic)?.forEach((fn) => fn());
  }

  /** Erhöht sich bei jeder Änderung der Bibliothek (für Caches). */
  get libraryVersion(): number {
    return this.version;
  }

  // ---------- Glyphen ----------

  private index(g: Glyph): void {
    g.key = g.key.normalize('NFC');
    let list = this.byKey.get(g.key);
    if (!list) this.byKey.set(g.key, (list = []));
    list.push(g);
    this.byId.set(g.id, g);
  }

  private unindex(id: string): Glyph | undefined {
    const g = this.byId.get(id);
    if (!g) return undefined;
    this.byId.delete(id);
    const list = this.byKey.get(g.key);
    if (list) {
      const i = list.findIndex((x) => x.id === id);
      if (i >= 0) list.splice(i, 1);
      if (!list.length) this.byKey.delete(g.key);
    }
    return g;
  }

  private glyphsChanged(): void {
    this.version++;
    this.pRefCache = null;
    this.markChanged();
    this.emit('glyphs');
  }

  variants(key: string): Glyph[] {
    return this.byKey.get(key) ?? [];
  }

  count(key: string): number {
    return this.byKey.get(key)?.length ?? 0;
  }

  has(key: string): boolean {
    return this.count(key) > 0;
  }

  keys(): string[] {
    return [...this.byKey.keys()];
  }

  allGlyphs(): Glyph[] {
    return [...this.byId.values()];
  }

  get glyphCount(): number {
    return this.byId.size;
  }

  async addGlyphs(glyphs: Glyph[]): Promise<void> {
    if (!glyphs.length) return;
    await db.putMany('glyphs', glyphs);
    for (const g of glyphs) this.index(g);
    this.glyphsChanged();
  }

  async deleteGlyph(id: string): Promise<Glyph | undefined> {
    const g = this.unindex(id);
    if (!g) return undefined;
    await db.del('glyphs', id);
    this.glyphsChanged();
    return g;
  }

  async deleteKey(key: string): Promise<Glyph[]> {
    const list = [...this.variants(key)];
    for (const g of list) this.unindex(g.id);
    await db.delMany('glyphs', list.map((g) => g.id));
    this.glyphsChanged();
    return list;
  }

  async clearGlyphs(): Promise<void> {
    await db.clear('glyphs');
    this.byKey.clear();
    this.byId.clear();
    this.glyphsChanged();
  }

  /** Median-Druck aller Aufnahmen – Referenz für druckabhängige Strichbreite. */
  pressureRef(): number {
    if (this.pRefCache !== null) return this.pRefCache;
    const sample: number[] = [];
    for (const g of this.byId.values()) {
      for (const s of g.strokes) {
        for (let i = 2; i < s.length; i += STRIDE * 3) if (s[i] > 0) sample.push(s[i]);
      }
      if (sample.length > 20000) break;
    }
    sample.sort((a, b) => a - b);
    this.pRefCache = sample.length ? sample[Math.floor(sample.length / 2)] : 0.5;
    return this.pRefCache;
  }

  // ---------- Listen ----------

  charList(): string[] {
    return parseList(this.settings.capture.charList);
  }

  wordList(): string[] {
    return parseList(this.settings.capture.wordList);
  }

  target(key: string, kind: 'char' | 'word'): number {
    const c = this.settings.capture;
    if (kind === 'word') return c.targetWord;
    return parseList(c.frequentChars).includes(key) ? c.targetFrequent : c.targetChar;
  }

  // ---------- Papier ----------

  private sortPapers(): void {
    const order = ['builtin-grid', 'builtin-lines', 'builtin-blank'];
    const rank = (p: PaperTemplate) => (p.builtin ? order.indexOf(p.id) : 10);
    this.papers.sort((a, b) => rank(a) - rank(b) || a.created - b.created);
  }

  paper(id: string): PaperTemplate {
    return this.papers.find((p) => p.id === id) ?? this.papers[0];
  }

  async savePaper(p: PaperTemplate): Promise<void> {
    await db.put('papers', p);
    const i = this.papers.findIndex((x) => x.id === p.id);
    if (i >= 0) this.papers[i] = p;
    else this.papers.push(p);
    this.sortPapers();
    this.markChanged();
    this.emit('papers');
  }

  async deletePaper(id: string): Promise<void> {
    await db.del('papers', id);
    this.papers = this.papers.filter((p) => p.id !== id);
    if (this.settings.write.paperId === id) this.updateSettings((s) => (s.write.paperId = this.papers[0]?.id ?? ''));
    this.markChanged();
    this.emit('papers');
  }

  async replacePapers(list: PaperTemplate[]): Promise<void> {
    await db.clear('papers');
    await db.putMany('papers', list);
    for (const b of builtinPapers()) if (!list.some((p) => p.id === b.id)) await db.put('papers', b);
    this.papers = await db.getAll<PaperTemplate>('papers');
    this.sortPapers();
    this.emit('papers');
  }

  // ---------- Einstellungen & Text ----------

  updateSettings(fn: (s: Settings) => void, emit = true): void {
    fn(this.settings);
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void db.put('kv', this.settings, 'settings'), 300);
    if (emit) this.emit('settings');
  }

  async flushSettings(): Promise<void> {
    clearTimeout(this.saveTimer);
    await db.put('kv', this.settings, 'settings');
  }

  setText(t: string): void {
    this.text = t;
    clearTimeout(this.textTimer);
    this.textTimer = window.setTimeout(() => void db.put('kv', t, 'draft'), 500);
  }

  private markChanged(): void {
    if (!this.settings.changedSinceBackup) this.updateSettings((s) => (s.changedSinceBackup = true), false);
  }

  /** Bibliothek komplett ersetzen (Import). */
  async replaceGlyphs(glyphs: Glyph[]): Promise<void> {
    await db.clear('glyphs');
    this.byKey.clear();
    this.byId.clear();
    await db.putMany('glyphs', glyphs);
    for (const g of glyphs) this.index(g);
    this.glyphsChanged();
  }

  hasGlyphId(id: string): boolean {
    return this.byId.has(id);
  }
}

export const DEMO_TEXT = `Kurvendiskussion

Gegeben ist die Funktion f(x) = x^{3} - 3x^{2} + 2 für alle reellen Zahlen x.
Für die Ableitung gilt f'(x) = 3x^{2} - 6x, also ist f'(x) = 0 für x = 0 oder x = 2.

Mittelwert: \\frac{a_{1} + a_{2}}{2} und der Flächeninhalt ist \\int f(x) dx ≈ 4,5.`;

export const store = new Store();
