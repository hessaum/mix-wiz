// Gallery-only DrawSource (WP4 fixtures, `#/?gallery=1&kit=draw|family`): real files from /ranges/ and main-thread hand
// table lookups, so the toolkit renders with real data before the data layer's `.bin` lookups and the worker handlers
// (`classify`, `drawOutcomes`, `rankDiscards`) land. Supports artificial delay and per-method failure to show the
// loading and error states. Not used by production routes (they use the default `@data` source).
import type { CardModel, DiscardRank, GameSlug, SolutionId, SolutionKey } from '@contracts';
import {
  certificatesFor, ensureFamily, ensureTdEquivalence, loadCardModel, loadClassExampleDraws, loadHumc, loadSpot, loadTd, makeSnowReport,
  makeTdSummary, rangesUrl, registerTdSummary, tdEquivalentKeys,
} from '@data';
import { POST_LABELS, solutionKey } from '@domain';
import { cardFromId, colexIndex } from './logic/cards.ts';
import { DEUCE_BUCKET_TO_CLASS } from './logic/drawMakes.ts';
import { postLabelsFor } from './logic/labels.ts';
import { equityByTier } from './logic/studyDraw.ts';
import { memoAsync, type DrawOutcome, type DrawSource } from './source.tsx';

export interface FixtureSourceOpts {
  /** Extra latency per call (ms), to show loading states. */
  delayMs?: number;
  /** Methods that reject with the given message (error states). */
  fail?: Partial<Record<keyof DrawSource, string>>;
}

const BIN_SIZE = 2_598_960;

function choose(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return Math.round(r);
}
const C = Array.from({ length: 53 }, (_, n) => Array.from({ length: 6 }, (_, k) => choose(n, k)));

function colex5(ids: readonly number[]): number {
  const a = [...ids].sort((x, y) => x - y);
  return C[a[0]][1] + C[a[1]][2] + C[a[2]][3] + C[a[3]][4] + C[a[4]][5];
}

function* combos(pool: readonly number[], k: number, start = 0, acc: number[] = []): Generator<number[]> {
  if (acc.length === k) { yield acc.slice(); return; }
  for (let i = start; i <= pool.length - (k - acc.length); i++) {
    acc.push(pool[i]);
    yield* combos(pool, k, i + 1, acc);
    acc.pop();
  }
}

export function createFixtureDrawSource(opts: FixtureSourceOpts = {}): DrawSource {
  const wait = () => new Promise<void>((r) => setTimeout(r, opts.delayMs ?? 0));
  const guard = <A extends unknown[], T>(name: keyof DrawSource, fn: (...a: A) => Promise<T>) => async (...a: A): Promise<T> => {
    if (opts.delayMs) await wait();
    const msg = opts.fail?.[name];
    if (msg) throw new Error(msg);
    return fn(...a);
  };
  const bin = memoAsync((g: GameSlug, kind: 'pre' | 'post') => `${g}:${kind}`, async (g: GameSlug, kind: 'pre' | 'post') => {
    const r = await fetch(rangesUrl(`${g}_humc_${kind}.bin`));
    if (!r.ok) throw new Error(`Missing file: ${g}_humc_${kind}.bin`);
    const b = new Uint8Array(await r.arrayBuffer());
    if (b.length !== BIN_SIZE) throw new Error(`Hand table ${g}_humc_${kind}.bin has ${b.length} bytes`);
    return b;
  });
  const cardModel = memoAsync((g: GameSlug) => g, async (g: GameSlug): Promise<CardModel> => {
    if (g === 'badugi') throw new Error('No card model ships for Badugi');
    return (await loadCardModel(g)).data;
  });
  const drawOutcomes = memoAsync((g: GameSlug, hand: number[], dead: number[]) => `${g}:${hand.join(',')}:${dead.join(',')}`,
    async (g: GameSlug, hand: number[], dead: number[]): Promise<DrawOutcome[]> => {
      const post = await bin(g, 'post');
      const used = new Set([...hand, ...dead]);
      const live = Array.from({ length: 52 }, (_, i) => i).filter((i) => !used.has(i));
      const out: DrawOutcome[] = [];
      for (let mask = 0; mask < 32; mask++) {
        const keep = hand.filter((_, i) => !(mask & (1 << i)));
        const k = 5 - keep.length;
        const tiers = new Float64Array(64);
        let max = 0;
        for (const add of combos(live, k)) {
          const t = post[colex5([...keep, ...add])];
          tiers[t]++;
          if (t > max) max = t;
        }
        out.push({ k, keep, tiers: tiers.slice(0, Math.max(max + 1, 16)) });
      }
      return out.sort((a, b) => a.k - b.k);
    });
  const src: DrawSource = {
    cardModel: guard('cardModel', cardModel),
    classExampleDraws: guard('classExampleDraws', memoAsync(() => 'x', async () => (await loadClassExampleDraws()).data)),
    preClasses: guard('preClasses', memoAsync((g: GameSlug) => g, async (g: GameSlug) => (await loadSpot(g, 'cash', 100)).data.classes)),
    postLabels: (g) => postLabelsFor(g, POST_LABELS),
    humc: guard('humc', memoAsync((s: SolutionId) => solutionKey(s), async (sol: SolutionId) => {
      const { data } = await loadHumc(sol.game, sol.fmt, sol.depth);
      return { file: data, view: makeSnowReport(data), certs: certificatesFor(sol, data) };
    })),
    tdSummary: guard('tdSummary', memoAsync((s: SolutionId) => solutionKey(s), async (sol: SolutionId) => {
      const { data } = await loadTd(sol.game, sol.fmt, sol.depth);
      // as the real source (source.tsx): equivalence is verified, not assumed (§2.14.4). Register this summary's hash, then
      // load + hash the rest of its static depth group (ensureTdEquivalence) BEFORE reading tdEquivalentKeys, which only
      // knows the hashes registered so far. Any failure just drops the note.
      try { registerTdSummary(sol, data); } catch { /* the group load below hashes it again */ }
      const equivalent: SolutionKey[] | null = await ensureFamily('td')
        .then(() => ensureTdEquivalence(sol))
        .then(() => tdEquivalentKeys(solutionKey(sol)))
        .catch(() => null);
      return { file: data, view: makeTdSummary(data), certs: certificatesFor(sol, data), equivalent };
    })),
    classOfHand: guard('classOfHand', async (g: GameSlug, ids: number[]) => {
      const b = (await bin(g, 'pre'))[colexIndex(ids)];
      return g === 'deuce' ? DEUCE_BUCKET_TO_CLASS[b] ?? b : b;
    }),
    postTiers: guard('postTiers', async (g: GameSlug, hands: number[][]) => {
      const post = await bin(g, 'post');
      return hands.map((h) => post[colexIndex(h)]);
    }),
    drawOutcomes: guard('drawOutcomes', drawOutcomes),
    rankDiscards: guard('rankDiscards', async (g: GameSlug, hand: number[], dead: number[], oppPost: Float64Array, share: number[][]): Promise<DiscardRank[]> => {
      const outs = await drawOutcomes(g, hand, dead);
      const eq = equityByTier(oppPost, share);
      return outs.map((o) => {
        let n = 0;
        let e = 0;
        for (let t = 0; t < o.tiers.length; t++) { n += o.tiers[t]; e += o.tiers[t] * (eq[t] ?? 0); }
        return { keep: o.keep.map(cardFromId), discard: hand.filter((c) => !o.keep.includes(c)).map(cardFromId), k: o.k, equity: n > 0 ? e / n : 0, se: null };
      });
    }),
  };
  return src;
}
