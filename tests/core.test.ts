import { describe, expect, it } from 'vitest';
import { parseParagraph, preprocess } from '../src/layout/parse';
import { typeset, type GlyphLibrary, type TypesetInput } from '../src/layout/typeset';
import type { Glyph, PaperTemplate } from '../src/core/types';
import { DEFAULT_NATURAL } from '../src/core/defaults';
import { pageGeometry } from '../src/render/pageRender';
import { buildPdf } from '../src/render/pdfExport';
import { strokeGeometry, emptyGeom } from '../src/render/strokes';
import { PDFDocument } from 'pdf-lib';

// ---------- synthetische Bibliothek ----------

let idc = 0;
function fakeGlyph(key: string, width = 0.5): Glyph {
  const pts: number[] = [];
  for (let i = 0; i <= 20; i++) {
    const t = i / 20;
    pts.push(t * width, Math.sin(t * Math.PI) * 0.7, 0.3 + 0.4 * Math.sin(t * Math.PI), i * 8);
  }
  return { id: `g${idc++}`, key, kind: Array.from(key).length > 1 ? 'word' : 'char', strokes: [pts], width, advance: width + 0.12, minY: 0, maxY: 0.7, created: idc };
}

function makeLib(keys: string[], variants = 4): GlyphLibrary & { map: Map<string, Glyph[]> } {
  const map = new Map<string, Glyph[]>();
  for (const k of keys) map.set(k, Array.from({ length: variants }, () => fakeGlyph(k, Array.from(k).length > 1 ? 1.4 : 0.5)));
  return {
    map,
    variants: (k) => map.get(k) ?? [],
    wordKeys: () => [...map.keys()].filter((k) => Array.from(k).length > 1),
  };
}

const ALPHA = 'abcdefghijklmnopqrstuvwxyzäöüßABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,:;!?-()=+'.split('');

const A4: PaperTemplate = {
  id: 'p',
  name: 'Test',
  source: 'grid',
  widthMm: 210,
  heightMm: 297,
  calib: { top: 15, bottom: 12, left: 15, right: 12, firstLine: 20, lineSpacing: 5, linesPerRow: 1 },
  created: 0,
};

function input(text: string, lib: GlyphLibrary, over: Partial<TypesetInput> = {}): TypesetInput {
  return { text, paper: A4, capHeightMm: 3, natural: { ...DEFAULT_NATURAL }, seed: 'test', wordsInside: false, asciiShortcuts: true, lib, ...over };
}

// ---------- Parser ----------

describe('parser', () => {
  it('parst Hoch- und Tiefstellung', () => {
    expect(parseParagraph('x^{2}')).toEqual([{ t: 'ch', c: 'x' }, { t: 'sup', body: [{ t: 'ch', c: '2' }] }]);
    expect(parseParagraph('a_n')).toEqual([{ t: 'ch', c: 'a' }, { t: 'sub', body: [{ t: 'ch', c: 'n' }] }]);
  });
  it('parst verschachtelte Brüche', () => {
    const n = parseParagraph('\\frac{1}{\\frac{x^{2}}{2}}');
    expect(n).toHaveLength(1);
    expect(n[0].t).toBe('frac');
    const f = n[0] as Extract<(typeof n)[0], { t: 'frac' }>;
    expect(f.den[0].t).toBe('frac');
  });
  it('behandelt Leerzeichen in Klammern als Teil des Bruchs', () => {
    const n = parseParagraph('\\frac{a + b}{2} ist');
    expect(n[0].t).toBe('frac');
    expect(n.filter((x) => x.t === 'sp')).toHaveLength(1);
  });
  it('lässt unvollständige Syntax als Text stehen', () => {
    expect(parseParagraph('{a').map((x) => (x.t === 'ch' ? x.c : x.t)).join('')).toBe('{a');
    expect(parseParagraph('x^').map((x) => (x.t === 'ch' ? x.c : x.t)).join('')).toBe('x^');
    // unvollständiger Bruch: Befehl bleibt als Text sichtbar
    expect(parseParagraph('\\frac{a}').map((x) => (x.t === 'ch' ? x.c : x.t)).join('')).toBe('\\fracgrp');
  });
  it('ersetzt Makros und Kürzel', () => {
    expect(parseParagraph('\\pi r')).toEqual([{ t: 'ch', c: 'π' }, { t: 'sp' }, { t: 'ch', c: 'r' }]);
    expect(preprocess('a -> b <= c => d <=> e', true)).toBe('a → b ≤ c ⇒ d ⇔ e');
    expect(preprocess('x² + a₁', false)).toBe('x^{2} + a_{1}');
  });
});

// ---------- Satz ----------

describe('typeset', () => {
  const lib = makeLib([...ALPHA, 'und', 'f(x)']);

  it('ist deterministisch mit gleichem Seed', () => {
    const a = typeset(input('Hallo Welt, das ist ein Test.', lib));
    const b = typeset(input('Hallo Welt, das ist ein Test.', lib));
    expect(JSON.stringify(a.pages)).toBe(JSON.stringify(b.pages));
    const c = typeset(input('Hallo Welt, das ist ein Test.', lib, { seed: 'anders' }));
    expect(JSON.stringify(c.pages)).not.toBe(JSON.stringify(a.pages));
  });

  it('nimmt nie dieselbe Variante zweimal hintereinander', () => {
    const r = typeset(input('aaaaaaaaaaaaaaaaaaaa', lib));
    const ids = r.pages[0].items.map((it) => lib.map.get('a')!.findIndex((g) => g.strokes === it.strokes));
    for (let i = 1; i < ids.length; i++) expect(ids[i]).not.toBe(ids[i - 1]);
  });

  it('meldet fehlende Zeichen', () => {
    const r = typeset(input('a ∑ b ∑ €', lib));
    expect(r.missing.get('∑')).toBe(2);
    expect(r.missing.get('€')).toBe(1);
  });

  it('nutzt Wort-Aufnahmen bevorzugt (längster Treffer)', () => {
    const r = typeset(input('und f(x)=2', lib));
    const word = lib.map.get('und')!;
    const fx = lib.map.get('f(x)')!;
    const items = r.pages[0].items;
    expect(word.some((g) => g.strokes === items[0].strokes)).toBe(true);
    expect(fx.some((g) => g.strokes === items[1].strokes)).toBe(true);
    // nicht innerhalb von Wörtern, wenn ausgeschaltet
    const r2 = typeset(input('Grund', lib));
    expect(r2.pages[0].items).toHaveLength(5);
    const r3 = typeset(input('Grund', lib, { wordsInside: true }));
    expect(r3.pages[0].items).toHaveLength(3);
  });

  it('bricht zwischen Wörtern um und erzeugt neue Seiten', () => {
    const text = Array.from({ length: 1200 }, (_, i) => (i % 7 === 0 ? 'Mathematik' : 'und')).join(' ');
    const r = typeset(input(text, lib));
    expect(r.pages.length).toBeGreaterThan(1);
    const W = A4.widthMm - A4.calib.right + 1;
    for (const p of r.pages)
      for (const it of p.items) {
        expect(it.m[4]).toBeGreaterThanOrEqual(A4.calib.left - 1);
        expect(it.m[4]).toBeLessThan(W);
        expect(it.m[5]).toBeGreaterThanOrEqual(A4.calib.top - 1);
        expect(it.m[5]).toBeLessThanOrEqual(A4.heightMm - A4.calib.bottom + 2);
      }
  });

  it('setzt Grundlinien auf die Papierlinien', () => {
    const r = typeset(input('a\nb\n\nc', lib, { natural: { ...DEFAULT_NATURAL, baseline: 0, wander: 0, lineTilt: 0, rotation: 0, size: 0 } }));
    const ys = r.pages[0].items.map((it) => it.m[5]);
    expect(ys[0]).toBeCloseTo(20, 5);
    expect(ys[1]).toBeCloseTo(25, 5);
    expect(ys[2]).toBeCloseTo(35, 5); // Leerzeile übersprungen
  });

  it('gibt Brüchen zusätzlichen Platz', () => {
    const flat = { ...DEFAULT_NATURAL, baseline: 0, wander: 0, lineTilt: 0, rotation: 0, size: 0 };
    const r = typeset(input('a\n\\frac{\\frac{a}{b}}{\\frac{c}{d}}\nb', lib, { natural: flat }));
    const items = r.pages[0].items.filter((it) => it.strokes.length);
    const first = items[0].m[5];
    const last = items[items.length - 1].m[5];
    expect(last - first).toBeGreaterThan(10); // mehr als zwei normale Zeilen
  });

  it('meldet unmögliche Kalibrierung', () => {
    const bad = { ...A4, calib: { ...A4.calib, firstLine: 400 } };
    const r = typeset(input('abc', lib, { paper: bad }));
    expect(r.error).toBeTruthy();
  });
});

// ---------- Geometrie & PDF ----------

describe('Geometrie und PDF', () => {
  it('erzeugt Kurven und Punkte', () => {
    const g = emptyGeom();
    strokeGeometry([0, 0, 0.5, 1, 1, 0.5, 2, 0, 0.5, 3, 1, 0.5], { width: 0.3, pressure: 0.5, pRef: 0.5, tol: 0.01 }, g);
    expect(g.chunks.length).toBeGreaterThan(0);
    const d = emptyGeom();
    strokeGeometry([1, 1, 0.5], { width: 0.3, pressure: 0.5, pRef: 0.5, tol: 0.01 }, d);
    expect(d.dots).toHaveLength(1);
  });

  it('exportiert ein mehrseitiges PDF mit Vektor-Strichen', async () => {
    const lib = makeLib(ALPHA);
    const text = Array.from({ length: 900 }, () => 'Mathe').join(' ');
    const r = typeset(input(text, lib));
    const pen = { width: 0.35, pressure: 0.5, pRef: 0.5, tol: 0.012 };
    const geoms = r.pages.map((p) => pageGeometry(p, pen));
    const bytes = await buildPdf(geoms, A4, { color: '#1f4fa3', widthMm: 0.35, capHeightMm: 3, pressure: 0.5 }, 'Test');
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(r.pages.length);
    const { width, height } = doc.getPage(0).getSize();
    expect(width).toBeCloseTo((210 * 72) / 25.4, 1);
    expect(height).toBeCloseTo((297 * 72) / 25.4, 1);
  });

  it('bettet eine PDF-Vorlage als Vektor-Seite ein', async () => {
    const src = await PDFDocument.create();
    const page = src.addPage([500, 700]);
    page.drawLine({ start: { x: 0, y: 600 }, end: { x: 500, y: 600 } });
    const bytes = await src.save();
    const paper: PaperTemplate = {
      ...A4,
      source: 'pdf',
      widthMm: (500 * 25.4) / 72,
      heightMm: (700 * 25.4) / 72,
      file: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
      pdfPage: 0,
    };
    const lib = makeLib(ALPHA);
    const r = typeset(input('Hallo Welt', lib, { paper }));
    const pen = { width: 0.35, pressure: 0.5, pRef: 0.5, tol: 0.012 };
    const out = await buildPdf(r.pages.map((p) => pageGeometry(p, pen)), paper, { color: '#000000', widthMm: 0.35, capHeightMm: 3, pressure: 0.5 }, 'T');
    const doc = await PDFDocument.load(out);
    expect(doc.getPage(0).getSize().width).toBeCloseTo(500, 1);
    // eingebettete Seite = Form-XObject
    const raw = new TextDecoder('latin1').decode(out);
    expect(raw).toMatch(/\/Subtype\s*\/Form/);
  });
});
