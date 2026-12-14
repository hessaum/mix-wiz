// Draw matchup grid model (SPEC §2.2.3, §4.5.7). Pure: arranges `derive.matchup()` entries into a 4 × 4 grid of OOP draw
// k (rows) × IP draw m (columns), with marginals, targets and the line tokens that open each cell.
import type { DeriveApi } from '../../../contracts/data.ts';
import type { OffPathClass, PathStep, TreeAdapter } from '../../../contracts/node.ts';
import { actionIndexOfCount, childNode, extendPath, pathTo, type DrawCount } from './draws.ts';

export type MatchupEntry = ReturnType<DeriveApi['matchup']>[number];

export interface MatchupCell {
  k: DrawCount; m: DrawCount;
  p: number | null;               // joint probability (null = no such combination)
  nodeId: string | null;          // first post-draw node
  offPath: OffPathClass | null;
  never: boolean;                 // probability 0 or an off-path (A/B/C) post node: "never occurs", not a target
  oopEv: number | null; oopBet: number | null;
  tokens: string[] | null;        // line that opens the first post-draw node
}

export interface MatchupGridModel {
  oopLabel: string; ipLabel: string;
  cells: MatchupCell[][];          // [k][m]
  rowP: number[]; colP: number[];  // marginals
  total: number;
}

const EPS = 5e-7;   // joint probability treated as 0 ("never occurs")

export function buildMatchup(
  adapter: Pick<TreeAdapter, 'node' | 'parentOf' | 'rootId' | 'tokensOf'>, oopDrawNodeId: string, entries: readonly MatchupEntry[],
): MatchupGridModel {
  const oop = adapter.node(oopDrawNodeId);
  const base: PathStep[] | null = pathTo(adapter, oopDrawNodeId);
  let ipLabel = 'IP';
  const cells: MatchupCell[][] = ([0, 1, 2, 3] as DrawCount[]).map((k) => ([0, 1, 2, 3] as DrawCount[]).map((m) => {
    const e = entries.find((x) => x.k === k && x.m === m) ?? null;
    let tokens: string[] | null = null;
    if (oop && base) {
      const ai = actionIndexOfCount(oop, k);
      const ipId = ai >= 0 ? childNode(adapter, oopDrawNodeId, ai) : null;
      const ip = ipId ? adapter.node(ipId) : null;
      if (ip?.actor) ipLabel = ip.actor.label;
      const mi = ip ? actionIndexOfCount(ip, m) : -1;
      if (ip && mi >= 0) {
        const p1 = extendPath(adapter, base, oopDrawNodeId, ai);
        const p2 = extendPath(adapter, p1, ip.id, mi);
        tokens = adapter.tokensOf(p2);
      }
    }
    const p = e ? e.p : null;
    const off = e?.offPath ?? null;
    const never = p == null || p < EPS || (off != null && off !== 'on');
    return {
      k, m, p, nodeId: e?.nodeId ?? null, offPath: off, never,
      oopEv: e?.oopEv ?? null, oopBet: e?.oopBet ?? null, tokens: e?.nodeId ? tokens : null,
    };
  }));
  const rowP = cells.map((r) => r.reduce((s, c) => s + (c.p ?? 0), 0));
  const colP = [0, 1, 2, 3].map((m) => cells.reduce((s, r) => s + (r[m].p ?? 0), 0));
  return { oopLabel: oop?.actor?.label ?? 'OOP', ipLabel, cells, rowP, colP, total: rowP.reduce((a, b) => a + b, 0) };
}

/** Roving focus move inside the 4 × 4 grid; skips nothing (never-cells stay focusable for their tooltip). */
export function moveFocus(pos: [number, number], key: string): [number, number] {
  const [r, c] = pos;
  switch (key) {
    case 'ArrowUp': return [Math.max(0, r - 1), c];
    case 'ArrowDown': return [Math.min(3, r + 1), c];
    case 'ArrowLeft': return [r, Math.max(0, c - 1)];
    case 'ArrowRight': return [r, Math.min(3, c + 1)];
    case 'Home': return [r, 0];
    case 'End': return [r, 3];
    default: return pos;
  }
}

/** First targetable cell (highest probability), for initial focus. */
export function initialFocus(model: MatchupGridModel): [number, number] {
  let best: [number, number] = [0, 0];
  let bp = -1;
  model.cells.forEach((row, r) => row.forEach((c, m) => { if (!c.never && (c.p ?? 0) > bp) { bp = c.p ?? 0; best = [r, m]; } }));
  return best;
}
