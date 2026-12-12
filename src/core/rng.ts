/** mulberry32 – small fast deterministic PRNG */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** deterministic hash of a few integers -> [0,1) */
export function hashRand(...n: number[]): number {
  let h = 2166136261 >>> 0;
  for (const v of n) {
    h ^= v | 0;
    h = Math.imul(h, 16777619);
    h ^= h >>> 13;
  }
  return rng(h)();
}

export function randomCode(len = 5): string {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "";
  const buf = crypto.getRandomValues(new Uint32Array(len));
  for (let i = 0; i < len; i++) s += abc[buf[i] % abc.length];
  return s;
}
