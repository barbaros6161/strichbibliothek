/**
 * Satz-Engine: Text → Seiten mit positionierten Glyphen.
 *
 * Einheiten innerhalb einer Zeile: Versalhöhen („cap“), y nach oben.
 * Seitenkoordinaten: mm, Ursprung oben links, y nach unten.
 */
import type { Glyph, NaturalSettings, PaperCalibration } from '../core/types';
import { Rng } from '../core/rng';
import { parseParagraph, preprocess, type MNode } from './parse';
import { mul, rotateAround, scale, translate, type Mat } from './mat';

export interface GlyphLibrary {
  variants(key: string): Glyph[];
  /** alle Schlüssel mit mehr als einem Zeichen (Wort-Aufnahmen) */
  wordKeys(): string[];
}

export interface TypesetInput {
  text: string;
  paper: { widthMm: number; heightMm: number; calib: PaperCalibration };
  capHeightMm: number;
  natural: NaturalSettings;
  seed: string;
  wordsInside: boolean;
  asciiShortcuts: boolean;
  lib: GlyphLibrary;
}

export interface PlacedItem {
  /** Striche in lokalen Glyphen-Koordinaten, Stride 4 */
  strokes: number[][];
  /** lokale Koordinaten → Seiten-mm */
  m: Mat;
  /** gesetzt, wenn für das Zeichen keine Aufnahme existiert (nur Vorschau) */
  missing?: string;
  /** Breite des Platzhalters (lokal) */
  w: number;
}

export interface PageLayout {
  items: PlacedItem[];
}

export interface TypesetResult {
  pages: PageLayout[];
  /** fehlende Zeichen → Anzahl */
  missing: Map<string, number>;
  /** Zeichen, die über einen Ersatz dargestellt wurden (z. B. „ → ") */
  substituted: Map<string, string>;
  error?: string;
}

// ---------------------------------------------------------------------------

interface Item {
  strokes: number[][];
  x: number;
  y: number;
  s: number;
  rot: number;
  /** Drehpunkt (lokal x) */
  pivot: number;
  /** lokale Breite */
  w: number;
  minY: number;
  maxY: number;
  missing?: string;
  /** keine Neigung/Drehung (generierte Linien) */
  generated?: boolean;
}

interface Box {
  items: Item[];
  /** Laufweite */
  w: number;
  /** rechte Tintenkante */
  ink: number;
  asc: number;
  desc: number;
}

const NOM_ASC = 1.32;
const NOM_DESC = 0.58;

/** Ersatzzeichen, falls keine Aufnahme existiert */
const FALLBACK: Record<string, { key: string; dy?: number }[]> = {
  '„': [{ key: '"', dy: -0.82 }],
  '“': [{ key: '"' }],
  '”': [{ key: '"' }],
  '«': [{ key: '"' }],
  '»': [{ key: '"' }],
  '‚': [{ key: "'", dy: -0.82 }],
  '‘': [{ key: "'" }],
  '’': [{ key: "'" }],
  '´': [{ key: "'" }],
  '`': [{ key: "'" }],
  '′': [{ key: "'" }],
  '"': [{ key: '“' }, { key: '”' }],
  "'": [{ key: '’' }, { key: '′' }],
  '−': [{ key: '-' }, { key: '–' }],
  '–': [{ key: '-' }, { key: '−' }],
  '—': [{ key: '–' }, { key: '-' }],
  '-': [{ key: '−' }, { key: '–' }],
  '*': [{ key: '·' }],
  '⋅': [{ key: '·' }],
  '∙': [{ key: '·' }],
  '∑': [{ key: 'Σ' }],
  'Σ': [{ key: '∑' }],
  '∆': [{ key: 'Δ' }],
  'Δ': [{ key: '∆' }],
  'µ': [{ key: 'μ' }],
  'μ': [{ key: 'µ' }],
  'ẞ': [{ key: 'ß' }],
  'ℝ': [{ key: 'R' }],
  'ℕ': [{ key: 'N' }],
  'ℤ': [{ key: 'Z' }],
  'ℚ': [{ key: 'Q' }],
  'ℂ': [{ key: 'C' }],
  '↔': [{ key: '⇔' }],
  '⟹': [{ key: '⇒' }],
  '⟺': [{ key: '⇔' }],
  '∣': [{ key: '|' }],
};
const SEQ: Record<string, string> = { '…': '...', '⋯': '···' };

const LETTER = /\p{L}/u;
const TAU = Math.PI * 2;

class Ctx {
  private last = new Map<string, string>();
  readonly missing = new Map<string, number>();
  readonly substituted = new Map<string, string>();
  readonly wordKeys: Map<string, string[][]>;
  readonly nat: {
    size: number; rot: number; base: number; letter: number; word: number; wordJ: number; tracking: number;
  };

  constructor(readonly input: TypesetInput, readonly rng: Rng) {
    const n = input.natural;
    this.nat = {
      size: n.size / 100,
      rot: (n.rotation * Math.PI) / 180,
      base: n.baseline / 100,
      letter: n.letterSpacing / 100,
      word: Math.max(0.05, n.wordSpace / 100),
      wordJ: n.wordSpacing / 100,
      tracking: n.tracking / 100,
    };
    // Wort-Schlüssel nach erstem Zeichen gruppiert, längste zuerst
    this.wordKeys = new Map();
    const keys = input.lib.wordKeys().map((k) => Array.from(k)).filter((k) => k.length > 1);
    keys.sort((a, b) => b.length - a.length);
    for (const k of keys) {
      let list = this.wordKeys.get(k[0]);
      if (!list) this.wordKeys.set(k[0], (list = []));
      list.push(k);
    }
  }

  pick(key: string): Glyph | null {
    const list = this.input.lib.variants(key);
    if (!list.length) return null;
    const lastId = this.last.get(key);
    const cands = list.length > 1 && lastId ? list.filter((g) => g.id !== lastId) : list;
    const g = cands[this.rng.int(cands.length)];
    this.last.set(key, g.id);
    return g;
  }

  wordGap(): number {
    return this.nat.word * (1 + this.rng.tri(this.nat.wordJ));
  }
}

function emptyBox(): Box {
  return { items: [], w: 0, ink: 0, asc: 0, desc: 0 };
}

function addItem(box: Box, it: Item): void {
  box.items.push(it);
  box.asc = Math.max(box.asc, it.y + it.maxY * it.s);
  box.desc = Math.max(box.desc, -(it.y + it.minY * it.s));
  box.ink = Math.max(box.ink, it.x + it.w * it.s);
}

function mergeBox(into: Box, b: Box, dx: number, dy: number): void {
  for (const it of b.items) addItem(into, { ...it, x: it.x + dx, y: it.y + dy });
}

/** Generierter Strich (Bruchstrich, Wurzel) mit leichtem Zittern */
function genStroke(ctx: Ctx, poly: [number, number][], s: number): number[] {
  const rng = ctx.rng;
  const out: number[] = [];
  let total = 0;
  const lens: number[] = [0];
  for (let i = 1; i < poly.length; i++) {
    total += Math.hypot(poly[i][0] - poly[i - 1][0], poly[i][1] - poly[i - 1][1]);
    lens.push(total);
  }
  const steps = Math.max(8, Math.ceil(total / 0.04));
  const amp = 0.012 * s;
  const ph1 = rng.range(0, TAU), ph2 = rng.range(0, TAU);
  const f1 = rng.range(1.2, 2.2), f2 = rng.range(3.5, 6);
  let seg = 1;
  for (let k = 0; k <= steps; k++) {
    const d = (k / steps) * total;
    while (seg < poly.length - 1 && lens[seg] < d) seg++;
    const a = poly[seg - 1], b = poly[seg];
    const sl = lens[seg] - lens[seg - 1] || 1;
    const t = (d - lens[seg - 1]) / sl;
    const x = a[0] + (b[0] - a[0]) * t;
    const y = a[1] + (b[1] - a[1]) * t;
    const u = k / steps;
    // senkrecht zur Laufrichtung zittern
    const nx = -(b[1] - a[1]) / sl, ny = (b[0] - a[0]) / sl;
    const wob = amp * (Math.sin(u * TAU * f1 + ph1) * 0.7 + Math.sin(u * TAU * f2 + ph2) * 0.3);
    const p = 0.38 + 0.3 * Math.sin(Math.PI * Math.min(1, u * 1.15));
    out.push(x + nx * wob, y + ny * wob, p, 0);
  }
  return out;
}

function genItem(strokes: number[][]): Item {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const s of strokes)
    for (let i = 0; i < s.length; i += 4) {
      minX = Math.min(minX, s[i]);
      maxX = Math.max(maxX, s[i]);
      minY = Math.min(minY, s[i + 1]);
      maxY = Math.max(maxY, s[i + 1]);
    }
  return { strokes, x: 0, y: 0, s: 1, rot: 0, pivot: 0, w: maxX, minY, maxY, generated: true };
}

function glyphItem(ctx: Ctx, g: Glyph, x: number, y: number, s: number): Item {
  const n = ctx.nat;
  const sj = s * (1 + ctx.rng.tri(n.size));
  const rot = ctx.rng.tri(n.rot) / Math.max(1, g.width);
  const dy = ctx.rng.tri(n.base) * s;
  return { strokes: g.strokes, x, y: y + dy, s: sj, rot, pivot: g.width / 2, w: g.width, minY: g.minY, maxY: g.maxY };
}

function placeChar(ctx: Ctx, box: Box, c: string, s: number): void {
  if (c === '\f') return;
  let g = ctx.pick(c);
  let dy = 0;
  if (!g) {
    for (const fb of FALLBACK[c] ?? []) {
      g = ctx.pick(fb.key);
      if (g) {
        dy = fb.dy ?? 0;
        ctx.substituted.set(c, fb.key);
        break;
      }
    }
  }
  if (!g && SEQ[c]) {
    for (const ch of SEQ[c]) placeChar(ctx, box, ch, s);
    return;
  }
  if (!g) {
    ctx.missing.set(c, (ctx.missing.get(c) ?? 0) + 1);
    addItem(box, { strokes: [], x: box.w, y: 0, s, rot: 0, pivot: 0, w: 0.5, minY: 0, maxY: 1, missing: c });
    box.w += 0.62 * s;
    return;
  }
  const it = glyphItem(ctx, g, box.w, dy * s, s);
  addItem(box, it);
  box.w += (g.advance + ctx.nat.tracking + ctx.rng.tri(ctx.nat.letter)) * it.s;
}

function placeRun(ctx: Ctx, box: Box, run: string[], s: number): void {
  let i = 0;
  while (i < run.length) {
    let used = false;
    const cands = ctx.wordKeys.get(run[i]);
    if (cands) {
      for (const key of cands) {
        if (i + key.length > run.length) continue;
        let ok = true;
        for (let j = 1; j < key.length; j++)
          if (run[i + j] !== key[j]) {
            ok = false;
            break;
          }
        if (!ok) continue;
        if (!ctx.input.wordsInside) {
          const before = i > 0 ? run[i - 1] : '';
          const after = i + key.length < run.length ? run[i + key.length] : '';
          if ((before && LETTER.test(before)) || (after && LETTER.test(after))) continue;
        }
        const g = ctx.pick(key.join(''));
        if (!g) continue;
        const it = glyphItem(ctx, g, box.w, 0, s);
        addItem(box, it);
        box.w += (g.advance + ctx.nat.tracking + ctx.rng.tri(ctx.nat.letter)) * it.s;
        i += key.length;
        used = true;
        break;
      }
    }
    if (!used) {
      placeChar(ctx, box, run[i], s);
      i++;
    }
  }
}

function buildSeq(ctx: Ctx, nodes: MNode[], s: number): Box {
  const box = emptyBox();
  let run: string[] = [];
  let lastScript: { t: 'sup' | 'sub'; x0: number; end: number } | null = null;
  const flush = () => {
    if (run.length) {
      placeRun(ctx, box, run, s);
      run = [];
      lastScript = null;
    }
  };
  for (const node of nodes) {
    if (node.t === 'ch') {
      run.push(node.c);
      continue;
    }
    flush();
    switch (node.t) {
      case 'sp':
        box.w += ctx.wordGap() * s;
        lastScript = null;
        break;
      case 'grp': {
        const inner = buildSeq(ctx, node.body, s);
        mergeBox(box, inner, box.w, 0);
        box.w += inner.w;
        lastScript = null;
        break;
      }
      case 'sup':
      case 'sub': {
        const sc = Math.max(0.3, s * 0.62);
        const inner = buildSeq(ctx, node.body, sc);
        const shift = node.t === 'sup' ? 0.55 * s : -0.24 * s;
        let x0 = box.w;
        const stack = lastScript as { t: 'sup' | 'sub'; x0: number; end: number } | null;
        if (stack && stack.t !== node.t) x0 = stack.x0;
        mergeBox(box, inner, x0, shift);
        const end = x0 + inner.w + 0.03 * s;
        box.w = Math.max(stack && stack.t !== node.t ? stack.end : box.w, end);
        lastScript = stack && stack.t !== node.t ? null : { t: node.t, x0, end };
        break;
      }
      case 'frac': {
        const sc = Math.max(0.4, s * (s > 0.95 ? 0.78 : 0.85));
        const num = buildSeq(ctx, node.num, sc);
        const den = buildSeq(ctx, node.den, sc);
        const pad = 0.1 * s;
        const W = Math.max(num.ink, den.ink, 0.3 * s) + 2 * pad;
        const axis = 0.42 * s;
        const gap = 0.15 * s;
        const numY = axis + gap + Math.max(num.desc, 0);
        const denY = axis - gap - Math.max(den.asc, 0.5 * sc);
        const x0 = box.w + 0.05 * s;
        mergeBox(box, num, x0 + (W - num.ink) / 2, numY);
        mergeBox(box, den, x0 + (W - den.ink) / 2, denY);
        const slope = ctx.rng.tri(0.02) * s;
        const bar = genItem([genStroke(ctx, [[0, 0], [W - 0.06 * s, slope]], s)]);
        bar.x = x0 + 0.03 * s;
        bar.y = axis;
        addItem(box, bar);
        box.w = x0 + W + 0.1 * s;
        lastScript = null;
        break;
      }
      case 'sqrt': {
        const inner = buildSeq(ctx, node.body, s);
        const top = Math.max(inner.asc, 0.78 * s) + 0.14 * s;
        const bottom = -Math.max(inner.desc, 0) - 0.04 * s;
        const x0 = box.w + 0.04 * s;
        const hookX = 0.3 * s;
        const contentX = 0.48 * s;
        const endX = contentX + Math.max(inner.ink, 0.3 * s) + 0.08 * s;
        const mid = bottom + (top - bottom) * 0.42;
        const rad = genItem([
          genStroke(ctx, [[0, mid - 0.02 * s], [0.1 * s, mid + 0.04 * s], [hookX, bottom], [contentX - 0.02 * s, top], [endX, top]], s),
        ]);
        rad.x = x0;
        addItem(box, rad);
        mergeBox(box, inner, x0 + contentX, 0);
        box.w = x0 + endX + 0.1 * s;
        lastScript = null;
        break;
      }
    }
  }
  flush();
  return box;
}

// ---------------------------------------------------------------------------

interface Word {
  box: Box;
  /** Anzahl Leerzeichen davor */
  spaces: number;
  /** tatsächlicher Abstand davor (cap) */
  gap: number;
}

function splitWords(nodes: MNode[]): { words: MNode[][]; spaces: number[] } {
  const words: MNode[][] = [];
  const spaces: number[] = [];
  let cur: MNode[] = [];
  let sp = 0;
  for (const n of nodes) {
    if (n.t === 'sp') {
      if (cur.length) {
        words.push(cur);
        spaces.push(sp);
        cur = [];
        sp = 0;
      }
      sp++;
    } else cur.push(n);
  }
  if (cur.length) {
    words.push(cur);
    spaces.push(sp);
  }
  return { words, spaces };
}

/** Zu breite Wörter an Glyphen-Grenzen aufteilen */
function forceBreak(box: Box, maxW: number): Box[] {
  const items = [...box.items].sort((a, b) => a.x - b.x);
  const out: Box[] = [];
  let cur = emptyBox();
  let start = 0;
  for (const it of items) {
    const right = it.x + it.w * it.s;
    if (cur.items.length && right - start > maxW) {
      cur.w = cur.ink + 0.1;
      out.push(cur);
      cur = emptyBox();
      start = it.x;
    }
    addItem(cur, { ...it, x: it.x - start });
  }
  cur.w = Math.max(cur.ink, box.w - start);
  out.push(cur);
  return out;
}

export function paperLineYs(paper: TypesetInput['paper']): number[] {
  const c = paper.calib;
  const sp = Math.max(1, c.lineSpacing);
  const ys: number[] = [];
  const bottom = paper.heightMm - c.bottom + 1e-6;
  for (let y = c.firstLine; y <= bottom && ys.length < 2000; y += sp) if (y >= c.top - 1e-6) ys.push(y);
  return ys;
}

export function typeset(input: TypesetInput): TypesetResult {
  const rng = new Rng(input.seed || '0');
  const ctx = new Ctx(input, rng);
  const cap = Math.max(0.5, input.capHeightMm);
  const c = input.paper.calib;
  const ys = paperLineYs(input.paper);
  const pages: PageLayout[] = [];
  const result: TypesetResult = { pages, missing: ctx.missing, substituted: ctx.substituted };
  const lineW = (input.paper.widthMm - c.left - c.right) / cap;
  if (!ys.length || lineW <= 1) {
    result.error = 'Die Papier-Kalibrierung lässt keinen Platz für Text (Ränder/erste Linie prüfen).';
    pages.push({ items: [] });
    return result;
  }
  const n = Math.max(1, Math.round(c.linesPerRow));
  const sp = Math.max(1, c.lineSpacing);
  const tol = 0.08 * sp;
  const tanSlant = Math.tan((input.natural.slant * Math.PI) / 180);
  const wanderAmp = input.natural.wander / 100;

  let page: PageLayout = { items: [] };
  pages.push(page);
  let k = -1;
  let prevBelow = 0;

  const newPage = () => {
    page = { items: [] };
    pages.push(page);
    k = -1;
    prevBelow = 0;
  };

  const nextIndex = (above: number): number => {
    let need: number;
    let next: number;
    if (k < 0) {
      next = 0;
      need = above - tol - Math.max(0, ys[0] - c.top);
    } else {
      next = k + n;
      need = prevBelow + above - tol;
    }
    if (need > 0) next += Math.ceil(Math.ceil(need / sp) / n) * n;
    return next;
  };

  const placeLine = (words: Word[], indent: number) => {
    let asc = 0, desc = 0;
    for (const w of words) {
      asc = Math.max(asc, w.box.asc);
      desc = Math.max(desc, w.box.desc);
    }
    const above = Math.max(0, asc - NOM_ASC) * cap;
    const below = Math.max(0, desc - NOM_DESC) * cap;
    let idx = nextIndex(above);
    if (idx >= ys.length) {
      newPage();
      idx = Math.min(nextIndex(above), ys.length - 1);
    }
    k = idx;
    prevBelow = below;
    const baseY = ys[idx];
    const left = c.left + rng.tri(0.35);
    const tanTilt = Math.tan((rng.tri(input.natural.lineTilt) * Math.PI) / 180);
    const ph1 = rng.range(0, TAU), ph2 = rng.range(0, TAU);
    const l1 = rng.range(22, 40), l2 = rng.range(7, 13);
    const wander = (x: number) => wanderAmp * (0.65 * Math.sin((x / l1) * TAU + ph1) + 0.35 * Math.sin((x / l2) * TAU + ph2));
    // Zeile (cap-Einheiten, y oben) → Seite (mm, y unten), mit Neigung der Zeile
    const lineToPage: Mat = [cap, -cap * tanTilt, 0, -cap, left, baseY];
    const shear: Mat = [1, 0, tanSlant, 1, 0, 0];
    let x = indent;
    words.forEach((w, wi) => {
      if (wi > 0) x += w.gap;
      for (const it of w.box.items) {
        const gx = x + it.x;
        const cx = gx + (it.w * it.s) / 2;
        let m: Mat = scale(it.s, it.s);
        if (it.rot) m = mul(rotateAround(it.rot, it.pivot * it.s, 0), m);
        m = mul(translate(gx, it.y + wander(cx)), m);
        if (tanSlant) m = mul(shear, m);
        m = mul(lineToPage, m);
        page.items.push({ strokes: it.strokes, m, missing: it.missing, w: it.w });
      }
      x += w.box.w;
    });
  };

  const text = preprocess(input.text, input.asciiShortcuts).replace(/\n?\\newpage\n?/g, '\n\f\n');
  for (const para of text.split('\n')) {
    if (para === '\f') {
      if (page.items.length || k >= 0) newPage();
      continue;
    }
    const nodes = parseParagraph(para);
    const { words: wordNodes, spaces } = splitWords(nodes);
    if (!wordNodes.length) {
      // Leerzeile
      k = k < 0 ? 0 : k + n;
      prevBelow = 0;
      if (k >= ys.length) newPage();
      continue;
    }
    const words: Word[] = wordNodes.map((wn, i) => ({ box: buildSeq(ctx, wn, 1), spaces: spaces[i], gap: 0 }));
    let indent = spaces[0] ? spaces[0] * ctx.nat.word : 0;
    let line: Word[] = [];
    let x = indent;
    for (const w of words) {
      const gap = line.length ? w.spaces * ctx.wordGap() : 0;
      if (line.length && x + gap + w.box.ink > lineW) {
        placeLine(line, indent);
        line = [];
        indent = 0;
        x = 0;
      }
      if (!line.length && x + w.box.ink > lineW) {
        // Wort passt in keine Zeile: an Glyphen-Grenzen umbrechen
        const parts = forceBreak(w.box, lineW - x);
        for (let i = 0; i < parts.length - 1; i++) {
          placeLine([{ box: parts[i], spaces: 0, gap: 0 }], indent);
          indent = 0;
          x = 0;
        }
        const lastPart = parts[parts.length - 1];
        line = [{ box: lastPart, spaces: 0, gap: 0 }];
        x += lastPart.w;
        continue;
      }
      w.gap = line.length ? gap : 0;
      line.push(w);
      x += w.gap + w.box.w;
    }
    if (line.length) placeLine(line, indent);
  }
  return result;
}
