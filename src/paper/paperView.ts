/** Modul 2: Papiervorlagen verwalten und kalibrieren. */
import { store, uid } from '../core/store';
import type { PaperCalibration, PaperTemplate } from '../core/types';
import { paperLineYs } from '../layout/typeset';
import { choose, clear, h, numField, pickFile, toast, type NumField } from '../ui/dom';
import { autoDetect, importPaperFile, setPdfPage } from './paperImport';
import { drawPaper, drawPaperRegion, forgetPaperBitmap } from './paperRender';

type Handle = 'first' | 'last' | 'top' | 'bottom' | 'left' | 'right';

const HANDLE_LABEL: Record<Handle, string> = {
  first: 'Erste Linie',
  last: 'Letzte Linie',
  top: 'Rand oben',
  bottom: 'Rand unten',
  left: 'Rand links',
  right: 'Rand rechts',
};

const SOURCE_LABEL: Record<PaperTemplate['source'], string> = {
  pdf: 'PDF (Vektor)',
  image: 'Bild',
  grid: 'eingebaut',
  lines: 'eingebaut',
  blank: 'eingebaut',
};

export class PaperView {
  readonly el: HTMLElement;
  private list = h('div', { class: 'paper-list' });
  private editor = h('div', { class: 'paper-editor' });
  private selectedId: string;
  private bg = h('canvas', { class: 'paper-bg' });
  private overlay = h('canvas', { class: 'paper-overlay' });
  private stage = h('div', { class: 'paper-stage' }, this.bg, this.overlay);
  private lupe = h('canvas', { class: 'lupe' });
  private lupeBg = document.createElement('canvas');
  private lupeRegion = { x: 0, y: 0, w: 1, h: 1 };
  private lupeKey = '';
  private active: Handle = 'first';
  private pxPerMm = 1;
  private fields = new Map<keyof PaperCalibration | 'width' | 'height', NumField>();
  private handleSeg: HTMLElement | null = null;
  private saveTimer = 0;
  private visible = false;
  private dirty = true;
  private renderToken = 0;

  constructor() {
    this.selectedId = store.settings.write.paperId || store.papers[0]?.id;
    this.el = h(
      'section',
      { class: 'view paper-view', 'aria-label': 'Papier' },
      h(
        'div',
        { class: 'view-head' },
        h('h2', null, 'Papier'),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn btn-primary', type: 'button', onclick: () => void this.upload() }, 'Eigenes Papier hochladen')
      ),
      h('p', { class: 'muted intro' }, 'Leere GoodNotes-Seite als PDF exportieren (Teilen → Exportieren → PDF) und hier hochladen – oder ein PNG/JPG. Danach die roten Linien auf die Papierlinien schieben.'),
      this.list,
      this.editor
    );
    this.bindStage();
    store.on('papers', () => {
      this.dirty = true;
      if (this.visible) this.renderList();
    });
    store.on('settings', () => this.visible && this.renderList());
    let lastW = 0;
    new ResizeObserver(() => {
      const w = this.stage.clientWidth;
      if (!this.visible || w === lastW) return;
      lastW = w;
      void this.renderStage();
    }).observe(this.stage);
  }

  private get tpl(): PaperTemplate {
    return store.paper(this.selectedId);
  }

  show(): void {
    this.visible = true;
    if (this.dirty) this.render();
  }

  hide(): void {
    this.visible = false;
    void this.flushSave();
  }

  private render(): void {
    this.dirty = false;
    this.renderList();
    this.renderEditor();
  }

  private renderList(): void {
    clear(this.list);
    const writeId = store.settings.write.paperId;
    for (const p of store.papers) {
      this.list.append(
        h(
          'button',
          {
            type: 'button',
            class: 'paper-card' + (p.id === this.selectedId ? ' active' : ''),
            onclick: () => {
              void this.flushSave();
              this.selectedId = p.id;
              this.render();
            },
          },
          h('span', { class: 'paper-swatch paper-swatch-' + p.source }),
          h('span', { class: 'paper-card-text' }, h('strong', null, p.name), h('small', null, `${SOURCE_LABEL[p.source]} · ${fmtMm(p.widthMm)} × ${fmtMm(p.heightMm)} mm`)),
          p.id === writeId ? h('span', { class: 'badge' }, 'Schreibpapier') : null
        )
      );
    }
  }

  private renderEditor(): void {
    clear(this.editor);
    this.fields.clear();
    const t = this.tpl;
    if (!t) return;
    const c = t.calib;
    const nameInput = h('input', { type: 'text', value: t.name, 'aria-label': 'Name der Vorlage', class: 'name-input' }) as HTMLInputElement;
    nameInput.addEventListener('change', () => {
      t.name = nameInput.value.trim() || 'Ohne Namen';
      this.scheduleSave(true);
    });
    const field = (key: keyof PaperCalibration, label: string, step: number, focus: Handle | null, min = 0, max = 2000) => {
      const f = numField({
        label,
        value: c[key],
        step,
        min,
        max,
        unit: key === 'linesPerRow' ? '' : 'mm',
        onFocus: () => focus && this.setActive(focus),
        onChange: (v) => {
          c[key] = key === 'linesPerRow' ? Math.max(1, Math.round(v)) : v;
          this.changed();
        },
      });
      this.fields.set(key, f);
      return f.el;
    };
    const sizeFields: HTMLElement[] = [];
    if (t.source === 'image' || t.source === 'grid' || t.source === 'lines' || t.source === 'blank') {
      const aspect = t.heightMm / t.widthMm;
      const wf = numField({
        label: 'Breite',
        value: t.widthMm,
        step: 1,
        min: 50,
        max: 1000,
        unit: 'mm',
        onChange: (v) => {
          t.widthMm = v;
          if (t.source === 'image') {
            t.heightMm = Math.round(v * aspect * 100) / 100;
            this.fields.get('height')?.set(t.heightMm);
          }
          this.changed(true);
        },
      });
      const hf = numField({
        label: 'Höhe',
        value: t.heightMm,
        step: 1,
        min: 50,
        max: 1500,
        unit: 'mm',
        onChange: (v) => {
          t.heightMm = v;
          if (t.source === 'image') {
            t.widthMm = Math.round((v / aspect) * 100) / 100;
            this.fields.get('width')?.set(t.widthMm);
          }
          this.changed(true);
        },
      });
      this.fields.set('width', wf);
      this.fields.set('height', hf);
      sizeFields.push(wf.el, hf.el);
    }
    let pageSelect: HTMLElement | null = null;
    if (t.source === 'pdf' && (t.pdfPages ?? 1) > 1) {
      const sel = h(
        'select',
        { 'aria-label': 'PDF-Seite' },
        Array.from({ length: t.pdfPages ?? 1 }, (_, i) => h('option', { value: i, selected: i === (t.pdfPage ?? 0) }, `Seite ${i + 1}`))
      ) as HTMLSelectElement;
      sel.addEventListener('change', async () => {
        try {
          await setPdfPage(t, Number(sel.value));
          this.changed(true);
          this.renderEditor();
        } catch (e) {
          toast('Seite konnte nicht geladen werden: ' + (e as Error).message, { kind: 'error' });
        }
      });
      pageSelect = h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Seite der PDF'), sel);
    }

    const handles: Handle[] = ['first', 'last', 'top', 'bottom', 'left', 'right'];
    this.handleSeg = h(
      'div',
      { class: 'seg seg-wrap', role: 'group', 'aria-label': 'Lupe zeigt' },
      handles.map((hd) =>
        h('button', { type: 'button', class: 'seg-btn' + (hd === this.active ? ' active' : ''), dataset: { handle: hd }, onclick: () => this.setActive(hd) }, HANDLE_LABEL[hd])
      )
    );

    const writeBtn =
      store.settings.write.paperId === t.id
        ? h('span', { class: 'badge badge-big' }, '✓ Wird zum Schreiben verwendet')
        : h('button', { class: 'btn btn-primary', type: 'button', onclick: () => this.useForWriting() }, 'Zum Schreiben verwenden');

    this.editor.append(
      h('div', { class: 'paper-stage-wrap' }, this.stage, h('p', { class: 'muted small' }, 'Rote Linien = wo geschrieben wird. Griffe ziehen: erste/letzte Linie, Ränder (orange).')),
      h(
        'div',
        { class: 'paper-side' },
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Name'), nameInput),
        h('p', { class: 'muted small' }, `${SOURCE_LABEL[t.source]} · Seitengröße ${fmtMm(t.widthMm)} × ${fmtMm(t.heightMm)} mm${t.source === 'pdf' ? ' (aus der PDF übernommen)' : ''}`),
        pageSelect,
        sizeFields.length ? h('div', { class: 'field-pair' }, sizeFields) : null,
        h('div', { class: 'lupe-box' }, h('div', { class: 'field-row' }, h('span', { class: 'field-label' }, 'Lupe'), h('small', { class: 'muted' }, 'In der Lupe ziehen = Feinjustierung')), this.lupe, this.handleSeg),
        h(
          'div',
          { class: 'calib-grid' },
          field('firstLine', 'Erste Linie (von oben)', 0.05, 'first'),
          field('lineSpacing', 'Zeilenabstand', 0.01, 'last', 1, 100),
          field('linesPerRow', 'Jede n-te Linie beschreiben', 1, null, 1, 10),
          field('top', 'Rand oben', 0.5, 'top'),
          field('bottom', 'Rand unten', 0.5, 'bottom'),
          field('left', 'Rand links', 0.5, 'left'),
          field('right', 'Rand rechts', 0.5, 'right')
        ),
        h(
          'div',
          { class: 'button-row' },
          writeBtn,
          t.source === 'pdf' || t.source === 'image'
            ? h('button', { class: 'btn', type: 'button', onclick: () => void this.detect() }, 'Linien automatisch erkennen')
            : null,
          h('button', { class: 'btn', type: 'button', onclick: () => void this.duplicate() }, 'Duplizieren'),
          t.builtin ? null : h('button', { class: 'btn btn-danger-quiet', type: 'button', onclick: () => void this.remove() }, 'Löschen')
        )
      )
    );
    this.lupeKey = '';
    void this.renderStage();
  }

  // ---------- Zeichnen ----------

  private async renderStage(): Promise<void> {
    const t = this.tpl;
    if (!t || !this.stage.isConnected) return;
    const token = ++this.renderToken;
    const cssW = Math.max(240, Math.min(this.stage.clientWidth || 480, 620));
    const pxPerMm = cssW / t.widthMm;
    const cssH = t.heightMm * pxPerMm;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.pxPerMm = pxPerMm;
    for (const c of [this.bg, this.overlay]) {
      c.width = Math.round(cssW * dpr);
      c.height = Math.round(cssH * dpr);
      c.style.width = cssW + 'px';
      c.style.height = cssH + 'px';
    }
    this.stage.style.height = cssH + 'px';
    this.drawOverlay();
    const tmp = document.createElement('canvas');
    tmp.width = this.bg.width;
    tmp.height = this.bg.height;
    const tctx = tmp.getContext('2d')!;
    tctx.scale(dpr, dpr);
    await drawPaper(tctx, t, pxPerMm, (buf) => {
      t.preview = buf;
      this.scheduleSave();
    });
    if (token !== this.renderToken) return;
    const ctx = this.bg.getContext('2d')!;
    ctx.clearRect(0, 0, this.bg.width, this.bg.height);
    ctx.drawImage(tmp, 0, 0);
    tmp.width = tmp.height = 0;
    void this.renderLupe();
  }

  private lines(): number[] {
    return paperLineYs(this.tpl);
  }

  private handlePos(hd: Handle): number {
    const t = this.tpl, c = t.calib;
    const ys = this.lines();
    switch (hd) {
      case 'first':
        return c.firstLine;
      case 'last':
        return ys.length ? ys[ys.length - 1] : c.firstLine;
      case 'top':
        return c.top;
      case 'bottom':
        return t.heightMm - c.bottom;
      case 'left':
        return c.left;
      case 'right':
        return t.widthMm - c.right;
    }
  }

  private drawLines(ctx: CanvasRenderingContext2D, k: number, ox: number, oy: number, w: number, hgt: number, thin: number): void {
    const t = this.tpl, c = t.calib;
    const n = Math.max(1, Math.round(c.linesPerRow));
    const ys = this.lines();
    const X = (x: number) => (x - ox) * k;
    const Y = (y: number) => (y - oy) * k;
    // Schreibbereich
    ctx.strokeStyle = 'rgba(224, 122, 20, 0.95)';
    ctx.lineWidth = thin;
    ctx.setLineDash([6 * thin, 4 * thin]);
    ctx.strokeRect(X(c.left), Y(c.top), (t.widthMm - c.left - c.right) * k, (t.heightMm - c.top - c.bottom) * k);
    ctx.setLineDash([]);
    // Linien
    ys.forEach((y, i) => {
      const used = i % n === 0;
      const isHandle = i === 0 || i === ys.length - 1;
      ctx.strokeStyle = used ? 'rgba(214, 40, 70, 0.85)' : 'rgba(214, 40, 70, 0.3)';
      ctx.lineWidth = isHandle ? thin * 2 : thin;
      ctx.beginPath();
      ctx.moveTo(Math.max(0, X(c.left - 3)), Y(y));
      ctx.lineTo(Math.min(w, X(t.widthMm - c.right + 3)), Y(y));
      ctx.stroke();
    });
    // Griffe
    const knob = (x: number, y: number, color: string, on: boolean) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, (on ? 7 : 5.5) * thin, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = thin * 1.5;
      ctx.stroke();
    };
    const right = Math.min(w - 8 * thin, X(t.widthMm - c.right + 3));
    if (ys.length) {
      knob(right, Y(ys[0]), 'rgb(214,40,70)', this.active === 'first');
      knob(right, Y(ys[ys.length - 1]), 'rgb(214,40,70)', this.active === 'last');
    }
    const midX = X(t.widthMm / 2), midY = Y(t.heightMm / 2);
    knob(midX, Y(c.top), 'rgb(224,122,20)', this.active === 'top');
    knob(midX, Y(t.heightMm - c.bottom), 'rgb(224,122,20)', this.active === 'bottom');
    knob(X(c.left), Math.min(hgt - 8 * thin, midY), 'rgb(224,122,20)', this.active === 'left');
    knob(X(t.widthMm - c.right), Math.min(hgt - 8 * thin, midY), 'rgb(224,122,20)', this.active === 'right');
  }

  private drawOverlay(): void {
    const ctx = this.overlay.getContext('2d')!;
    const dpr = this.overlay.width / parseFloat(this.overlay.style.width || '1');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const w = this.overlay.width / dpr, hgt = this.overlay.height / dpr;
    ctx.clearRect(0, 0, w, hgt);
    this.drawLines(ctx, this.pxPerMm, 0, 0, w, hgt, 1);
  }

  private lupeRegionFor(hd: Handle): { x: number; y: number; w: number; h: number } {
    const t = this.tpl, c = t.calib;
    const cssW = this.lupe.clientWidth || 320;
    const cssH = 170;
    const w = 26;
    const hMm = (w * cssH) / cssW;
    let cx: number, cy: number;
    if (hd === 'left' || hd === 'right') {
      cx = this.handlePos(hd);
      cy = c.firstLine + c.lineSpacing;
    } else {
      cx = Math.min(t.widthMm - w / 2, c.left + w * 0.45);
      cy = this.handlePos(hd);
    }
    return { x: cx - w / 2, y: cy - hMm / 2, w, h: hMm };
  }

  private async renderLupe(recenter = true): Promise<void> {
    const t = this.tpl;
    if (!t || !this.lupe.isConnected) return;
    const cssW = this.lupe.clientWidth || 320;
    const cssH = 170;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (recenter) this.lupeRegion = this.lupeRegionFor(this.active);
    const r = this.lupeRegion;
    const key = `${t.id}|${t.widthMm}|${t.heightMm}|${t.pdfPage}|${r.x.toFixed(2)}|${r.y.toFixed(2)}|${cssW}`;
    this.lupe.width = Math.round(cssW * dpr);
    this.lupe.height = Math.round(cssH * dpr);
    this.lupe.style.height = cssH + 'px';
    if (key !== this.lupeKey) {
      this.lupeKey = key;
      this.lupeBg.width = this.lupe.width;
      this.lupeBg.height = this.lupe.height;
      try {
        await drawPaperRegion(this.lupeBg, t, r);
      } catch (e) {
        console.warn(e);
      }
      if (key !== this.lupeKey) return;
    }
    this.drawLupe();
  }

  private drawLupe(): void {
    const ctx = this.lupe.getContext('2d')!;
    const r = this.lupeRegion;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.lupe.width, this.lupe.height);
    ctx.drawImage(this.lupeBg, 0, 0);
    const k = this.lupe.width / r.w;
    const dpr = this.lupe.width / (this.lupe.clientWidth || this.lupe.width);
    this.drawLines(ctx, k, r.x, r.y, this.lupe.width, this.lupe.height, dpr);
  }

  private setActive(hd: Handle): void {
    this.active = hd;
    this.handleSeg?.querySelectorAll<HTMLElement>('.seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.handle === hd));
    this.drawOverlay();
    void this.renderLupe(true);
  }

  // ---------- Interaktion ----------

  private bindStage(): void {
    let drag: { hd: Handle; lastIndex: number; fine: boolean; startPos: number; startPx: number } | null = null;
    const toMm = (e: { clientX: number; clientY: number }, el: HTMLElement) => {
      const rect = el.getBoundingClientRect();
      return { x: (e.clientX - rect.left) / this.pxPerMm, y: (e.clientY - rect.top) / this.pxPerMm };
    };
    const pick = (x: number, y: number): Handle | null => {
      const t = this.tpl;
      const tolMm = 14 / this.pxPerMm;
      let best: Handle | null = null;
      let bestD = tolMm;
      const ys = this.lines();
      const cand: [Handle, number][] = [
        ['first', Math.abs(y - (ys[0] ?? t.calib.firstLine))],
        ['last', Math.abs(y - (ys[ys.length - 1] ?? t.calib.firstLine))],
        ['top', Math.abs(y - t.calib.top) * 1.05],
        ['bottom', Math.abs(y - (t.heightMm - t.calib.bottom)) * 1.05],
        ['left', Math.abs(x - t.calib.left) * 1.05],
        ['right', Math.abs(x - (t.widthMm - t.calib.right)) * 1.05],
      ];
      for (const [hd, d] of cand)
        if (d < bestD) {
          bestD = d;
          best = hd;
        }
      return best;
    };
    const apply = (hd: Handle, v: number, lastIndex: number) => {
      const t = this.tpl, c = t.calib;
      const r = (x: number) => Math.round(x * 100) / 100;
      switch (hd) {
        case 'first':
          c.firstLine = r(Math.max(0, Math.min(t.heightMm, v)));
          break;
        case 'last':
          if (lastIndex > 0) c.lineSpacing = Math.max(1, Math.round(((v - c.firstLine) / lastIndex) * 1000) / 1000);
          break;
        case 'top':
          c.top = r(Math.max(0, v));
          break;
        case 'bottom':
          c.bottom = r(Math.max(0, t.heightMm - v));
          break;
        case 'left':
          c.left = r(Math.max(0, v));
          break;
        case 'right':
          c.right = r(Math.max(0, t.widthMm - v));
          break;
      }
    };
    const start = (e: PointerEvent, el: HTMLElement, fine: boolean) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      let hd: Handle | null;
      if (fine) hd = this.active;
      else {
        const p = toMm(e, el);
        hd = pick(p.x, p.y);
      }
      if (!hd) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      const ys = this.lines();
      const vertical = hd === 'left' || hd === 'right';
      drag = {
        hd,
        lastIndex: Math.max(1, ys.length - 1),
        fine,
        startPos: this.handlePos(hd),
        startPx: vertical ? e.clientX : e.clientY,
      };
      if (hd !== this.active) this.setActive(hd);
    };
    const move = (e: PointerEvent, el: HTMLElement) => {
      if (!drag) return;
      e.preventDefault();
      const vertical = drag.hd === 'left' || drag.hd === 'right';
      let v: number;
      if (drag.fine) {
        const k = this.lupe.clientWidth / this.lupeRegion.w;
        v = drag.startPos + ((vertical ? e.clientX : e.clientY) - drag.startPx) / k;
      } else {
        const p = toMm(e, el);
        v = vertical ? p.x : p.y;
      }
      apply(drag.hd, v, drag.lastIndex);
      this.syncFields();
      this.drawOverlay();
      this.drawLupe();
    };
    const end = () => {
      if (!drag) return;
      const wasFine = drag.fine;
      drag = null;
      this.changed(false, !wasFine);
    };
    for (const [el, fine] of [
      [this.overlay, false],
      [this.lupe, true],
    ] as const) {
      el.addEventListener('pointerdown', (e) => start(e, el, fine));
      el.addEventListener('pointermove', (e) => move(e, el));
      el.addEventListener('pointerup', end);
      el.addEventListener('pointercancel', end);
      // Scrollen nur verhindern, wenn ein Griff berührt wird (unabhängig von der Event-Reihenfolge in Safari)
      el.addEventListener(
        'touchstart',
        (e) => {
          const t = e.touches[0];
          const onHandle = !!t && pick(toMm(t, el).x, toMm(t, el).y) !== null;
          if (drag || fine || onHandle) e.preventDefault();
        },
        { passive: false }
      );
      el.addEventListener('touchmove', (e) => drag && e.preventDefault(), { passive: false });
    }
  }

  private syncFields(): void {
    const t = this.tpl;
    for (const [k, f] of this.fields) {
      if (k === 'width') f.set(t.widthMm);
      else if (k === 'height') f.set(t.heightMm);
      else f.set(t.calib[k]);
    }
  }

  private changed(sizeChanged = false, recenterLupe = true): void {
    this.syncFields();
    if (sizeChanged) {
      void this.renderStage();
    } else {
      this.drawOverlay();
      void this.renderLupe(recenterLupe);
    }
    this.scheduleSave();
  }

  private scheduleSave(listToo = false): void {
    clearTimeout(this.saveTimer);
    const t = this.tpl;
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = 0;
      void store.savePaper(t);
      if (listToo) this.renderList();
    }, 600);
  }

  private async flushSave(): Promise<void> {
    if (!this.saveTimer) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = 0;
    await store.savePaper(this.tpl);
  }

  // ---------- Aktionen ----------

  private async upload(): Promise<void> {
    const file = await pickFile('application/pdf,image/png,image/jpeg,.pdf,.png,.jpg,.jpeg');
    if (!file) return;
    toast('Papier wird eingelesen …', { ms: 1500 });
    try {
      const tpl = await importPaperFile(file);
      await store.savePaper(tpl);
      this.selectedId = tpl.id;
      store.updateSettings((s) => (s.write.paperId = tpl.id));
      this.render();
      toast('Papier gespeichert und zum Schreiben ausgewählt. Bitte Linien prüfen.');
    } catch (e) {
      toast('Papier konnte nicht gelesen werden: ' + (e as Error).message, { kind: 'error', ms: 6000 });
    }
  }

  private async detect(): Promise<void> {
    const t = this.tpl;
    const ok = await autoDetect(t);
    if (ok) {
      this.changed();
      toast(`Linien erkannt: erste Linie ${fmtMm(t.calib.firstLine)} mm, Abstand ${t.calib.lineSpacing.toFixed(2)} mm.`);
    } else toast('Keine regelmäßigen Linien gefunden – bitte von Hand einstellen.');
  }

  private useForWriting(): void {
    void this.flushSave();
    store.updateSettings((s) => (s.write.paperId = this.selectedId));
    this.renderEditor();
    toast(`„${this.tpl.name}“ wird zum Schreiben verwendet.`);
  }

  private async duplicate(): Promise<void> {
    await this.flushSave();
    const t = this.tpl;
    const copy: PaperTemplate = { ...t, id: uid(), name: t.name + ' (Kopie)', builtin: false, calib: { ...t.calib }, created: Date.now() };
    await store.savePaper(copy);
    this.selectedId = copy.id;
    this.render();
  }

  private async remove(): Promise<void> {
    const t = this.tpl;
    const ok = await choose('Vorlage löschen?', `„${t.name}“ wird gelöscht.`, [{ label: 'Löschen', value: 'yes', kind: 'danger' }]);
    if (ok !== 'yes') return;
    clearTimeout(this.saveTimer);
    this.saveTimer = 0;
    await store.deletePaper(t.id);
    forgetPaperBitmap(t.id);
    this.selectedId = store.settings.write.paperId || store.papers[0]?.id;
    this.render();
  }
}

function fmtMm(v: number): string {
  return (Math.round(v * 10) / 10).toLocaleString('de-DE');
}
