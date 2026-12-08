import type { PaperTemplate, Settings } from './types';

const LOWER = 'abcdefghijklmnopqrstuvwxyz'.split('');
const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
const UMLAUT = ['ä', 'ö', 'ü', 'ß', 'Ä', 'Ö', 'Ü'];
const DIGITS = '0123456789'.split('');
const PUNCT = ['.', ',', ':', ';', '!', '?', '-', '–', '(', ')', '[', ']', '"', "'", '/', '%', '€', '&'];
const MATH = ['+', '−', '·', '×', '÷', '=', '≠', '<', '>', '≤', '≥', '≈', '±', '√', 'π', '∞', '∫', 'Σ', 'Δ', '°', '→', '⇒', '⇔', '|', '^'];

export const DEFAULT_CHAR_LIST = [...LOWER, ...UPPER, ...UMLAUT, ...DIGITS, ...PUNCT, ...MATH].join(' ');

export const DEFAULT_WORD_LIST = [
  'und', 'die', 'der', 'das', 'ist', 'ein', 'eine', 'nicht', 'mit', 'zu', 'von', 'den', 'dem',
  'für', 'auf', 'sich', 'es', 'im', 'wir', 'dass', 'oder', 'wenn', 'also',
  'f(x)', "f'(x)", 'g(x)', 'dx', 'dy', 'lim', 'sin', 'cos', 'ln',
].join('\n');

export const DEFAULT_FREQUENT = 'e n i r s t a d h u l';

/** Namen für leicht verwechselbare Zeichen (Anzeige in der Aufnahme). */
export const CHAR_NAMES: Record<string, string> = {
  '-': 'Bindestrich',
  '–': 'Gedankenstrich (lang)',
  '−': 'Minuszeichen',
  '·': 'Malpunkt',
  '×': 'Malkreuz',
  '÷': 'Geteilt',
  '.': 'Punkt',
  ',': 'Komma',
  ':': 'Doppelpunkt',
  ';': 'Semikolon',
  '"': 'Anführungszeichen',
  "'": 'Apostroph / Strich',
  '|': 'Betragsstrich',
  '^': 'Dach (Zirkumflex)',
  '°': 'Grad',
  '/': 'Schrägstrich',
  '√': 'Wurzel',
  'π': 'Pi',
  '∞': 'Unendlich',
  '∫': 'Integral',
  'Σ': 'Summe (Sigma)',
  'Δ': 'Delta',
  '→': 'Pfeil',
  '⇒': 'Folgepfeil',
  '⇔': 'Äquivalenzpfeil',
  '≈': 'ungefähr',
  '≠': 'ungleich',
  '≤': 'kleiner gleich',
  '≥': 'größer gleich',
  '±': 'plus/minus',
  '€': 'Euro',
  '&': 'und-Zeichen',
  '0': 'Null',
  'O': 'großes O',
  'o': 'kleines o',
  'l': 'kleines L',
  'I': 'großes i',
  '1': 'Eins',
};

export function defaultSettings(): Settings {
  // Primäres Eingabegerät präzise (Maus/Touchpad) → Laptop: Maus erlauben. iPad: nur Pencil.
  const finePointer = typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches;
  return {
    capture: {
      charList: DEFAULT_CHAR_LIST,
      wordList: DEFAULT_WORD_LIST,
      frequentChars: DEFAULT_FREQUENT,
      targetChar: 4,
      targetFrequent: 8,
      targetWord: 3,
      allowNonPen: finePointer,
      capPx: 80,
      slots: 1,
      order: 'rounds',
      ascender: 1.3,
      xHeight: 0.6,
      descender: 0.6,
      gap: 0.12,
    },
    pen: {
      color: '#1a1a1a',
      widthMm: 0.35,
      capHeightMm: 3.0,
      pressure: 0.5,
    },
    natural: { ...DEFAULT_NATURAL },
    write: {
      paperId: 'builtin-grid',
      seed: 'tinte-2024',
      wordsInside: false,
      asciiShortcuts: true,
    },
    lastBackupAt: 0,
    changedSinceBackup: false,
  };
}

export const DEFAULT_NATURAL = {
  size: 4,
  rotation: 2,
  baseline: 3,
  letterSpacing: 3,
  wordSpace: 55,
  wordSpacing: 15,
  tracking: 0,
  slant: 0,
  wander: 3,
  lineTilt: 0.3,
};

export function builtinPapers(): PaperTemplate[] {
  const now = 0;
  return [
    {
      id: 'builtin-grid',
      name: 'Kariert 5 mm',
      source: 'grid',
      widthMm: 210,
      heightMm: 297,
      calib: { top: 15, bottom: 12, left: 15, right: 12, firstLine: 20, lineSpacing: 5, linesPerRow: 1 },
      builtin: true,
      created: now,
    },
    {
      id: 'builtin-lines',
      name: 'Liniert 8 mm',
      source: 'lines',
      widthMm: 210,
      heightMm: 297,
      calib: { top: 20, bottom: 15, left: 20, right: 15, firstLine: 28, lineSpacing: 8, linesPerRow: 1 },
      builtin: true,
      created: now,
    },
    {
      id: 'builtin-blank',
      name: 'Blanko',
      source: 'blank',
      widthMm: 210,
      heightMm: 297,
      calib: { top: 20, bottom: 15, left: 20, right: 20, firstLine: 28, lineSpacing: 9, linesPerRow: 1 },
      builtin: true,
      created: now,
    },
  ];
}

/** Zerlegt eine Liste (Leerzeichen/Zeilen getrennt) in eindeutige Einträge. */
export function parseList(s: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of s.normalize('NFC').split(/\s+/)) {
    const t = raw.trim();
    if (t && !seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}
