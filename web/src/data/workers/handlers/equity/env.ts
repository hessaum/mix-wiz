// Builds the equity engine's environment inside the worker (SPEC §2.8): `.bin` tables, the card model, the borrowed
// natural σ (draws.oop of the game's cash-100 RangeFile, for games without a made/draw slug convention), and — when the
// data layer can load solutions in the worker — the solver σ of `s:` policies and the reach of "From Study" players.
// Owner: WP9.
import type { GameSlug } from '../../../../contracts/ids.ts';
import type { CardModel } from '../../../../contracts/data.ts';
import type { DrawPolicy, EquityRequest, PlayerSpec } from '../../../../contracts/lab.ts';
import type { EquityEnv } from '../../../../domain/equity.ts';
import { CLASS_CATALOG } from '../../../../domain/classes.ts';
import { gamePrefix, workerBin, workerJson } from './tables.ts';

type SolverPolicy = Extract<DrawPolicy, { kind: 'solver' }>;
type NodeSpec = Extract<PlayerSpec, { kind: 'node' }>;
type ClassTable = Record<string, Record<string, number>>;

const DRAW_KEYS = ['pat', 'draw1', 'draw2', 'draw3'] as const;

/** σ rows `[pat, d1, d2, d3]` per display class of a `draws.oop`-style class table. */
export function sigmaRows(game: GameSlug, table: ClassTable | null | undefined, slugs = CLASS_CATALOG[game].map((c) => c.slug)): number[][] | null {
  if (!table) return null;
  const rows = slugs.map((s) => DRAW_KEYS.map((k) => Math.max(0, table[s]?.[k] ?? 0)));
  return rows.some((r) => r.some((x) => x > 0)) ? rows : null;
}

const keyOf = (sol: string, tokens: readonly string[], seat: number) => `${sol}|${tokens.join('-')}|${seat}`;

/** Solver σ and Study reach via the data layer's adapters (best effort: null when not available in this build). */
async function resolveSolutions(game: GameSlug, req: EquityRequest): Promise<{ solver: Map<string, number[][]>; reach: Map<string, number[]> }> {
  const solver = new Map<string, number[][]>();
  const reach = new Map<string, number[]>();
  const pols: SolverPolicy[] = [];
  const nodes: NodeSpec[] = [];
  for (const p of req.players) {
    if (p.policy?.kind === 'solver') pols.push(p.policy);
    if (p.kind === 'node') nodes.push(p);
  }
  if (req.comparePolicy?.policy.kind === 'solver') pols.push(req.comparePolicy.policy);
  if (!pols.length && !nodes.length) return { solver, reach };
  const slugs = CLASS_CATALOG[game].map((c) => c.slug);
  try {
    const [ad, games, derive] = await Promise.all([import('../../../adapters/index.ts'), import('../../../../domain/games.ts'), import('../../../derive/reach.ts')]);
    for (const p of pols) {
      try {
        const sol = games.parseSolutionKey(p.sol);
        if (!sol) continue;
        const adapter = await ad.loadAdapter(sol);
        const res = adapter.resolve(p.tokens);
        const node = adapter.node(res.nodeId);
        if (!node || node.kind !== 'draw') continue;
        const cols = [0, 1, 2, 3].map((k) => node.actions.findIndex((a) => a.family === 'draw' && a.level === k));
        const rows = slugs.map((s) => {
          const r = node.rows.findIndex((x) => x.key === s);
          return r < 0 ? [0, 0, 0, 0] : cols.map((c) => (c < 0 ? 0 : node.strategy[r]?.[c] ?? 0));
        });
        solver.set(keyOf(p.sol, p.tokens, p.seat), rows);
      } catch { /* unavailable: the engine falls back to the natural draw with a warning */ }
    }
    for (const p of nodes) {
      try {
        const sol = games.parseSolutionKey(p.sol);
        if (!sol) continue;
        const adapter = await ad.loadAdapter(sol);
        const res = adapter.resolve(p.tokens);
        const r = derive.reachAlongPath(adapter, res.path, p.seat, null);
        if (!r.pre) continue;
        const rows = adapter.rowsFor('pre');
        reach.set(keyOf(p.sol, p.tokens, p.seat), slugs.map((s) => { const i = rows.findIndex((x) => x.key === s); return i < 0 ? 0 : r.pre?.[i] ?? 0; }));
      } catch { /* unavailable */ }
    }
  } catch { /* the data layer cannot load in this worker build */ }
  return { solver, reach };
}

/** Everything `createEquityRun` needs for a request. */
export async function equityEnvFor(req: EquityRequest): Promise<EquityEnv> {
  const g = req.game;
  const needsNatural = !(g === 'deuce' || g === 'a5' || g === 'badugi');
  const [pre, post, cardModel, spot, sols] = await Promise.all([
    workerBin(g, 'pre'), workerBin(g, 'post'),
    workerJson<CardModel>(`${gamePrefix(g)}card_model.json`).catch(() => null),
    needsNatural ? workerJson<{ draws?: { oop?: ClassTable } }>(`${gamePrefix(g)}cash_100bb.json`).catch(() => null) : Promise.resolve(null),
    resolveSolutions(g, req),
  ]);
  return {
    pre, post, cardModel,
    naturalSigma: needsNatural ? sigmaRows(g, spot?.draws?.oop) : null,
    solverSigma: (p) => sols.solver.get(keyOf(p.sol, p.tokens, p.seat)) ?? null,
    nodeClassWeights: (p) => sols.reach.get(keyOf(p.sol, p.tokens, p.seat)) ?? null,
  };
}
