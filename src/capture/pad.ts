/**
 * Schreibfeld für die Aufnahme. Nimmt Apple-Pencil-Striche (Pointer Events)
 * mit Druck und Zeitstempel auf und normalisiert sie auf die Hilfslinien.
 */
import { drawGeom, emptyGeom, strokeGeometry } from '../render/strokes';

export interface PadOptions {
  capPx: number;
  slots: number;
  ascender: number;
  xHeight: number;
  descender: number;
  allowNonPen: boolean;
}

interface RawStroke {
  /** [x, y, p, t] in CSS-Pixeln / ms */
  pts: number[];
}

export interface Extracted {
  strokes: number[][];
  width: number;
  advance: number;
  minY: number;
  maxY: number;
}

const r4 = (v: number) => Math.round(v * 10000) / 10000;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export class CapturePad {
  readonly el: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private strokes: RawStroke[] = [];
  private cur: RawStroke | null = null;
  private pid = -1;
  private rect: DOMRect | null = null;
  private t0 = 0;
  private raf = 0;
  private w = 0;
  private hgt = 0;
  private dpr = 1;
  private ro: ResizeObserver;
  /** Strich-Anzahl hat sich geändert */
  onChange?: () => void;
  /** Eingabe wurde ignoriert (z. B. Finger, wenn nur Pencil erlaubt) */
  onRejected?: (pointerType: string) => void;
  /** Hinweistext im leeren Feld */
  hint = '';
  /** wurde in dieser Sitzung schon mit dem Stift geschrieben? */
  penSeen = false;

  constructor(private opts: PadOptions) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'pad-canvas';
    this.canvas.setAttribute('aria-label', 'Schreibfeld');
    this.ctx = this.canvas.getContext('2d')!;
    this.el = document.createElement('div');
    this.el.className = 'pad';
    this.el.appendChild(this.canvas);
    this.bind();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.el);
  }

  setOptions(o: Partial<PadOptions>): void {
    const relayout = o.capPx !== undefined && o.capPx !== this.opts.capPx;
    this.opts = { ...this.opts, ...o };
    if (relayout && this.strokes.length) this.clear();
    this.resize();
  }

  get strokeCount(): number {
    return this.strokes.length;
  }

  isEmpty(): boolean {
    return this.strokes.length === 0;
  }

  undo(): void {
    this.strokes.pop();
    this.onChange?.();
    this.schedule();
  }

  clear(): void {
    this.strokes = [];
    this.cur = null;
    this.pid = -1;
    this.onChange?.();
    this.schedule();
  }

  private metrics() {
    const cap = this.opts.capPx;
    const pad = cap * 0.4;
    const baseline = pad + cap * this.opts.ascender;
    return { cap, pad, baseline, height: Math.round(baseline + cap * this.opts.descender + pad) };
  }

  private resize(): void {
    const m = this.metrics();
    const w = Math.max(200, Math.floor(this.el.clientWidth));
    this.dpr = Math.min(3, window.devicePixelRatio || 1);
    if (w === this.w && m.height === this.hgt && this.canvas.width === Math.round(w * this.dpr)) {
      this.schedule();
      return;
    }
    this.w = w;
    this.hgt = m.height;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(m.height * this.dpr);
    this.canvas.style.height = m.height + 'px';
    this.schedule();
  }

  private accept(e: PointerEvent): boolean {
    if (e.pointerType === 'mouse' && e.button !== 0) return false;
    return e.pointerType === 'pen' || this.opts.allowNonPen;
  }

  private addPoint(e: PointerEvent): void {
    if (!this.cur || !this.rect) return;
    const x = e.clientX - this.rect.left;
    const y = e.clientY - this.rect.top;
    const pts = this.cur.pts;
    const n = pts.length;
    let p = e.pointerType === 'pen' ? e.pressure : 0.5;
    // Stift meldet beim Abheben teils Druck 0 → letzten Wert übernehmen
    if (!(p > 0)) p = e.pointerType === 'pen' ? (n ? pts[n - 2] : 0.3) : 0.5;
    if (n >= 4 && Math.abs(pts[n - 4] - x) < 0.25 && Math.abs(pts[n - 3] - y) < 0.25) {
      pts[n - 2] = Math.max(pts[n - 2], p);
      return;
    }
    pts.push(x, y, p, Math.max(0, e.timeStamp - this.t0));
  }

  private bind(): void {
    const c = this.canvas;
    const finish = (e: PointerEvent) => {
      if (e.pointerId !== this.pid || !this.cur) return;
      if (this.cur.pts.length) this.strokes.push(this.cur);
      this.cur = null;
      this.pid = -1;
      this.onChange?.();
      this.schedule();
    };
    c.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'pen') this.penSeen = true;
      if (!this.accept(e)) {
        this.onRejected?.(e.pointerType);
        return;
      }
      if (this.cur) return; // nur ein Stift gleichzeitig
      e.preventDefault();
      this.pid = e.pointerId;
      try {
        c.setPointerCapture(e.pointerId);
      } catch {
        /* egal */
      }
      this.rect = c.getBoundingClientRect();
      if (!this.strokes.length) this.t0 = e.timeStamp;
      this.cur = { pts: [] };
      this.addPoint(e);
      this.schedule();
    });
    c.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.pid || !this.cur) return;
      e.preventDefault();
      const list = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
      if (list.length) for (const ev of list) this.addPoint(ev);
      else this.addPoint(e);
      this.schedule();
    });
    c.addEventListener('pointerup', finish);
    c.addEventListener('pointercancel', finish);
    c.addEventListener('lostpointercapture', finish);
    // Verhindert Scrollen/Lupe/Scribble, wenn Hand oder Stift das Feld berühren
    const block = (e: Event) => e.preventDefault();
    c.addEventListener('touchstart', block, { passive: false });
    c.addEventListener('touchmove', block, { passive: false });
    c.addEventListener('contextmenu', block);
  }

  private schedule(): void {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.render();
    });
  }

  private render(): void {
    const { ctx, dpr, w } = this;
    const m = this.metrics();
    const { cap, baseline } = m;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, m.height);
    // Felder
    const slots = Math.max(1, this.opts.slots);
    const slotW = w / slots;
    if (slots > 1) {
      ctx.strokeStyle = 'rgba(31, 59, 99, 0.22)';
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 6]);
      for (let i = 1; i < slots; i++) {
        ctx.beginPath();
        ctx.moveTo(Math.round(i * slotW) + 0.5, 6);
        ctx.lineTo(Math.round(i * slotW) + 0.5, m.height - 6);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    // Hilfslinien
    const guides: { y: number; label: string; style: string; dash: number[]; width: number }[] = [
      { y: baseline - cap * this.opts.ascender, label: 'Oberlänge', style: 'rgba(31,59,99,0.22)', dash: [6, 6], width: 1 },
      { y: baseline - cap, label: 'Versalhöhe', style: 'rgba(47,93,138,0.55)', dash: [], width: 1 },
      { y: baseline - cap * this.opts.xHeight, label: 'x-Höhe', style: 'rgba(31,59,99,0.3)', dash: [2, 4], width: 1 },
      { y: baseline, label: 'Grundlinie', style: 'rgba(29,36,51,0.75)', dash: [], width: 1.6 },
      { y: baseline + cap * this.opts.descender, label: 'Unterlänge', style: 'rgba(31,59,99,0.22)', dash: [6, 6], width: 1 },
    ];
    ctx.font = '11px system-ui, -apple-system, sans-serif';
    ctx.textBaseline = 'bottom';
    for (const g of guides) {
      ctx.strokeStyle = g.style;
      ctx.lineWidth = g.width;
      ctx.setLineDash(g.dash);
      ctx.beginPath();
      ctx.moveTo(0, Math.round(g.y) + 0.5);
      ctx.lineTo(w, Math.round(g.y) + 0.5);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(29,36,51,0.45)';
      ctx.fillText(g.label, 6, Math.round(g.y) - 2);
    }
    if (!this.strokes.length && !this.cur && this.hint) {
      ctx.fillStyle = 'rgba(29,36,51,0.28)';
      ctx.font = `${Math.round(Math.min(18, cap * 0.22))}px system-ui, -apple-system, sans-serif`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.fillText(this.hint, w - 10, 8);
      ctx.textAlign = 'left';
    }
    // Tinte
    const geom = emptyGeom();
    const pen = { width: Math.max(2, cap * 0.05), pressure: 0.6, pRef: 0.45, tol: 0.35 };
    const buf: number[] = [];
    const all = this.cur ? [...this.strokes, this.cur] : this.strokes;
    for (const s of all) {
      buf.length = 0;
      for (let i = 0; i < s.pts.length; i += 4) buf.push(s.pts[i], s.pts[i + 1], s.pts[i + 2]);
      strokeGeometry(buf, pen, geom);
    }
    ctx.strokeStyle = ctx.fillStyle = '#1d2433';
    drawGeom(ctx, geom);
  }

  /** Striche je Feld normalisieren: Grundlinie = 0, Versalhöhe = 1, links = 0. */
  extract(gap: number): Extracted[] {
    const { cap, baseline } = this.metrics();
    const slots = Math.max(1, this.opts.slots);
    const slotW = this.w / slots;
    const groups: RawStroke[][] = Array.from({ length: slots }, () => []);
    for (const s of this.strokes) {
      let minX = Infinity, maxX = -Infinity;
      for (let i = 0; i < s.pts.length; i += 4) {
        minX = Math.min(minX, s.pts[i]);
        maxX = Math.max(maxX, s.pts[i]);
      }
      const slot = Math.min(slots - 1, Math.max(0, Math.floor((minX + maxX) / 2 / slotW)));
      groups[slot].push(s);
    }
    const out: Extracted[] = [];
    for (const g of groups) {
      if (!g.length) continue;
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, t0 = Infinity;
      for (const s of g) {
        t0 = Math.min(t0, s.pts[3]);
        for (let i = 0; i < s.pts.length; i += 4) {
          minX = Math.min(minX, s.pts[i]);
          maxX = Math.max(maxX, s.pts[i]);
          minY = Math.min(minY, s.pts[i + 1]);
          maxY = Math.max(maxY, s.pts[i + 1]);
        }
      }
      const strokes = g.map((s) => {
        const o: number[] = [];
        for (let i = 0; i < s.pts.length; i += 4) {
          o.push(r4((s.pts[i] - minX) / cap), r4((baseline - s.pts[i + 1]) / cap), r3(s.pts[i + 2]), Math.round(s.pts[i + 3] - t0));
        }
        return o;
      });
      const width = r4((maxX - minX) / cap);
      out.push({
        strokes,
        width,
        advance: r4(width + gap),
        minY: r4((baseline - maxY) / cap),
        maxY: r4((baseline - minY) / cap),
      });
    }
    return out;
  }

  destroy(): void {
    this.ro.disconnect();
  }
}
