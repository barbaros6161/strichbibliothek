/**
 * Eine aufgenommene Variante eines Zeichens oder Worts.
 *
 * Koordinaten in „Versalhöhen-Einheiten“: Grundlinie = 0, Versalhöhe = 1,
 * y zeigt nach oben, x = 0 am linken Strich-Anfang.
 * Jeder Strich ist ein flaches Array [x, y, druck, zeitMs, x, y, druck, zeitMs, …].
 */
export interface Glyph {
  id: string;
  key: string;
  kind: 'char' | 'word';
  strokes: number[][];
  /** Breite der Strich-Bounding-Box */
  width: number;
  /** Laufweite = Breite + kleiner Abstand */
  advance: number;
  minY: number;
  maxY: number;
  created: number;
}

export const STRIDE = 4;

export interface PaperCalibration {
  /** Ränder in mm */
  top: number;
  bottom: number;
  left: number;
  right: number;
  /** Position der ersten Linie von oben (mm) */
  firstLine: number;
  /** Abstand zwischen zwei Papierlinien (mm) */
  lineSpacing: number;
  /** Jede n-te Papierlinie wird beschrieben */
  linesPerRow: number;
}

export type PaperSource = 'pdf' | 'image' | 'grid' | 'lines' | 'blank';

export interface PaperTemplate {
  id: string;
  name: string;
  source: PaperSource;
  widthMm: number;
  heightMm: number;
  /** Originaldatei (PDF oder Bild) */
  file?: ArrayBuffer;
  mime?: string;
  /** Seitenindex in der PDF (0-basiert) */
  pdfPage?: number;
  /** Seitenanzahl der PDF */
  pdfPages?: number;
  /** Raster-Vorschau einer PDF-Vorlage (PNG), wird bei Bedarf neu erzeugt */
  preview?: ArrayBuffer;
  calib: PaperCalibration;
  builtin?: boolean;
  created: number;
}

export interface CaptureSettings {
  charList: string;
  wordList: string;
  frequentChars: string;
  targetChar: number;
  targetFrequent: number;
  targetWord: number;
  allowNonPen: boolean;
  capPx: number;
  slots: number;
  order: 'rounds' | 'sequential';
  /** Hilfslinien relativ zur Versalhöhe */
  ascender: number;
  xHeight: number;
  descender: number;
  /** Abstand, der zur Breite addiert wird (Laufweite) */
  gap: number;
}

export interface PenSettings {
  color: string;
  widthMm: number;
  capHeightMm: number;
  /** 0 = konstante Breite, 1 = stark druckabhängig */
  pressure: number;
}

export interface NaturalSettings {
  /** ± Prozent */
  size: number;
  /** ± Grad */
  rotation: number;
  /** ± Prozent der Versalhöhe */
  baseline: number;
  /** ± Prozent der Versalhöhe */
  letterSpacing: number;
  /** Grund-Wortabstand in Prozent der Versalhöhe */
  wordSpace: number;
  /** ± Prozent des Wortabstands */
  wordSpacing: number;
  /** zusätzlicher fester Buchstabenabstand in Prozent der Versalhöhe */
  tracking: number;
  /** globale Neigung in Grad (positiv = nach rechts) */
  slant: number;
  /** Amplitude des Grundlinien-Wanderns in Prozent der Versalhöhe */
  wander: number;
  /** ± Grad pro Zeile */
  lineTilt: number;
}

export interface WriteSettings {
  paperId: string;
  seed: string;
  wordsInside: boolean;
  asciiShortcuts: boolean;
}

export interface Settings {
  capture: CaptureSettings;
  pen: PenSettings;
  natural: NaturalSettings;
  write: WriteSettings;
  lastBackupAt: number;
  changedSinceBackup: boolean;
}
