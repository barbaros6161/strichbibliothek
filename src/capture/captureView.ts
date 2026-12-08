/** Modul 1: Aufnahme (geführter Ablauf durch Zeichen- und Wortliste). */
import { store, uid } from '../core/store';
import { CHAR_NAMES, DEFAULT_CHAR_LIST, DEFAULT_FREQUENT, DEFAULT_WORD_LIST } from '../core/defaults';
import type { Glyph } from '../core/types';
import { drawGlyphThumb } from '../render/glyphThumb';
import { clear, h, rangeField, segmented, toast, toggleField } from '../ui/dom';
import { CapturePad } from './pad';

type Mode = 'char' | 'word';

export class CaptureView {
  readonly el: HTMLElement;
  private mode: Mode = 'char';
  private key = '';
  private pad: CapturePad;
  private targetGlyph = h('div', { class: 'target-glyph', 'aria-live': 'polite' });
  private targetName = h('div', { class: 'target-name' });
  private targetProgress = h('div', { class: 'target-progress' });
  private progressBar = h('div', { class: 'bar-fill' });
  private strip = h('div', { class: 'variant-strip' });
  private chips = h('div', { class: 'chips' });
  private overall = h('div', { class: 'overall' });
  private undoBtn: HTMLButtonElement;
  private clearBtn: HTMLButtonElement;
  private saveBtn: HTMLButtonElement;
  private modeSeg: ReturnType<typeof segmented<Mode>>;
  private slotSeg: ReturnType<typeof segmented<number>>;
  private hinted = false;
  private visible = false;

  constructor() {
    const c = store.settings.capture;
    this.pad = new CapturePad({
      capPx: c.capPx,
      slots: c.slots,
      ascender: c.ascender,
      xHeight: c.xHeight,
      descender: c.descender,
      allowNonPen: c.allowNonPen,
    });
    this.pad.onChange = () => this.updateButtons();
    this.pad.onRejected = (type) => {
      // Handballen beim Schreiben mit dem Stift: still ignorieren
      if (this.hinted || type === 'pen' || this.pad.penSeen) return;
      this.hinted = true;
      toast(
        type === 'touch'
          ? 'Nur der Apple Pencil schreibt – Finger und Handballen werden ignoriert. Zum Testen: „Maus/Finger erlauben“ in den Einstellungen unten.'
          : 'Maus-Eingabe ist ausgeschaltet. Einschalten: „Maus/Finger erlauben“ in den Einstellungen unten.',
        { ms: 6000 }
      );
    };

    this.modeSeg = segmented<Mode>(
      [
        { label: 'Zeichen', value: 'char' },
        { label: 'Wörter', value: 'word' },
      ],
      this.mode,
      (m) => this.setMode(m),
      'Aufnahme-Modus'
    );

    this.undoBtn = h('button', { class: 'btn', type: 'button', onclick: () => this.pad.undo(), title: 'Strg/⌘+Z' }, '↶ Letzten Strich');
    this.clearBtn = h('button', { class: 'btn', type: 'button', onclick: () => this.pad.clear(), title: 'Esc' }, 'Löschen');
    this.saveBtn = h('button', { class: 'btn btn-primary btn-wide', type: 'button', onclick: () => void this.save(), title: 'Enter' }, 'Speichern & weiter');

    this.slotSeg = segmented<number>(
      [1, 2, 3, 4].map((n) => ({ label: String(n), value: n })),
      c.slots,
      (n) => {
        store.updateSettings((s) => (s.capture.slots = n));
        this.pad.setOptions({ slots: n });
        this.updatePadHint();
      },
      'Felder pro Durchgang'
    );

    this.el = h(
      'section',
      { class: 'view capture-view', 'aria-label': 'Aufnahme' },
      h(
        'div',
        { class: 'capture-head' },
        this.modeSeg.el,
        h(
          'div',
          { class: 'target' },
          h('button', { class: 'btn btn-icon', type: 'button', 'aria-label': 'Vorheriges', onclick: () => this.step(-1) }, '‹'),
          this.targetGlyph,
          h('div', { class: 'target-meta' }, this.targetName, this.targetProgress, h('div', { class: 'bar' }, this.progressBar)),
          h('button', { class: 'btn btn-icon', type: 'button', 'aria-label': 'Nächstes', onclick: () => this.step(1) }, '›')
        )
      ),
      this.pad.el,
      h(
        'div',
        { class: 'capture-actions' },
        this.undoBtn,
        this.clearBtn,
        h('button', { class: 'btn', type: 'button', onclick: () => this.skip(), title: 'Tab' }, 'Überspringen'),
        this.saveBtn
      ),
      h('div', { class: 'strip-wrap' }, h('div', { class: 'strip-label' }, 'Gespeicherte Varianten'), this.strip),
      this.settingsPanel(),
      h('div', { class: 'chips-head' }, h('h3', null, 'Fortschritt'), this.overall),
      this.chips
    );

    store.on('glyphs', () => this.refresh());
    store.on('settings', () => this.refreshChips());
    this.key = this.firstIncomplete() ?? this.list()[0] ?? '';
    this.refresh();
  }

  private list(): string[] {
    return this.mode === 'char' ? store.charList() : store.wordList();
  }

  private target(key: string): number {
    return store.target(key, this.mode);
  }

  private firstIncomplete(): string | undefined {
    return this.list().find((k) => store.count(k) < this.target(k));
  }

  private setMode(m: Mode): void {
    if (m === this.mode) return;
    if (!this.pad.isEmpty()) this.pad.clear();
    this.mode = m;
    this.modeSeg.set(m);
    this.key = this.firstIncomplete() ?? this.list()[0] ?? '';
    this.refresh();
  }

  /** Von außen: ein bestimmtes Zeichen/Wort aufnehmen (z. B. „jetzt aufnehmen“) */
  focusKey(key: string): void {
    const kind: Mode = Array.from(key).length > 1 ? 'word' : 'char';
    const listKey = kind === 'char' ? 'charList' : 'wordList';
    const list = kind === 'char' ? store.charList() : store.wordList();
    if (!list.includes(key)) {
      store.updateSettings((s) => (s.capture[listKey] = s.capture[listKey].trimEnd() + (kind === 'char' ? ' ' : '\n') + key));
      toast(`„${key}“ wurde zur ${kind === 'char' ? 'Zeichenliste' : 'Wortliste'} hinzugefügt.`);
    }
    if (!this.pad.isEmpty()) this.pad.clear();
    this.mode = kind;
    this.modeSeg.set(kind);
    this.key = key;
    this.refresh();
  }

  private step(d: number): void {
    const list = this.list();
    if (!list.length) return;
    const i = list.indexOf(this.key);
    this.key = list[(i + d + list.length) % list.length];
    if (!this.pad.isEmpty()) this.pad.clear();
    this.refresh();
  }

  private nextIncompleteAfter(key: string): string | null {
    const list = this.list();
    const i = list.indexOf(key);
    for (let d = 1; d <= list.length; d++) {
      const k = list[(i + d) % list.length];
      if (store.count(k) < this.target(k)) return k;
    }
    return null;
  }

  private skip(): void {
    if (!this.pad.isEmpty()) this.pad.clear();
    const next = this.nextIncompleteAfter(this.key);
    if (next && next !== this.key) this.key = next;
    else this.step(1);
    this.refresh();
  }

  async save(): Promise<void> {
    if (!this.key) return;
    const c = store.settings.capture;
    const ex = this.pad.extract(c.gap);
    if (!ex.length) {
      toast('Erst etwas schreiben – oder „Überspringen“.');
      return;
    }
    const now = Date.now();
    const glyphs: Glyph[] = ex.map((e, i) => ({ id: uid(), key: this.key, kind: this.mode, created: now + i, ...e }));
    const savedKey = this.key;
    try {
      await store.addGlyphs(glyphs);
    } catch (e) {
      toast('Speichern fehlgeschlagen: ' + (e as Error).message, { kind: 'error' });
      return;
    }
    this.pad.clear();
    if (c.order === 'sequential' && store.count(savedKey) < this.target(savedKey)) {
      this.key = savedKey;
    } else {
      const next = this.nextIncompleteAfter(savedKey);
      if (next) this.key = next;
      else {
        toast('Alle Ziele dieser Liste erreicht. Weitere Varianten machen die Schrift noch natürlicher.');
        const list = this.list();
        this.key = list[(list.indexOf(savedKey) + 1) % list.length];
      }
    }
    this.refresh();
    this.flash(savedKey, glyphs.length);
  }

  private flash(key: string, n: number): void {
    this.targetProgress.dataset.flash = '1';
    setTimeout(() => delete this.targetProgress.dataset.flash, 500);
    if (n > 1) toast(`${n} Varianten von „${key}“ gespeichert.`, { ms: 1800 });
  }

  private updateButtons(): void {
    const empty = this.pad.isEmpty();
    this.undoBtn.disabled = empty;
    this.clearBtn.disabled = empty;
  }

  private updatePadHint(): void {
    const slots = store.settings.capture.slots;
    this.pad.hint = slots > 1 ? `${slots} Felder: je Feld eine Variante` : '';
    this.pad.setOptions({});
  }

  private refresh(): void {
    const key = this.key;
    const n = store.count(key);
    const t = this.target(key);
    this.targetGlyph.textContent = key || '–';
    this.targetGlyph.classList.toggle('is-word', Array.from(key).length > 1);
    const name = CHAR_NAMES[key];
    const cp = Array.from(key).length === 1 ? 'U+' + key.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0') : '';
    this.targetName.textContent = [name, cp].filter(Boolean).join(' · ') || (this.mode === 'word' ? 'Wort' : 'Zeichen');
    this.targetProgress.textContent = `${n} / ${t} Varianten`;
    this.progressBar.style.width = `${Math.min(100, (n / Math.max(1, t)) * 100)}%`;
    this.progressBar.classList.toggle('done', n >= t);
    this.updateButtons();
    this.updatePadHint();
    this.refreshStrip();
    this.refreshChips();
  }

  private refreshStrip(): void {
    clear(this.strip);
    const list = store.variants(this.key);
    if (!list.length) {
      this.strip.append(h('div', { class: 'empty-note' }, 'Noch keine Aufnahme.'));
      return;
    }
    const pRef = store.pressureRef();
    for (const g of [...list].sort((a, b) => a.created - b.created)) {
      const canvas = h('canvas', { class: 'thumb' });
      drawGlyphThumb(canvas, g, 64, { pRef });
      this.strip.append(
        h(
          'div',
          { class: 'thumb-card' },
          canvas,
          h('button', { class: 'thumb-del', type: 'button', 'aria-label': 'Variante löschen', onclick: () => void this.deleteVariant(g) }, '×')
        )
      );
    }
  }

  private async deleteVariant(g: Glyph): Promise<void> {
    await store.deleteGlyph(g.id);
    toast(`Variante von „${g.key}“ gelöscht.`, { action: { label: 'Rückgängig', fn: () => void store.addGlyphs([g]) } });
  }

  private refreshChips(): void {
    if (!this.visible && this.chips.childElementCount) {
      this.chipsDirty = true;
      return;
    }
    this.chipsDirty = false;
    clear(this.chips);
    const list = this.list();
    let done = 0;
    let total = 0;
    for (const k of list) {
      const n = store.count(k);
      const t = this.target(k);
      total += n;
      if (n >= t) done++;
      const state = n === 0 ? 'zero' : n < t ? 'partial' : 'done';
      this.chips.append(
        h(
          'button',
          {
            type: 'button',
            class: `chip chip-${state}${k === this.key ? ' active' : ''}${Array.from(k).length > 1 ? ' chip-word' : ''}`,
            onclick: () => {
              if (!this.pad.isEmpty()) this.pad.clear();
              this.key = k;
              this.refresh();
              const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
              this.el.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
            },
            'aria-label': `${k}: ${n} von ${t}`,
          },
          h('span', { class: 'chip-key' }, k),
          h('span', { class: 'chip-count' }, `${n}/${t}`)
        )
      );
    }
    this.overall.textContent = `${done} / ${list.length} vollständig · ${total} Varianten`;
  }

  private chipsDirty = false;

  private settingsPanel(): HTMLElement {
    const c = store.settings.capture;
    const listArea = (label: string, prop: 'charList' | 'wordList' | 'frequentChars', rows: number, def: string, hint: string) => {
      const ta = h('textarea', { rows, spellcheck: false, autocapitalize: 'off', autocomplete: 'off', value: store.settings.capture[prop] }) as HTMLTextAreaElement;
      ta.setAttribute('autocorrect', 'off');
      ta.addEventListener('change', () => {
        store.updateSettings((s) => (s.capture[prop] = ta.value.normalize('NFC')));
        if (!this.list().includes(this.key)) this.key = this.firstIncomplete() ?? this.list()[0] ?? '';
        this.refresh();
      });
      return h(
        'label',
        { class: 'field' },
        h('span', { class: 'field-row' }, h('span', null, label), h('button', {
          class: 'btn btn-small btn-quiet',
          type: 'button',
          onclick: (e: Event) => {
            e.preventDefault();
            ta.value = def;
            ta.dispatchEvent(new Event('change'));
          },
        }, 'Standard')),
        ta,
        h('small', null, hint)
      );
    };
    const targetInput = (label: string, prop: 'targetChar' | 'targetFrequent' | 'targetWord') => {
      const input = h('input', { type: 'number', min: 1, max: 30, inputMode: 'numeric', value: store.settings.capture[prop] }) as HTMLInputElement;
      input.addEventListener('change', () => {
        const v = Math.max(1, Math.min(30, Math.round(Number(input.value) || 1)));
        input.value = String(v);
        store.updateSettings((s) => (s.capture[prop] = v));
        this.refresh();
      });
      return h('label', { class: 'field field-inline' }, h('span', null, label), input);
    };
    const guide = (label: string, prop: 'ascender' | 'xHeight' | 'descender', min: number, max: number) =>
      rangeField({
        label,
        min,
        max,
        step: 0.02,
        value: c[prop],
        format: (v) => `${Math.round(v * 100)} %`,
        onInput: (v) => {
          store.updateSettings((s) => (s.capture[prop] = v), false);
          this.pad.setOptions({ [prop]: v });
        },
      }).el;

    return h(
      'details',
      { class: 'panel capture-settings' },
      h('summary', null, 'Aufnahme-Einstellungen & Listen'),
      h(
        'div',
        { class: 'panel-grid' },
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Felder pro Durchgang'), this.slotSeg.el, h('small', null, 'Mehrere Varianten nebeneinander schreiben und auf einmal speichern.')),
        h(
          'div',
          { class: 'field' },
          h('span', { class: 'field-label' }, 'Reihenfolge'),
          segmented<'rounds' | 'sequential'>(
            [
              { label: 'In Runden', value: 'rounds' },
              { label: 'Zeichen für Zeichen', value: 'sequential' },
            ],
            c.order,
            (v) => store.updateSettings((s) => (s.capture.order = v)),
            'Reihenfolge'
          ).el,
          h('small', null, 'Runden: jedes Zeichen einmal, dann von vorn – ergibt natürlichere Varianten.')
        ),
        rangeField({
          label: 'Größe des Schreibfelds',
          min: 40,
          max: 170,
          step: 5,
          value: c.capPx,
          format: (v) => `${v} px Versalhöhe`,
          onInput: (v) => {
            store.updateSettings((s) => (s.capture.capPx = v), false);
            this.pad.setOptions({ capPx: v });
          },
        }).el,
        rangeField({
          label: 'Abstand nach dem Zeichen (Laufweite)',
          min: 0,
          max: 0.4,
          step: 0.01,
          value: c.gap,
          format: (v) => `${Math.round(v * 100)} % der Versalhöhe`,
          hint: 'Gilt für neue Aufnahmen',
          onInput: (v) => store.updateSettings((s) => (s.capture.gap = v), false),
        }).el,
        toggleField('Maus/Finger erlauben (zum Testen)', c.allowNonPen, (v) => {
          store.updateSettings((s) => (s.capture.allowNonPen = v));
          this.pad.setOptions({ allowNonPen: v });
        }, 'Aus = nur Apple Pencil, Handballen wird ignoriert.'),
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Hilfslinien'), guide('Oberlänge', 'ascender', 1, 1.7), guide('x-Höhe', 'xHeight', 0.35, 0.85), guide('Unterlänge', 'descender', 0.3, 1))
      ),
      h(
        'div',
        { class: 'panel-grid' },
        listArea('Zeichenliste', 'charList', 4, DEFAULT_CHAR_LIST, 'Durch Leerzeichen getrennt.'),
        listArea('Wortliste', 'wordList', 4, DEFAULT_WORD_LIST, 'Ein Eintrag pro Zeile (ohne Leerzeichen).'),
        listArea('Häufige Zeichen (höheres Ziel)', 'frequentChars', 1, DEFAULT_FREQUENT, 'Diese Zeichen bekommen das höhere Ziel.'),
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Ziele (Varianten)'), targetInput('Zeichen', 'targetChar'), targetInput('Häufige', 'targetFrequent'), targetInput('Wörter', 'targetWord'))
      )
    );
  }

  show(): void {
    this.visible = true;
    if (this.chipsDirty) this.refreshChips();
    this.updatePadHint();
  }

  hide(): void {
    this.visible = false;
  }

  /** Tastenkürzel (nur wenn sichtbar und kein Eingabefeld fokussiert) */
  onKey(e: KeyboardEvent): boolean {
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === 'Enter' && !mod) {
      void this.save();
      return true;
    }
    if ((mod && e.key.toLowerCase() === 'z') || e.key === 'Backspace') {
      this.pad.undo();
      return true;
    }
    if (e.key === 'Escape') {
      this.pad.clear();
      return true;
    }
    if (e.key === 'Tab' || e.key === 'ArrowRight') {
      if (e.key === 'Tab' && e.shiftKey) this.step(-1);
      else this.skip();
      return true;
    }
    if (e.key === 'ArrowLeft') {
      this.step(-1);
      return true;
    }
    return false;
  }
}
