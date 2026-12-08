/** Modul 3: Text schreiben, Live-Vorschau, PDF-Export. */
import { DEFAULT_NATURAL } from '../core/defaults';
import { randomSeed } from '../core/rng';
import { store } from '../core/store';
import type { NaturalSettings, PaperTemplate } from '../core/types';
import { typeset, type GlyphLibrary, type TypesetResult } from '../layout/typeset';
import { drawPaper } from '../paper/paperRender';
import { drawInk, pageGeometry, penParamsMm, type PageGeom } from '../render/pageRender';
import { buildPdf } from '../render/pdfExport';
import { canShareFiles, choose, clear, dateStamp, downloadBlob, formatBytes, h, rangeField, shareFile, toast, toggleField, type RangeField } from '../ui/dom';

const PEN_PRESETS = [
  { name: 'Schwarz', hex: '#1a1a1a' },
  { name: 'Dunkelblau', hex: '#1b2f5e' },
  { name: 'Blau', hex: '#1f4fa3' },
  { name: 'Rot', hex: '#c8322b' },
  { name: 'Grün', hex: '#2e7d32' },
];

const SNIPPETS: { label: string; text: string; caret: number; title: string }[] = [
  { label: 'x²', text: '^{}', caret: 2, title: 'Hochgestellt: x^{2}' },
  { label: 'xₙ', text: '_{}', caret: 2, title: 'Tiefgestellt: a_{n}' },
  { label: 'a⁄b', text: '\\frac{}{}', caret: 6, title: 'Bruch: \\frac{a}{b}' },
  { label: '√x', text: '\\sqrt{}', caret: 6, title: 'Wurzel mit Überstrich: \\sqrt{x}' },
];
const SYMBOLS = ['·', '×', '÷', '−', '±', '≈', '≠', '≤', '≥', '→', '⇒', '⇔', '∞', 'π', '∫', 'Σ', 'Δ', '°', '€', '„', '“'];

const NATURAL_FIELDS: { key: keyof NaturalSettings; label: string; min: number; max: number; step: number; unit: string; signed?: boolean }[] = [
  { key: 'size', label: 'Größe pro Zeichen ±', min: 0, max: 15, step: 0.5, unit: '%' },
  { key: 'rotation', label: 'Drehung ±', min: 0, max: 8, step: 0.25, unit: '°' },
  { key: 'baseline', label: 'Grundlinien-Versatz ±', min: 0, max: 12, step: 0.5, unit: '%' },
  { key: 'letterSpacing', label: 'Buchstabenabstand ±', min: 0, max: 12, step: 0.5, unit: '%' },
  { key: 'tracking', label: 'Buchstabenabstand (fest)', min: -15, max: 25, step: 1, unit: '%', signed: true },
  { key: 'wordSpace', label: 'Wortabstand', min: 25, max: 120, step: 1, unit: '%' },
  { key: 'wordSpacing', label: 'Wortabstand ±', min: 0, max: 50, step: 1, unit: '%' },
  { key: 'slant', label: 'Globale Neigung', min: -15, max: 15, step: 0.5, unit: '°', signed: true },
  { key: 'wander', label: 'Grundlinie wandert', min: 0, max: 12, step: 0.5, unit: '%' },
  { key: 'lineTilt', label: 'Zeilen leicht schräg ±', min: 0, max: 2, step: 0.05, unit: '°' },
];

export class WriteView {
  readonly el: HTMLElement;
  private textarea: HTMLTextAreaElement;
  private pagesEl = h('div', { class: 'pages' });
  private pagesInfo = h('span', { class: 'muted' });
  private missingEl = h('div', { class: 'missing-panel' });
  private exportResult = h('div', { class: 'export-result' });
  private exportBtn: HTMLButtonElement;
  private paperSelect: HTMLSelectElement;
  private seedInput: HTMLInputElement;
  private natFields = new Map<keyof NaturalSettings, RangeField>();
  private result: TypesetResult | null = null;
  private geoms: (PageGeom | null)[] = [];
  private canvases: HTMLCanvasElement[] = [];
  private paperCache: { key: string; canvas: HTMLCanvasElement } | null = null;
  private io: IntersectionObserver;
  private visibleSet = new Set<number>();
  private layoutTimer = 0;
  private dirty = true;
  private visible = false;
  private lastPdf: File | null = null;
  private renderGen = 0;

  constructor(private onRecord: (key: string) => void) {
    const s = store.settings;
    this.textarea = h('textarea', {
      class: 'write-text',
      value: store.text,
      spellcheck: false,
      autocapitalize: 'sentences',
      'aria-label': 'Text',
      placeholder: 'Text eingeben … Mathe: x^{2}, a_{n}, \\frac{a}{b}',
    }) as HTMLTextAreaElement;
    this.textarea.setAttribute('autocorrect', 'off');
    this.textarea.addEventListener('input', () => {
      store.setText(this.textarea.value);
      this.scheduleLayout(260);
    });

    this.paperSelect = h('select', { 'aria-label': 'Papier' }) as HTMLSelectElement;
    this.paperSelect.addEventListener('change', () => {
      store.updateSettings((st) => (st.write.paperId = this.paperSelect.value));
      this.scheduleLayout(0);
    });

    this.seedInput = h('input', { type: 'text', value: s.write.seed, 'aria-label': 'Seed', autocapitalize: 'off', spellcheck: false }) as HTMLInputElement;
    this.seedInput.addEventListener('input', () => {
      store.updateSettings((st) => (st.write.seed = this.seedInput.value), false);
      this.scheduleLayout(200);
    });

    this.exportBtn = h('button', { class: 'btn btn-primary btn-wide', type: 'button', onclick: () => void this.exportPdf() }, 'PDF erstellen');

    this.io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const i = Number((e.target as HTMLElement).dataset.page);
          if (e.isIntersecting) {
            this.visibleSet.add(i);
            void this.renderPage(i);
          } else this.visibleSet.delete(i);
        }
      },
      { rootMargin: '400px 0px' }
    );

    this.el = h(
      'section',
      { class: 'view write-view', 'aria-label': 'Schreiben' },
      h(
        'div',
        { class: 'write-grid' },
        h(
          'div',
          { class: 'write-left' },
          this.toolbar(),
          this.textarea,
          this.missingEl,
          h('div', { class: 'export-box' }, this.exportBtn, this.exportResult)
        ),
        h('div', { class: 'write-right' }, h('div', { class: 'preview-head' }, h('h3', null, 'Vorschau'), this.pagesInfo), this.pagesEl),
        h('div', { class: 'write-settings' }, this.penPanel(), this.naturalPanel(), this.optionsPanel())
      )
    );

    store.on('glyphs', () => this.invalidate());
    store.on('papers', () => {
      this.fillPaperSelect();
      this.paperCache = null;
      this.invalidate();
    });
    store.on('settings', () => {
      if (this.paperSelect.value !== store.settings.write.paperId) {
        this.fillPaperSelect();
        this.invalidate();
      }
    });
    this.fillPaperSelect();
    let lastW = 0;
    new ResizeObserver(() => {
      const w = this.pagesEl.clientWidth;
      if (!this.visible || Math.abs(w - lastW) < 2) return;
      lastW = w;
      this.renderAll();
    }).observe(this.pagesEl);
  }

  show(): void {
    this.visible = true;
    if (this.textarea.value !== store.text) this.textarea.value = store.text;
    if (this.dirty) this.layout();
  }

  hide(): void {
    this.visible = false;
  }

  private invalidate(): void {
    this.dirty = true;
    this.lastPdf = null;
    if (this.visible) this.scheduleLayout(120);
  }

  private fillPaperSelect(): void {
    clear(this.paperSelect);
    const cur = store.settings.write.paperId;
    for (const p of store.papers) this.paperSelect.append(h('option', { value: p.id, selected: p.id === cur }, p.name));
    if (!store.papers.some((p) => p.id === cur) && store.papers[0]) {
      this.paperSelect.value = store.papers[0].id;
    }
  }

  private paper(): PaperTemplate {
    return store.paper(this.paperSelect.value || store.settings.write.paperId);
  }

  // ---------- Panels ----------

  private toolbar(): HTMLElement {
    const insert = (text: string, caret: number) => {
      const ta = this.textarea;
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? start;
      const sel = ta.value.slice(start, end);
      // markierten Text in die erste leere Klammer übernehmen
      let t = text;
      let pos: number;
      if (sel && text.includes('{}')) {
        t = text.replace('{}', `{${sel}}`);
        const k = t.indexOf('{}');
        pos = k >= 0 ? k + 1 : t.length;
      } else pos = caret >= 0 ? caret : t.length;
      ta.setRangeText(t, start, end, 'end');
      ta.setSelectionRange(start + pos, start + pos);
      ta.focus();
      ta.dispatchEvent(new Event('input'));
    };
    return h(
      'div',
      { class: 'symbol-bar', role: 'toolbar', 'aria-label': 'Mathe und Sonderzeichen' },
      SNIPPETS.map((s) => h('button', { type: 'button', class: 'sym sym-snippet', title: s.title, onmousedown: (e: Event) => e.preventDefault(), onclick: () => insert(s.text, s.caret) }, s.label)),
      SYMBOLS.map((sym) => h('button', { type: 'button', class: 'sym', title: sym, onmousedown: (e: Event) => e.preventDefault(), onclick: () => insert(sym, -1) }, sym))
    );
  }

  private penPanel(): HTMLElement {
    const pen = store.settings.pen;
    const colorInput = h('input', { type: 'color', value: pen.color, 'aria-label': 'Stiftfarbe' }) as HTMLInputElement;
    const hexInput = h('input', { type: 'text', value: pen.color, class: 'hex-input', 'aria-label': 'Farbe als Hex', maxLength: 7, autocapitalize: 'off', spellcheck: false }) as HTMLInputElement;
    const setColor = (hex: string) => {
      if (!/^#[0-9a-f]{6}$/i.test(hex)) return;
      colorInput.value = hex.toLowerCase();
      hexInput.value = hex.toLowerCase();
      store.updateSettings((s) => (s.pen.color = hex.toLowerCase()), false);
      this.repaint();
    };
    colorInput.addEventListener('input', () => setColor(colorInput.value));
    hexInput.addEventListener('change', () => {
      let v = hexInput.value.trim();
      if (!v.startsWith('#')) v = '#' + v;
      if (/^#[0-9a-f]{3}$/i.test(v)) v = '#' + v.slice(1).split('').map((c) => c + c).join('');
      if (/^#[0-9a-f]{6}$/i.test(v)) setColor(v);
      else hexInput.value = store.settings.pen.color;
    });
    return h(
      'details',
      { class: 'panel', open: true },
      h('summary', null, 'Papier & Stift'),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Papier'), this.paperSelect),
      h(
        'div',
        { class: 'field' },
        h('span', { class: 'field-label' }, 'Stiftfarbe (Hex wie in GoodNotes)'),
        h(
          'div',
          { class: 'color-row' },
          colorInput,
          hexInput,
          PEN_PRESETS.map((p) => h('button', { type: 'button', class: 'swatch', title: p.name, 'aria-label': p.name, style: `background:${p.hex}`, onclick: () => setColor(p.hex) }))
        )
      ),
      rangeField({
        label: 'Strichstärke',
        min: 0.1,
        max: 1.2,
        step: 0.05,
        value: pen.widthMm,
        format: (v) => `${v.toFixed(2)} mm`,
        onInput: (v) => {
          store.updateSettings((s) => (s.pen.widthMm = v), false);
          this.regeom();
        },
      }).el,
      rangeField({
        label: 'Schriftgröße (Versalhöhe)',
        min: 1.5,
        max: 9,
        step: 0.1,
        value: pen.capHeightMm,
        format: (v) => `${v.toFixed(1)} mm`,
        onInput: (v) => {
          store.updateSettings((s) => (s.pen.capHeightMm = v), false);
          this.scheduleLayout(60);
        },
      }).el,
      rangeField({
        label: 'Linienbreite abhängig vom Druck',
        min: 0,
        max: 1,
        step: 0.05,
        value: pen.pressure,
        format: (v) => `${Math.round(v * 100)} %`,
        onInput: (v) => {
          store.updateSettings((s) => (s.pen.pressure = v), false);
          this.regeom();
        },
      }).el
    );
  }

  private naturalPanel(): HTMLElement {
    const nat = store.settings.natural;
    const fmt = (unit: string, signed?: boolean) => (v: number) => `${signed && v > 0 ? '+' : ''}${v.toLocaleString('de-DE')} ${unit}`;
    const fields = NATURAL_FIELDS.map((f) => {
      const rf = rangeField({
        label: f.label,
        min: f.min,
        max: f.max,
        step: f.step,
        value: nat[f.key],
        format: fmt(f.unit, f.signed),
        onInput: (v) => {
          store.updateSettings((s) => (s.natural[f.key] = v), false);
          this.scheduleLayout(60);
        },
      });
      this.natFields.set(f.key, rf);
      return rf.el;
    });
    return h(
      'details',
      { class: 'panel' },
      h('summary', null, 'Natürlichkeit'),
      h('div', { class: 'panel-grid' }, fields),
      h(
        'div',
        { class: 'button-row' },
        h('button', {
          class: 'btn btn-small',
          type: 'button',
          onclick: () => {
            store.updateSettings((s) => (s.natural = { ...DEFAULT_NATURAL }), false);
            for (const [k, f] of this.natFields) f.set(DEFAULT_NATURAL[k]);
            this.scheduleLayout(0);
          },
        }, 'Standardwerte')
      )
    );
  }

  private optionsPanel(): HTMLElement {
    const w = store.settings.write;
    return h(
      'details',
      { class: 'panel' },
      h('summary', null, 'Seed & Optionen'),
      h(
        'div',
        { class: 'field' },
        h('span', { class: 'field-label' }, 'Seed (gleicher Seed = gleiches Ergebnis)'),
        h(
          'div',
          { class: 'seed-row' },
          this.seedInput,
          h('button', {
            class: 'btn',
            type: 'button',
            onclick: () => {
              this.seedInput.value = randomSeed();
              this.seedInput.dispatchEvent(new Event('input'));
            },
          }, 'Neu würfeln')
        )
      ),
      toggleField('Wort-Aufnahmen auch innerhalb längerer Wörter nutzen', w.wordsInside, (v) => {
        store.updateSettings((s) => (s.write.wordsInside = v), false);
        this.scheduleLayout(0);
      }, 'Aus: „die“ nur als ganzes Wort, nicht in „Studie“.'),
      toggleField('Kürzel ersetzen: -> => <=> <= >= != +- ~~', w.asciiShortcuts, (v) => {
        store.updateSettings((s) => (s.write.asciiShortcuts = v), false);
        this.scheduleLayout(0);
      }, 'Wird zu → ⇒ ⇔ ≤ ≥ ≠ ± ≈'),
      h(
        'details',
        { class: 'syntax-help' },
        h('summary', null, 'Mathe-Syntax'),
        h(
          'ul',
          null,
          h('li', null, h('code', null, 'x^{2}'), ' oder ', h('code', null, 'x^2'), ' – hochgestellt; auch ', h('code', null, 'x²')),
          h('li', null, h('code', null, 'a_{n}'), ' – tiefgestellt; kombiniert: ', h('code', null, 'a_{n}^{2}')),
          h('li', null, h('code', null, '\\frac{a+b}{2}'), ' – Bruch, verschachtelbar: ', h('code', null, '\\frac{1}{\\frac{x}{2}}')),
          h('li', null, h('code', null, '\\sqrt{x}'), ' – Wurzel mit Überstrich'),
          h('li', null, h('code', null, '\\pi \\cdot \\infty \\int \\leq \\Rightarrow …'), ' – Symbole; ', h('code', null, '\\pi{}r'), ' ohne Abstand'),
          h('li', null, h('code', null, '\\{ \\} \\^ \\_'), ' – Zeichen wörtlich; ', h('code', null, '\\newpage'), ' – neue Seite')
        )
      )
    );
  }

  // ---------- Satz & Vorschau ----------

  private lib(): GlyphLibrary {
    return {
      variants: (k) => store.variants(k),
      wordKeys: () => store.keys().filter((k) => Array.from(k).length > 1),
    };
  }

  private scheduleLayout(ms: number): void {
    clearTimeout(this.layoutTimer);
    this.layoutTimer = window.setTimeout(() => this.layout(), ms);
  }

  private layout(): void {
    this.dirty = false;
    this.lastPdf = null;
    clear(this.exportResult);
    const s = store.settings;
    const paper = this.paper();
    this.result = typeset({
      text: this.textarea.value,
      paper,
      capHeightMm: s.pen.capHeightMm,
      natural: s.natural,
      seed: s.write.seed,
      wordsInside: s.write.wordsInside,
      asciiShortcuts: s.write.asciiShortcuts,
      lib: this.lib(),
    });
    this.geoms = this.result.pages.map(() => null);
    this.renderMissing();
    this.syncPageCanvases();
    this.renderAll();
  }

  /** Nur Strich-Geometrie neu (Strichstärke/Druck geändert) */
  private regeom(): void {
    this.geoms = this.geoms.map(() => null);
    this.lastPdf = null;
    this.repaint();
  }

  private repaint(): void {
    this.lastPdf = null;
    cancelAnimationFrame(this.renderGen);
    this.renderGen = requestAnimationFrame(() => this.renderAll());
  }

  private geom(i: number): PageGeom {
    let g = this.geoms[i];
    if (!g) {
      const pen = penParamsMm(store.settings.pen, store.pressureRef());
      g = this.geoms[i] = pageGeometry(this.result!.pages[i], pen);
    }
    return g;
  }

  private syncPageCanvases(): void {
    const n = this.result?.pages.length ?? 0;
    while (this.canvases.length > n) {
      const c = this.canvases.pop()!;
      this.io.unobserve(c.parentElement!);
      c.parentElement!.remove();
    }
    while (this.canvases.length < n) {
      const i = this.canvases.length;
      const c = h('canvas', { class: 'page-canvas' });
      const wrap = h('div', { class: 'page', dataset: { page: i } }, c, h('span', { class: 'page-no' }, `Seite ${i + 1}`));
      this.pagesEl.append(wrap);
      this.canvases.push(c);
      this.io.observe(wrap);
    }
    this.pagesInfo.textContent = `${n} ${n === 1 ? 'Seite' : 'Seiten'}`;
    if (this.result?.error) this.pagesInfo.textContent = this.result.error;
  }

  private renderAll(): void {
    this.canvases.forEach((_, i) => {
      if (this.visibleSet.has(i)) void this.renderPage(i);
      else this.canvases[i].dataset.stale = '1';
    });
  }

  private async paperCanvas(paper: PaperTemplate, cssW: number, dpr: number): Promise<HTMLCanvasElement> {
    const key = `${paper.id}|${paper.widthMm}|${paper.heightMm}|${JSON.stringify(paper.calib)}|${cssW}|${dpr}`;
    if (this.paperCache?.key === key) return this.paperCache.canvas;
    const pxPerMm = cssW / paper.widthMm;
    const c = document.createElement('canvas');
    c.width = Math.round(cssW * dpr);
    c.height = Math.round(paper.heightMm * pxPerMm * dpr);
    const ctx = c.getContext('2d')!;
    ctx.scale(dpr, dpr);
    await drawPaper(ctx, paper, pxPerMm, (buf) => {
      paper.preview = buf;
      void store.savePaper(paper);
    });
    this.paperCache = { key, canvas: c };
    return c;
  }

  private async renderPage(i: number): Promise<void> {
    if (!this.result || i >= this.result.pages.length) return;
    const canvas = this.canvases[i];
    const paper = this.paper();
    const cssW = Math.max(200, Math.floor(this.pagesEl.clientWidth - 2));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const pxPerMm = cssW / paper.widthMm;
    const cssH = paper.heightMm * pxPerMm;
    const result = this.result;
    const bg = await this.paperCanvas(paper, cssW, dpr);
    if (result !== this.result) return;
    const g = this.geom(i);
    const W = Math.round(cssW * dpr), H = Math.round(cssH * dpr);
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(bg, 0, 0);
    ctx.setTransform(pxPerMm * dpr, 0, 0, pxPerMm * dpr, 0, 0);
    drawInk(ctx, g, store.settings.pen.color, true);
    delete canvas.dataset.stale;
  }

  private renderMissing(): void {
    clear(this.missingEl);
    const r = this.result;
    if (!r) return;
    if (r.missing.size) {
      const entries = [...r.missing.entries()].sort((a, b) => b[1] - a[1]);
      this.missingEl.append(
        h('div', { class: 'missing-head' }, h('strong', null, `Fehlende Zeichen (${entries.length})`), h('span', { class: 'muted' }, ' – ohne Aufnahme, bleiben im PDF leer')),
        h(
          'div',
          { class: 'missing-list' },
          entries.map(([ch, n]) =>
            h(
              'div',
              { class: 'missing-item' },
              h('span', { class: 'missing-ch' }, ch === ' ' ? '␣' : ch),
              h('span', { class: 'muted' }, `${n}×`),
              h('button', { class: 'btn btn-small', type: 'button', 'aria-label': `„${ch}“ jetzt aufnehmen`, onclick: () => this.onRecord(ch) }, 'jetzt aufnehmen')
            )
          )
        )
      );
    } else if (store.glyphCount === 0) {
      this.missingEl.append(h('p', { class: 'muted' }, 'Noch keine Handschrift aufgenommen – starte unter „Aufnahme“.'));
    }
    if (r.substituted.size) {
      this.missingEl.append(
        h('p', { class: 'muted small' }, 'Ersetzt: ' + [...r.substituted.entries()].map(([a, b]) => `${a} → ${b}`).join(', ') + ' (eigene Aufnahme möglich)')
      );
    }
  }

  // ---------- Export ----------

  private fileName(): string {
    const first = this.textarea.value.split('\n').find((l) => l.trim()) ?? '';
    const clean = first
      .replace(/\\[a-zA-Z]+|[{}^_\\]/g, '')
      .replace(/[^\p{L}\p{N} \-]+/gu, '')
      .trim()
      .slice(0, 40)
      .trim();
    return `${clean || 'Handschrift'} ${dateStamp()}.pdf`;
  }

  private async exportPdf(): Promise<void> {
    if (this.dirty || !this.result) this.layout();
    const r = this.result!;
    if (r.error) {
      toast(r.error, { kind: 'error' });
      return;
    }
    if (r.missing.size) {
      const list = [...r.missing.keys()].join(' ');
      const go = await choose('Fehlende Zeichen', `Für ${list} gibt es keine Aufnahme. Diese Stellen bleiben im PDF leer.`, [
        { label: 'Trotzdem erstellen', value: 'go', kind: 'primary' },
      ]);
      if (go !== 'go') return;
    }
    this.exportBtn.disabled = true;
    this.exportBtn.textContent = 'Erstelle PDF …';
    clear(this.exportResult);
    try {
      await new Promise((res) => setTimeout(res, 30));
      const geoms = r.pages.map((_, i) => this.geom(i));
      const bytes = await buildPdf(geoms, this.paper(), store.settings.pen, this.fileName().replace(/\.pdf$/, ''));
      const name = this.fileName();
      this.lastPdf = new File([bytes as BlobPart], name, { type: 'application/pdf' });
      this.showExportResult(r.pages.length);
    } catch (e) {
      console.error(e);
      toast('PDF-Export fehlgeschlagen: ' + (e as Error).message, { kind: 'error', ms: 6000 });
    } finally {
      this.exportBtn.disabled = false;
      this.exportBtn.textContent = 'PDF erstellen';
    }
  }

  private showExportResult(pages: number): void {
    const file = this.lastPdf;
    if (!file) return;
    clear(this.exportResult);
    const share = canShareFiles(file);
    this.exportResult.append(
      h('p', { class: 'small' }, `✓ ${file.name} · ${pages} ${pages === 1 ? 'Seite' : 'Seiten'} · ${formatBytes(file.size)}`),
      h(
        'div',
        { class: 'button-row' },
        share
          ? h('button', {
              class: 'btn btn-primary',
              type: 'button',
              onclick: async () => {
                if (!this.lastPdf) return;
                try {
                  await shareFile(this.lastPdf);
                } catch (e) {
                  toast('Teilen nicht möglich: ' + (e as Error).message, { kind: 'error' });
                }
              },
            }, 'Teilen … (z. B. GoodNotes)')
          : null,
        h('button', { class: 'btn', type: 'button', onclick: () => this.lastPdf && downloadBlob(this.lastPdf, this.lastPdf.name) }, 'Herunterladen')
      ),
      h('p', { class: 'muted small' }, share ? 'Im Teilen-Menü „GoodNotes“ wählen – oder „In Dateien sichern“ und in GoodNotes importieren.' : 'Die PDF in GoodNotes importieren (Dateien → GoodNotes).')
    );
  }
}
