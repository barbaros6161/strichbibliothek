/** Deterministischer Zufall: gleicher Seed → gleiches Ergebnis. */

export function hashSeed(seed: string): number {
  // cyrb53 (auf 32 Bit gekürzt)
  let h1 = 0xdeadbeef ^ 0;
  let h2 = 0x41c6ce57 ^ 0;
  for (let i = 0; i < seed.length; i++) {
    const ch = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h1 ^ h2) >>> 0;
}

export class Rng {
  private s: number;
  constructor(seed: number | string) {
    this.s = typeof seed === 'string' ? hashSeed(seed) : seed >>> 0;
  }
  /** gleichverteilt in [0, 1) – mulberry32 */
  next(): number {
    let t = (this.s = (this.s + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
  /** Dreiecksverteilung in [-r, r]: kleine Abweichungen häufiger als große */
  tri(r: number): number {
    return (this.next() - this.next()) * r;
  }
  int(n: number): number {
    return Math.floor(this.next() * n);
  }
}

export function randomSeed(): string {
  const words = ['tinte', 'kreide', 'feder', 'blatt', 'heft', 'zeile', 'bogen', 'karo', 'linie', 'punkt'];
  const w = words[Math.floor(Math.random() * words.length)];
  return `${w}-${Math.floor(Math.random() * 9000 + 1000)}`;
}
