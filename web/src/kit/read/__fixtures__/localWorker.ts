// Fixture-only, main-thread stand-in for the hand-table worker handlers the reading kit calls (`classify`,
// `sampleClassHands`, `cardMatrix`, `keyRanks`, `blockers`) and for `lookupByte`, built on the shipped `.bin` tables
// (one byte per 5-card hand in colex order, §0.3). It exists so `#/?gallery=1&kit=read` can show real numbers before
// WP0b / WP9 land; the app uses `@data` (the real worker). Output layouts match the worker handlers' (see
// the `cardMatrix` layout in ../lib/cardGroups.ts) so the components read both the same way.
import type { GameSlug } from '@contracts';
import { rangesUrl, type Req, type ReqOf, type ReqType, type ResMap } from '@data';
import { gameRankOrder } from '../lib/cardGroups.ts';
import { preByteToClass } from '../lib/hand.ts';

const tables = new Map<string, Promise<Uint8Array>>();
export function binTable(game: GameSlug, kind: 'pre' | 'post'): Promise<Uint8Array> {
  const k = `${game}:${kind}`;
  let p = tables.get(k);
  if (!p) {
    p = fetch(rangesUrl(`${game}_humc_${kind}.bin`)).then(async (r) => {
      if (!r.ok) throw new Error(`${game}_humc_${kind}.bin: HTTP ${r.status}`);
      return new Uint8Array(await r.arrayBuffer());
    });
    tables.set(k, p);
    p.catch(() => tables.delete(k));
  }
  return p;
}

const BINOM: number[][] = Array.from({ length: 53 }, (_, n) => Array.from({ length: 6 }, (_, k) => {
  if (k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return Math.round(r);
}));
export function colexIdx(ids: readonly number[]): number {
  const a = ids.slice().sort((x, y) => x - y);
  return a.reduce((t, x, i) => t + BINOM[x][i + 1], 0);
}

/** Visits every 5-card hand in colex order: f(idx, a, b, c, d, e) with a < b < c < d < e card ids. */
function eachHand(f: (idx: number, a: number, b: number, c: number, d: number, e: number) => void) {
  let idx = 0;
  for (let e = 4; e < 52; e++) for (let d = 3; d < e; d++) for (let c = 2; c < d; c++) for (let b = 1; b < c; b++) for (let a = 0; a < b; a++) f(idx++, a, b, c, d, e);
}

function classOf(game: GameSlug, kind: 'pre' | 'post', byte: number): number { return kind === 'pre' ? preByteToClass(game, byte) : byte; }
function nClasses(game: GameSlug, kind: 'pre' | 'post', t: Uint8Array): number {
  if (kind === 'pre' && game === 'deuce') return 11;
  let mx = 0;
  for (let i = 0; i < t.length; i += 7) if (t[i] > mx) mx = t[i];
  return mx + 1;
}

const memo = new Map<string, Promise<unknown>>();
function once<T>(k: string, f: () => Promise<T>): Promise<T> {
  let p = memo.get(k) as Promise<T> | undefined;
  if (!p) { p = f(); memo.set(k, p); }
  return p;
}

/** Per class: total hands and hands containing each card (52). */
function classCounts(game: GameSlug, kind: 'pre' | 'post') {
  return once(`counts:${game}:${kind}`, async () => {
    const t = await binTable(game, kind);
    const C = nClasses(game, kind, t);
    const total = new Float64Array(C);
    const card = new Float64Array(C * 52);
    eachHand((idx, a, b, c, d, e) => {
      const k = classOf(game, kind, t[idx]);
      total[k]++;
      const o = k * 52;
      card[o + a]++; card[o + b]++; card[o + c]++; card[o + d]++; card[o + e]++;
    });
    return { C, total, card };
  });
}

function mulberry32(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Same signature as `@data` `call` (options ignored: everything resolves on the main thread). */
export async function localCall<T extends ReqType>(req: ReqOf<T>): Promise<ResMap[T]> {
  const out = await run(req as Req);
  return out as ResMap[T];
}

async function run(req: Req): Promise<unknown> {
  switch (req.t) {
    case 'classify': {
      const [pre, post] = await Promise.all([binTable(req.game, 'pre'), binTable(req.game, 'post')]);
      const n = req.hands.length / 5;
      const o = { pre: new Uint8Array(n), post: new Uint8Array(n) };
      for (let i = 0; i < n; i++) {
        const idx = colexIdx(Array.from(req.hands.slice(i * 5, i * 5 + 5)));
        o.pre[i] = pre[idx];
        o.post[i] = post[idx];
      }
      return o;
    }
    case 'sampleClassHands': {
      const t = await binTable(req.game, req.kind);
      const rnd = mulberry32(req.seed * 2654435761 + req.row);
      const dead = new Set(req.dead);
      const res: number[][] = [];
      let seen = 0;
      eachHand((idx, a, b, c, d, e) => {
        if (classOf(req.game, req.kind, t[idx]) !== req.row) return;
        if (dead.size && (dead.has(a) || dead.has(b) || dead.has(c) || dead.has(d) || dead.has(e))) return;
        seen++;
        if (res.length < req.n) res.push([e, d, c, b, a]);
        else { const j = Math.floor(rnd() * seen); if (j < req.n) res[j] = [e, d, c, b, a]; }
      });
      return Uint8Array.from(res.flat());
    }
    case 'cardMatrix': {
      return once(`cm:${req.game}`, async () => {
        const t = await binTable(req.game, 'pre');
        const C = nClasses(req.game, 'pre', t);
        const order = gameRankOrder(req.game);
        const pos = new Int8Array(13);
        order.forEach((r, i) => { pos[r] = i; });
        const out = new Float32Array(13 * 13 * C);
        const tot = new Float64Array(C);
        eachHand((idx, a, b, c, d, e) => {
          const k = classOf(req.game, 'pre', t[idx]);
          let p1 = -1, p2 = -1;
          for (const x of [a, b, c, d, e]) {
            const p = pos[x >> 2];
            if (p > p1) { if (p1 >= 0) p2 = Math.max(p2, p1); p1 = p; } else if (p < p1 && p > p2) p2 = p;
          }
          if (p2 < 0) return;
          out[((order[p1] * 13) + order[p2]) * C + k]++;
          tot[k]++;
        });
        for (let i = 0; i < out.length; i++) { const k = i % C; if (tot[k] > 0) out[i] /= tot[k]; }
        return out;
      });
    }
    case 'keyRanks': {
      const t = await binTable(req.game, 'pre');
      const C = nClasses(req.game, 'pre', t);
      const tot = new Float64Array(C), hit = new Float64Array(C);
      const want = req.ranks;
      eachHand((idx, a, b, c, d, e) => {
        const k = classOf(req.game, 'pre', t[idx]);
        tot[k]++;
        const rs = [a >> 2, b >> 2, c >> 2, d >> 2, e >> 2];
        if (want.every((r) => rs.includes(r))) hit[k]++;
      });
      return Float32Array.from(hit, (h, k) => (tot[k] > 0 ? h / tot[k] : 0));
    }
    case 'blockers': {
      const { C, total, card } = await classCounts(req.game, req.space);
      const R = req.oppReach;
      const rows = req.bySuit ? 52 : 13;
      const extra = req.heroCards?.length ? 1 : 0;
      const out = new Float64Array((rows + extra) * C);
      for (let x = 0; x < rows; x++) {
        for (let c = 0; c < C; c++) {
          const o = c * 52;
          const with_ = req.bySuit ? card[o + x] : (card[o + 4 * x] + card[o + 4 * x + 1] + card[o + 4 * x + 2] + card[o + 4 * x + 3]) / 4; // one card of the rank (suit-averaged)
          out[x * C + c] = total[c] > 0 ? (R[c] ?? 0) * (1 - with_ / total[c]) : 0;
        }
      }
      if (extra) {
        const t = await binTable(req.game, req.space);
        const hero = new Set(req.heroCards);
        const free = new Float64Array(C);
        eachHand((idx, a, b, c, d, e) => {
          if (hero.has(a) || hero.has(b) || hero.has(c) || hero.has(d) || hero.has(e)) return;
          free[classOf(req.game, req.space, t[idx])]++;
        });
        for (let c = 0; c < C; c++) out[rows * C + c] = total[c] > 0 ? (R[c] ?? 0) * (free[c] / total[c]) : 0;
      }
      return out;
    }
    default:
      throw new Error(`NotImplemented: fixture worker ${req.t}`);
  }
}

export async function localLookupByte(game: GameSlug, kind: 'pre' | 'post', idx: number): Promise<number> {
  const t = await binTable(game, kind);
  return t[idx];
}
