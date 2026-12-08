/**
 * Geometrie eines Strichs: aus Rohpunkten (x, y, Druck) werden glatte
 * kubische Bézier-Kurven (zentripetaler Catmull-Rom-Spline), aufgeteilt in
 * Abschnitte gleicher Strichbreite. Dasselbe Ergebnis wird auf dem Canvas
 * (Vorschau) und als Vektor im PDF gezeichnet.
 */

export interface Chunk {
  /** Strichbreite in Ausgabe-Einheiten */
  w: number;
  /** [x0, y0, c1x, c1y, c2x, c2y, x1, y1, c1x, …] */
  d: number[];
}

export interface Dot {
  x: number;
  y: number;
  r: number;
}

export interface StrokeGeom {
  chunks: Chunk[];
  dots: Dot[];
}

export interface PenParams {
  /** Grund-Strichbreite in Ausgabe-Einheiten */
  width: number;
  /** 0..1 – wie stark der Druck die Breite beeinflusst */
  pressure: number;
  /** Referenzdruck (Median der Bibliothek) */
  pRef: number;
  /** Vereinfachungstoleranz in Ausgabe-Einheiten */
  tol: number;
}

const Q = 0.06; // Quantisierung der Breitenfaktoren

function widthFactor(p: number, pen: PenParams): number {
  if (!(p > 0)) p = pen.pRef;
  const rel = Math.min(1.7, Math.max(0.35, p / (pen.pRef || 0.5)));
  return 1 - pen.pressure + pen.pressure * rel;
}

/** Ramer–Douglas–Peucker auf einem Teilbereich, markiert behaltene Punkte. */
function rdp(X: number[], Y: number[], a: number, b: number, tol2: number, keep: Uint8Array): void {
  const stack: [number, number][] = [[a, b]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    if (e - s < 2) continue;
    const ax = X[s], ay = Y[s];
    const dx = X[e] - ax, dy = Y[e] - ay;
    const l2 = dx * dx + dy * dy;
    let best = -1;
    let bestD = tol2;
    for (let i = s + 1; i < e; i++) {
      let qx: number, qy: number;
      if (l2 === 0) {
        qx = X[i] - ax;
        qy = Y[i] - ay;
      } else {
        let t = ((X[i] - ax) * dx + (Y[i] - ay) * dy) / l2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        qx = X[i] - (ax + t * dx);
        qy = Y[i] - (ay + t * dy);
      }
      const d = qx * qx + qy * qy;
      if (d > bestD) {
        bestD = d;
        best = i;
      }
    }
    if (best >= 0) {
      keep[best] = 1;
      stack.push([s, best], [best, e]);
    }
  }
}

/**
 * @param pts flache Punktliste [x, y, p, x, y, p, …] in Ausgabe-Einheiten
 */
export function strokeGeometry(pts: ArrayLike<number>, pen: PenParams, out: StrokeGeom): void {
  const n = Math.floor(pts.length / 3);
  if (!n) return;
  // 1. Doppelte/sehr nahe Punkte entfernen
  const minD2 = (pen.tol * 0.3) ** 2;
  const X: number[] = [], Y: number[] = [], P: number[] = [];
  let len = 0;
  for (let i = 0; i < n; i++) {
    const x = pts[i * 3], y = pts[i * 3 + 1], p = pts[i * 3 + 2];
    const k = X.length;
    if (k) {
      const dx = x - X[k - 1], dy = y - Y[k - 1];
      const d2 = dx * dx + dy * dy;
      if (d2 < minD2 && i < n - 1) {
        P[k - 1] = Math.max(P[k - 1], p);
        continue;
      }
      len += Math.sqrt(d2);
    }
    X.push(x);
    Y.push(y);
    P.push(p);
  }
  const m = X.length;
  // 2. Punkt (z. B. i-Punkt, Satzpunkt)
  if (m === 1 || len < pen.width * 0.35) {
    let cx = 0, cy = 0, pm = 0;
    for (let i = 0; i < m; i++) {
      cx += X[i];
      cy += Y[i];
      pm = Math.max(pm, P[i]);
    }
    out.dots.push({ x: cx / m, y: cy / m, r: (pen.width / 2) * widthFactor(pm, pen) * 1.12 });
    return;
  }
  // 3. Druck glätten, Breitenstufen bestimmen
  const W: number[] = new Array(m);
  for (let i = 0; i < m; i++) {
    let s = 0, c = 0;
    for (let j = Math.max(0, i - 2); j <= Math.min(m - 1, i + 2); j++) {
      s += P[j];
      c++;
    }
    W[i] = widthFactor(s / c, pen);
  }
  // 4. Vereinfachen; Breitenwechsel bleiben als Stützpunkte erhalten
  const keep = new Uint8Array(m);
  keep[0] = keep[m - 1] = 1;
  if (pen.pressure > 0) {
    for (let i = 1; i < m; i++) if (Math.round(W[i] / Q) !== Math.round(W[i - 1] / Q)) keep[i] = 1;
  }
  const tol2 = pen.tol * pen.tol;
  let prev = 0;
  for (let i = 1; i < m; i++) {
    if (keep[i]) {
      rdp(X, Y, prev, i, tol2, keep);
      prev = i;
    }
  }
  const kx: number[] = [], ky: number[] = [], kw: number[] = [];
  for (let i = 0; i < m; i++) {
    if (keep[i]) {
      kx.push(X[i]);
      ky.push(Y[i]);
      kw.push(W[i]);
    }
  }
  const k = kx.length;
  // 5. Zentripetaler Catmull-Rom → kubische Bézier-Segmente
  const px = (i: number) => (i < 0 ? 2 * kx[0] - kx[1] : i >= k ? 2 * kx[k - 1] - kx[k - 2] : kx[i]);
  const py = (i: number) => (i < 0 ? 2 * ky[0] - ky[1] : i >= k ? 2 * ky[k - 1] - ky[k - 2] : ky[i]);
  let chunk: Chunk | null = null;
  for (let i = 0; i < k - 1; i++) {
    const x0 = px(i - 1), y0 = py(i - 1);
    const x1 = kx[i], y1 = ky[i];
    const x2 = kx[i + 1], y2 = ky[i + 1];
    const x3 = px(i + 2), y3 = py(i + 2);
    const l1 = Math.hypot(x1 - x0, y1 - y0);
    const l2 = Math.hypot(x2 - x1, y2 - y1);
    const l3 = Math.hypot(x3 - x2, y3 - y2);
    let d1 = Math.sqrt(l1), d2 = Math.sqrt(l2), d3 = Math.sqrt(l3);
    if (d2 < 1e-9) continue;
    if (d1 < 1e-9) d1 = d2;
    if (d3 < 1e-9) d3 = d2;
    const a1 = d1 * d1, a2 = d2 * d2, a3 = d3 * d3;
    const n1 = 2 * a1 + 3 * d1 * d2 + a2, m1 = 3 * d1 * (d1 + d2);
    const n2 = 2 * a3 + 3 * d3 * d2 + a2, m2 = 3 * d3 * (d3 + d2);
    const c1x = (a1 * x2 - a2 * x0 + n1 * x1) / m1;
    const c1y = (a1 * y2 - a2 * y0 + n1 * y1) / m1;
    const c2x = (a3 * x1 - a2 * x3 + n2 * x2) / m2;
    const c2y = (a3 * y1 - a2 * y3 + n2 * y2) / m2;
    const w = pen.width * Q * Math.max(1, Math.round((kw[i] + kw[i + 1]) / 2 / Q));
    if (!chunk || Math.abs(chunk.w - w) > 1e-9) {
      chunk = { w, d: [x1, y1] };
      out.chunks.push(chunk);
    }
    chunk.d.push(c1x, c1y, c2x, c2y, x2, y2);
  }
}

export function emptyGeom(): StrokeGeom {
  return { chunks: [], dots: [] };
}

/** Zeichnet Geometrie auf einen Canvas (strokeStyle/fillStyle setzt der Aufrufer). */
export function drawGeom(ctx: CanvasRenderingContext2D, g: StrokeGeom): void {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const c of g.chunks) {
    const d = c.d;
    ctx.lineWidth = c.w;
    ctx.beginPath();
    ctx.moveTo(d[0], d[1]);
    for (let i = 2; i < d.length; i += 6) ctx.bezierCurveTo(d[i], d[i + 1], d[i + 2], d[i + 3], d[i + 4], d[i + 5]);
    ctx.stroke();
  }
  if (g.dots.length) {
    ctx.beginPath();
    for (const p of g.dots) {
      ctx.moveTo(p.x + p.r, p.y);
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    }
    ctx.fill();
  }
}
