/**
 * Parser für Text mit Mathe-Syntax:
 *   x^{2}  x^2      hochgestellt
 *   a_{n}  a_n      tiefgestellt
 *   \frac{a}{b}     Bruch (beliebig verschachtelt)
 *   \sqrt{x}        Wurzel mit Überstrich
 *   \pi, \cdot, …   Symbole
 *   \{ \} \^ \_ \\  wörtliche Zeichen
 */

export type MNode =
  | { t: 'ch'; c: string }
  | { t: 'sp' }
  | { t: 'sup'; body: MNode[] }
  | { t: 'sub'; body: MNode[] }
  | { t: 'frac'; num: MNode[]; den: MNode[] }
  | { t: 'sqrt'; body: MNode[] }
  | { t: 'grp'; body: MNode[] };

export const MACROS: Record<string, string> = {
  cdot: '·', times: '×', div: '÷', pm: '±', mp: '∓',
  neq: '≠', ne: '≠', leq: '≤', le: '≤', geq: '≥', ge: '≥', approx: '≈', equiv: '≡',
  infty: '∞', int: '∫', sum: 'Σ', prod: 'Π', partial: '∂', nabla: '∇',
  to: '→', rightarrow: '→', Rightarrow: '⇒', implies: '⇒', Leftrightarrow: '⇔', iff: '⇔', leftarrow: '←', Leftarrow: '⇐',
  deg: '°', circ: '°', degree: '°', minus: '−', euro: '€', cdots: '⋯', ldots: '…', dots: '…',
  in: '∈', notin: '∉', subset: '⊂', cup: '∪', cap: '∩', emptyset: '∅', forall: '∀', exists: '∃',
  R: 'ℝ', N: 'ℕ', Z: 'ℤ', Q: 'ℚ', C: 'ℂ', angle: '∠', perp: '⊥', parallel: '∥',
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η',
  theta: 'θ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ',
  phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  sqrtsign: '√', abs: '|',
};

const SUPERS: Record<string, string> = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁺': '+', '⁻': '-', 'ⁿ': 'n' };
const SUBS: Record<string, string> = { '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9', 'ₙ': 'n' };
const VULGAR: Record<string, string> = { '½': '\\frac{1}{2}', '⅓': '\\frac{1}{3}', '¼': '\\frac{1}{4}', '¾': '\\frac{3}{4}', '⅔': '\\frac{2}{3}' };

/** Vorverarbeitung: Normalisierung und optionale ASCII-Kürzel. */
export function preprocess(text: string, asciiShortcuts: boolean): string {
  let s = text.normalize('NFC').replace(/\r\n?/g, '\n').replace(/[   ]/g, ' ').replace(/\t/g, '    ');
  s = s.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻ⁿ]+/g, (m) => '^{' + [...m].map((c) => SUPERS[c]).join('') + '}');
  s = s.replace(/[₀₁₂₃₄₅₆₇₈₉ₙ]+/g, (m) => '_{' + [...m].map((c) => SUBS[c]).join('') + '}');
  s = s.replace(/[½⅓¼¾⅔]/g, (m) => VULGAR[m]);
  if (asciiShortcuts) {
    s = s
      .replace(/<=>/g, '⇔')
      .replace(/<->/g, '↔')
      .replace(/=>/g, '⇒')
      .replace(/->/g, '→')
      .replace(/<=/g, '≤')
      .replace(/>=/g, '≥')
      .replace(/!=/g, '≠')
      .replace(/\+-/g, '±')
      .replace(/~~/g, '≈');
  }
  return s;
}

class Parser {
  i = 0;
  constructor(private s: string) {}

  private peek(): string {
    const cp = this.s.codePointAt(this.i);
    return cp === undefined ? '' : String.fromCodePoint(cp);
  }

  /** Liest eine {…}-Gruppe; gibt null zurück (und setzt nichts), wenn keine passende Klammer folgt. */
  private group(): MNode[] | null {
    const save = this.i;
    while (this.s[this.i] === ' ') this.i++;
    if (this.s[this.i] !== '{') {
      this.i = save;
      return null;
    }
    // passende schließende Klammer vorhanden?
    let depth = 0;
    let j = this.i;
    for (; j < this.s.length; j++) {
      const c = this.s[j];
      if (c === '\\') {
        j++;
        continue;
      }
      if (c === '{') depth++;
      else if (c === '}' && --depth === 0) break;
    }
    if (j >= this.s.length) {
      this.i = save;
      return null;
    }
    this.i++;
    const body = this.seq(true);
    this.i++; // '}'
    return body;
  }

  /** Ein einzelnes Atom für x^2 / a_n / x^\pi */
  private atom(): MNode[] | null {
    const c = this.peek();
    if (!c || c === ' ' || c === '}' || c === '\n') return null;
    if (c === '{') return this.group();
    if (c === '\\') {
      const save = this.i;
      const node = this.command();
      if (node) return [node];
      this.i = save;
      return null;
    }
    this.i += c.length;
    return [{ t: 'ch', c }];
  }

  private command(): MNode | null {
    // this.s[this.i] === '\\'
    const m = /^\\([A-Za-z]+)/.exec(this.s.slice(this.i, this.i + 40));
    if (!m) {
      const next = this.s.codePointAt(this.i + 1);
      if (next === undefined) {
        this.i++;
        return { t: 'ch', c: '\\' };
      }
      const c = String.fromCodePoint(next);
      this.i += 1 + c.length;
      if (c === ' ') return { t: 'sp' };
      return { t: 'ch', c };
    }
    const name = m[1];
    const start = this.i;
    this.i += m[0].length;
    if (name === 'frac' || name === 'dfrac' || name === 'tfrac') {
      const num = this.group();
      const den = num ? this.group() : null;
      if (num && den) return { t: 'frac', num, den };
      this.i = start + 1;
      return { t: 'ch', c: '\\' };
    }
    if (name === 'sqrt') {
      const body = this.group();
      if (body) return { t: 'sqrt', body };
      return { t: 'ch', c: '√' };
    }
    if (name === 'newpage') return { t: 'ch', c: '\f' };
    const sym = MACROS[name];
    if (sym) return { t: 'ch', c: sym };
    this.i = start + 1;
    return { t: 'ch', c: '\\' };
  }

  seq(inGroup: boolean): MNode[] {
    const out: MNode[] = [];
    while (this.i < this.s.length) {
      const c = this.peek();
      if (c === '}' && inGroup) break;
      if (c === '\\') {
        const node = this.command();
        if (node) out.push(node);
        continue;
      }
      if (c === '^' || c === '_') {
        this.i++;
        const body = this.atom();
        if (body) out.push({ t: c === '^' ? 'sup' : 'sub', body });
        else out.push({ t: 'ch', c });
        continue;
      }
      if (c === '{') {
        const body = this.group();
        if (body) out.push({ t: 'grp', body });
        else {
          this.i++;
          out.push({ t: 'ch', c });
        }
        continue;
      }
      this.i += c.length;
      if (c === ' ') out.push({ t: 'sp' });
      else out.push({ t: 'ch', c });
    }
    return out;
  }
}

/** Parst einen Absatz (ohne Zeilenumbrüche). */
export function parseParagraph(s: string): MNode[] {
  return new Parser(s).seq(false);
}
