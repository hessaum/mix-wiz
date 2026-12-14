// Browser services of the practice engine: loads a solution's adapter, derive API, card model and class examples
// through `@data`, and the real-card dealer (`.bin` tables in the compute worker). Cached per solution key. TD
// deuce / a5 borrow the heads-up card model (tagged) and deal real cards only when `domain/generated/tdRealCard.json`
// says the game passed verify-td (D11); Badugi is class-dealt. Every optional piece degrades gracefully.
import type { CardModel, GameSlug, SolutionId } from '@contracts';
import { callWorker, createDerive, ensureTable, loadAdapter, loadCardModel, loadClassExamples, resolveSolution, getCatalog, solutionHash } from '@data';
import { listRanges } from '@kit/lab';
import { solutionKey } from '@domain';
import tdRealCard from '../../../domain/generated/tdRealCard.json';
import { cardId, cardOf, FULL_DECK } from './cards.ts';
import type { DealSvc, EngineEnv, KeepOption } from './types.ts';

const envCache = new Map<string, Promise<EngineEnv>>();
let examplesP: Promise<Record<string, Record<string, string[]>> | null> | null = null;

function examples(): Promise<Record<string, Record<string, string[]>> | null> {
  examplesP ??= loadClassExamples().then((l) => l.data).catch(() => null);
  return examplesP;
}

const tables = new Map<string, Promise<boolean>>();
function table(game: GameSlug, kind: 'pre' | 'post'): Promise<boolean> {
  const k = `${game}:${kind}`;
  let p = tables.get(k);
  if (!p) { p = ensureTable(game, kind).then(() => true, () => false); tables.set(k, p); }
  return p;
}

export const workerDeal: DealSvc = {
  async sampleHand(game, kind, row, seed, dead) {
    if (!(await table(game, kind))) return null;
    const out = await callWorker({ t: 'sampleClassHands', game, kind, row, n: 1, seed: seed >>> 0, dead: dead.map(cardId) });
    if (!out || out.length < 5) return null;
    return Array.from(out.slice(0, 5), cardOf);
  },
  async classify(game, cards) {
    const [pre, post] = await Promise.all([table(game, 'pre'), table(game, 'post')]);
    if (!pre && !post) return { pre: null, post: null };
    const r = await callWorker({ t: 'classify', game, hands: Uint8Array.from(cards.map(cardId)) });
    return { pre: pre && r.pre.length ? r.pre[0] : null, post: post && r.post.length ? r.post[0] : null };
  },
  async rankKeeps(game, hand, dead, k, oppPost, share): Promise<KeepOption[] | null> {
    if (!oppPost || !share) return null;
    if (!(await table(game, 'post'))) return null;
    const ranks = await callWorker({ t: 'rankDiscards', game, hand: hand.map(cardId), dead: dead.map(cardId), oppPost: Float64Array.from(oppPost), share });
    const list = ranks.map((r) => ({ keep: r.keep, discard: r.discard, k: r.k, equity: r.equity })).sort((a, b) => b.equity - a.equity);
    return k == null ? list : list.filter((r) => r.k === k);
  },
};

const TD_REAL = tdRealCard as Partial<Record<GameSlug, boolean>>;

export function realCardsFor(sol: SolutionId): boolean {
  if (sol.game === 'badugi') return false;
  if (sol.family === 'td') return TD_REAL[sol.game] === true;
  return true;
}

/** A saved Lab range (`$saved:<id>`) by id, read from the Lab library at call time (edits apply to the next deal). */
export function savedRangeText(id: string, game: GameSlug): string | null {
  const r = listRanges().find((x) => x.id === id);
  return r && r.game === game ? r.text : null;
}

async function buildEnv(sol: SolutionId): Promise<EngineEnv> {
  const adapter = await loadAdapter(sol);
  let cardModel: CardModel | null = null;
  if (sol.game !== 'badugi') cardModel = await loadCardModel(sol.game).then((l) => l.data, () => null);
  let derive: EngineEnv['derive'];
  try { derive = createDerive(adapter, cardModel); } catch { derive = null; }
  const ex = await examples();
  const realCards = realCardsFor(sol) && typeof Worker !== 'undefined';
  return {
    solKey: adapter.key, family: sol.family, game: sol.game, adapter, derive, cardModel, cardModelBorrowed: sol.family === 'td' && cardModel != null,
    realCards, deal: realCards ? workerDeal : null, examples: ex?.[sol.game] ?? null,
    fileHash: solutionHash(adapter), savedRange: savedRangeText,
  };
}

/** Engine environment of a solution (depth snapped through the catalog when it is loaded); cached. */
export function loadEngineEnv(want: SolutionId): Promise<EngineEnv> {
  let sol = want;
  try {
    const cat = getCatalog();
    if (cat.loaded(want.family)) sol = resolveSolution(cat, want).sol;
  } catch { sol = want; }
  const key = solutionKey(sol);
  let p = envCache.get(key);
  if (!p) {
    p = buildEnv(sol);
    envCache.set(key, p);
    p.catch(() => envCache.delete(key));
  }
  return p;
}

/** Unseen cards for draw odds (hero cards and dead removed). */
export function unseen(cards: readonly string[], dead: readonly string[]): string[] { return FULL_DECK.filter((c) => !cards.includes(c) && !dead.includes(c)); }
