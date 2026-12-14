// Practice stats model (SPEC §2.9.7): filters over saved hands, KPIs per decision type (Draw | Bet), breakdowns by
// street / decision type / seat / opponent draw / game, class × decision-type heat cells and a per-session trend.
// Pure; relative imports only.
import type { DecisionRecord, Drill, HandRecord, SessionRecord } from '../../contracts/practice.ts';
import type { GameSlug } from '../../contracts/ids.ts';
import { emptySession, sessionFromDecisions, sessionKpis, type Kpis } from '../../domain/grading.ts';
import { seatLabelOf } from '../../domain/hhParse.ts';
import { classLabel } from '../../domain/classes.ts';
import { STREET_LABEL } from '../../domain/units.ts';
import { gameLabel } from '../../domain/games.ts';
import type { Street } from '../../contracts/node.ts';

/** STREET_LABEL[family][street] (§3); HU streets past the one draw fall back to the TD names. */
export function streetLabel(family: HandRecord['sol']['family'], street: Street): string {
  const l = STREET_LABEL[family]?.[street];
  return l && l !== '—' ? l : STREET_LABEL.td[street] ?? street;
}

/** Class / post-tier display label of a row key (raw key only when the catalogue does not know it). */
export function rowLabel(game: GameSlug, rowKey: string): string {
  try { return classLabel(game, rowKey); } catch { return rowKey; }
}

export interface StatsFilter { days: number | null; drill: string | null; family: string | null; game: GameSlug | null; grading: 'ev' | 'freq' | null; session: string | null; includeHinted: boolean }
export const STATS_FILTER_DEFAULT: StatsFilter = { days: null, drill: null, family: null, game: null, grading: null, session: null, includeHinted: false };

export interface Row { h: HandRecord; d: DecisionRecord }

const BASE_DRILL = { id: 'stats', version: 1, name: 'stats', tags: [], createdAt: 0, updatedAt: 0, sol: { family: 'hu', game: 'deuce', fmt: 'cash', depths: [100] },
  start: { kind: 'root' }, hero: { seats: [], alternate: false }, hands: { classes: [], closeOnly: false, closeBb: 0.05, mixedOnly: false, trimTop: 0, trimBottom: 0, showClassLabel: false },
  mode: { game: 'full', difficulty: 'standard', drawInput: 'cards', input: 'actions', rng: 'off', pauseAfter: 'never', learning: false, autoNext: 'off', timebank: 0, handsPerSession: null },
  display: { hints: false, resultsImmediately: false, showRng: false, showStreak: false, showVillainRange: false, showDrawOdds: false } } as Drill;

export function filterRows(hands: readonly HandRecord[], sessions: readonly SessionRecord[], f: StatsFilter, now: number): Row[] {
  const drillOf = new Map(sessions.map((x) => [x.id, x.drill.id]));
  const out: Row[] = [];
  for (const h of hands) {
    if (h.source !== 'practice') continue;
    if (f.days != null && h.at < now - f.days * 86400000) continue;
    if (f.family && h.sol.family !== f.family) continue;
    if (f.game && h.sol.game !== f.game) continue;
    if (f.session && h.sessionId !== f.session) continue;
    if (f.drill && (h.sessionId == null || drillOf.get(h.sessionId) !== f.drill)) continue;
    for (const d of h.decisions) {
      if (f.grading === 'ev' && d.basis !== 'ev') continue;
      if (f.grading === 'freq' && d.basis === 'ev') continue;
      if (d.unscored === 'hinted') {
        if (!f.includeHinted) continue;
        // included on demand: hinted decisions keep their grade and score, so they count as graded here
        out.push({ h, d: d.grade != null && d.score != null ? { ...d, unscored: undefined } : d });
        continue;
      }
      out.push({ h, d });
    }
  }
  return out;
}

export function kpisOf(rows: readonly Row[]): Kpis & { record: SessionRecord } {
  const record = sessionFromDecisions(emptySession('stats', BASE_DRILL, 0, 0), rows.map((r) => r.d));
  return { ...sessionKpis(record), record };
}

export function split(rows: readonly Row[]): { draw: ReturnType<typeof kpisOf>; bet: ReturnType<typeof kpisOf> } {
  return { draw: kpisOf(rows.filter((r) => r.d.decisionType === 'draw')), bet: kpisOf(rows.filter((r) => r.d.decisionType === 'bet')) };
}

const ROUNDS_BEFORE: Record<string, number> = { bet1: 1, draw2: 1, bet2: 2, draw3: 2, bet3: 3 };
export function oppDrawOf(r: Row): string | null {
  const n = ROUNDS_BEFORE[r.d.street];
  if (!n) return null;
  const v = r.h.villains[0];
  const k = v?.drawCounts[n - 1];
  return k == null ? null : k === 0 ? 'pat' : `D${k}`;
}

export type Dim = 'street' | 'type' | 'seat' | 'oppDraw' | 'game';
export const DIM_LABEL: Record<Dim, string> = { street: 'Street', type: 'Decision type', seat: 'Seat', oppDraw: 'Opponent draw', game: 'Game' };

export function keyOf(r: Row, dim: Dim): string | null {
  switch (dim) {
    case 'street': return streetLabel(r.h.sol.family, r.d.street);
    case 'type': return r.d.decisionType === 'draw' ? 'Draw decisions' : 'Bet decisions';
    case 'seat': return seatLabelOf(r.h.sol, r.h.heroSeat);
    case 'oppDraw': return oppDrawOf(r);
    case 'game': return gameLabel(r.h.sol.game);
  }
}

export function breakdown(rows: readonly Row[], dim: Dim): { key: string; n: number; k: Kpis }[] {
  const groups = new Map<string, Row[]>();
  for (const r of rows) { const k = keyOf(r, dim); if (k == null) continue; const g = groups.get(k) ?? []; g.push(r); groups.set(k, g); }
  return [...groups].map(([key, g]) => ({ key, n: g.length, k: kpisOf(g) })).sort((a, b) => b.n - a.n);
}

/**
 * Class × decision type cells: mean score and mean EV loss (bb). Keys are `game|rowKey`; `labels` gives the display
 * label (class / post-tier label, qualified by the game when the rows span several games).
 */
export function heat(rows: readonly Row[]): { classes: string[]; labels: Record<string, string>; cells: Record<string, Record<'draw' | 'bet', { n: number; score: number | null; loss: number | null }>> } {
  const cells: Record<string, Record<'draw' | 'bet', { n: number; s: number; l: number; ln: number }>> = {};
  const labels: Record<string, string> = {};
  const games = new Set(rows.map((r) => r.h.sol.game));
  for (const r of rows) {
    if (r.d.score == null) continue;
    const rk = r.d.rowKey || r.h.heroClassStart || '?';
    const c = `${r.h.sol.game}|${rk}`;
    labels[c] ??= `${games.size > 1 ? `${gameLabel(r.h.sol.game)}: ` : ''}${rowLabel(r.h.sol.game, rk)}`;
    cells[c] ??= { draw: { n: 0, s: 0, l: 0, ln: 0 }, bet: { n: 0, s: 0, l: 0, ln: 0 } };
    const e = cells[c][r.d.decisionType];
    e.n++; e.s += r.d.score;
    if (r.d.lossBb != null) { e.l += r.d.lossBb; e.ln++; }
  }
  const classes = Object.keys(cells).sort((a, b) => (cells[b].draw.n + cells[b].bet.n) - (cells[a].draw.n + cells[a].bet.n));
  const out: Record<string, Record<'draw' | 'bet', { n: number; score: number | null; loss: number | null }>> = {};
  for (const c of classes) {
    out[c] = {
      draw: { n: cells[c].draw.n, score: cells[c].draw.n ? cells[c].draw.s / cells[c].draw.n : null, loss: cells[c].draw.ln ? cells[c].draw.l / cells[c].draw.ln : null },
      bet: { n: cells[c].bet.n, score: cells[c].bet.n ? cells[c].bet.s / cells[c].bet.n : null, loss: cells[c].bet.ln ? cells[c].bet.l / cells[c].bet.ln : null },
    };
  }
  return { classes, labels, cells: out };
}

/** Score per session in time order (trend line). */
export function trend(rows: readonly Row[]): { x: number; y: number; id: string; at: number }[] {
  const by = new Map<string, Row[]>();
  for (const r of rows) { const id = r.h.sessionId ?? `h:${r.h.id}`; const g = by.get(id) ?? []; g.push(r); by.set(id, g); }
  const pts = [...by].map(([id, g]) => ({ id, at: Math.min(...g.map((r) => r.h.at)), k: kpisOf(g) })).filter((p) => p.k.score != null).sort((a, b) => a.at - b.at);
  return pts.map((p, i) => ({ x: i + 1, y: Math.round((p.k.score as number) * 10) / 10, id: p.id, at: p.at }));
}
