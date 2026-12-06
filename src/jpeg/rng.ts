// Seeded PRNG (mulberry32) so every layer is reproducible from its seed.
export class Rng {
  private s: number;
  constructor(seed: number) { this.s = seed >>> 0 || 1; }
  next(): number {
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(lo: number, hiExclusive: number) { return lo + Math.floor(this.next() * (hiExclusive - lo)); }
  pick<T>(xs: T[]): T { return xs[this.int(0, xs.length)]; }
  sample<T>(xs: T[], k: number): T[] {
    const a = xs.slice(), out: T[] = [];
    for (let i = 0; i < Math.min(k, a.length); i++) {
      const j = this.int(i, a.length);
      [a[i], a[j]] = [a[j], a[i]];
      out.push(a[i]);
    }
    return out;
  }
  /** A byte value that is never 0xFF (0xFF would start a marker inside scan data). */
  byte() { return this.int(0, 255); }
}
