// Shared Practice route helpers: history queries (through the `@app` HistoryStore), drills / sessions subscriptions, drill summary texts and the
// grading badge (SPEC §2.9.1–§2.9.2). Owner: WP5.
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { DecisionRecord, Drill, HandRecord, HistoryStore, PracticeSessionRef, Route, SessionRecord, SolutionId } from '@contracts';
import { useHistoryStore } from '@app';
import { MISTAKES_DRILL_ID, drillsVersion, encodeDrill, getDrill, historyVersion, listDrills, newDrillId, subscribeDrills, subscribeHistory } from '@data';
import { gameLabel, parseSolutionKey, solutionTitle } from '@domain';
import { lossText } from '@kit/practice';
import { PRESET_PREFIX, packsFor, resolveDrillRef } from './presets.ts';

export function useDrills(): Drill[] {
  const v = useSyncExternalStore(subscribeDrills, drillsVersion);
  // the Mistakes deck has its own row; a stored copy of it never lists twice
  return useMemo(() => { void v; return listDrills().filter((d) => d.id !== MISTAKES_DRILL_ID); }, [v]);
}

export function useHistoryVersion(): number { return useSyncExternalStore(subscribeHistory, historyVersion); }

export function useSessions(limit = 500): { sessions: SessionRecord[]; loading: boolean } {
  const history = useHistoryStore();
  const v = useHistoryVersion();
  const [state, setState] = useState<{ sessions: SessionRecord[]; loading: boolean }>({ sessions: [], loading: true });
  useEffect(() => {
    let live = true;
    history.listSessions(limit).then((s) => { if (live) setState({ sessions: s.sort((a, b) => b.startedAt - a.startedAt), loading: false }); }, () => { if (live) setState({ sessions: [], loading: false }); });
    return () => { live = false; };
  }, [history, v, limit]);
  return state;
}

export function useHands(q: Parameters<HistoryStore['listHands']>[0]): { hands: HandRecord[]; loading: boolean } {
  const history = useHistoryStore();
  const v = useHistoryVersion();
  const key = JSON.stringify(q);
  const [state, setState] = useState<{ hands: HandRecord[]; loading: boolean }>({ hands: [], loading: true });
  useEffect(() => {
    let live = true;
    history.listHands(JSON.parse(key)).then((h) => { if (live) setState({ hands: h, loading: false }); }, () => { if (live) setState({ hands: [], loading: false }); });
    return () => { live = false; };
  }, [history, v, key]);
  return state;
}

export type GradingKind = 'ev' | 'freq';
export function gradingOf(sol: Pick<SolutionId, 'family' | 'src'>): GradingKind {
  if (sol.family === 'td') return 'ev';
  if (sol.family === 'hu') return sol.src === 'pre' ? 'freq' : 'ev';
  return 'freq';
}

/** "EV-graded" / "Frequency-graded" / "Mixed grading (2 sources)". */
export function gradingBadge(d: Drill): { text: string; kind: 'ev' | 'freq' | 'mixed' } {
  const kinds = new Set<GradingKind>();
  if (d.start.kind === 'spots') {
    for (const s of d.start.spots) { const sol = parseSolutionKey(s.solKey); if (sol) kinds.add(gradingOf(sol)); }
    if (kinds.size === 0) kinds.add(gradingOf(d.sol));
  } else kinds.add(gradingOf(d.sol));
  if (kinds.size > 1) return { text: `Mixed grading (${kinds.size} sources)`, kind: 'mixed' };
  return kinds.has('ev') ? { text: 'EV-graded', kind: 'ev' } : { text: 'Frequency-graded', kind: 'freq' };
}

const STREET_TEXT: Record<string, string> = { pre: 'Pre-draw', draw1: 'Draw', bet1: 'Post-draw', draw2: 'Draw 2', bet2: 'Bet 3', draw3: 'Draw 3', bet3: 'Bet 4' };
const TD_STREET_TEXT: Record<string, string> = { pre: 'Pre', draw1: 'Draw 1', bet1: 'Bet 2', draw2: 'Draw 2', bet2: 'Bet 3', draw3: 'Draw 3', bet3: 'Bet 4' };
export function streetText(family: Drill['sol']['family'], st: string): string { return (family === 'td' ? TD_STREET_TEXT : STREET_TEXT)[st] ?? st; }

export function startText(d: Drill): string {
  const s = d.start;
  if (s.kind === 'root') return 'Hand start';
  if (s.kind === 'line') return `Line ${s.tokens.join(' ') || '(root)'}`;
  if (s.kind === 'spots') return `${s.spots.length} spot${s.spots.length === 1 ? '' : 's'}`;
  const parts = [streetText(d.sol.family, s.street)];
  if (s.potTypes?.length) parts.push(s.potTypes.join(', '));
  if (s.oppDraw?.length) parts.push(`opp ${s.oppDraw.map((k) => (k === 0 ? 'pat' : `D${k}`)).join('/')}`);
  return parts.join(' · ');
}

/** "2-7 · HU · Cash 100bb · Full". */
export function solText(d: Drill): string {
  if (d.start.kind === 'spots' && d.id === 'mistakes') return 'mixed solutions';
  const sol: SolutionId = { family: d.sol.family, game: d.sol.game, fmt: d.sol.fmt, depth: d.sol.depths[0] ?? 100 };
  if (d.sol.src) sol.src = d.sol.src;
  if (d.sol.seats) sol.seats = d.sol.seats;
  const t = solutionTitle(sol);
  return d.sol.depths.length > 1 ? t.replace(`${sol.depth}bb`, `${d.sol.depths.join('/')}bb`) : t;
}

export const MODE_TEXT = { spot: 'Spot', street: 'Street', full: 'Full hand' } as const;

export function drillSummary(d: Drill): string { return `${solText(d)} · ${MODE_TEXT[d.mode.game]} · ${gradingBadge(d).text}`; }
export function shortGame(d: Drill): string { return gameLabel(d.sol.game); }

export function fmtDate(ts: number): string {
  const d = new Date(ts);
  return `${d.toLocaleString('en', { month: 'short' })} ${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function newId(prefix: string): string {
  const r = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}-${r}`;
}

/**
 * Study at a decision's spot (§2.9.4 "S Study this spot", same tab). `from=practice` makes Study show "← back to
 * session"; `session` (the play route's drill ref + seed, `ps=`) lets that link reopen the same session when there is
 * no Practice entry behind Study in this tab's history. The router drops both once the solution changes.
 */
export function studyRouteFor(d: Pick<DecisionRecord, 'solKey' | 'tokens' | 'rowKey'>, hand?: string | null, session?: PracticeSessionRef | null): Route | null {
  const sol = parseSolutionKey(d.solKey);
  if (!sol) return null;
  const q: Extract<Route, { area: 'study' }>['q'] = { line: d.tokens, tab: 'strategy', view: 's', mode: null, scale: null, from: 'practice' };
  if (session) q.session = { drill: session.drill, seed: session.seed };
  if (d.rowKey) q.pinnedRow = d.rowKey;
  if (hand) q.pinnedHand = hand;
  return { area: 'study', sol, q };
}

/** Worst 3 (largest EV loss, then lowest score) and Best 3 graded decisions. */
export function rankDecisions(ds: DecisionRecord[]): { worst: DecisionRecord[]; best: DecisionRecord[] } {
  const graded = ds.filter((d) => d.grade != null && d.score != null && d.unscored == null);
  const byWorst = [...graded].sort((a, b) => (b.lossBb ?? 0) - (a.lossBb ?? 0) || (a.score ?? 0) - (b.score ?? 0));
  const byBest = [...graded].sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || (a.lossBb ?? 0) - (b.lossBb ?? 0));
  return { worst: byWorst.filter((d) => (d.score ?? 100) < 100).slice(0, 3), best: byBest.filter((d) => (d.score ?? 0) > 0).slice(0, 3) };
}

const drillShape = (d: Drill) => JSON.stringify([d.sol, d.start, d.hero, d.hands, d.mode, d.villainFilter ?? null]);

/**
 * A route-safe reference to a session's drill: the Mistakes deck, a stored id, a preset ref (`preset:<id>@<game>`,
 * pack variants included) when the drill is an unchanged built-in, else the encoded drill.
 */
export function drillRefOf(d: Drill): string {
  if (d.id === 'mistakes') return 'mistakes';
  if (getDrill(d.id)) return d.id;
  if (d.builtIn && d.id.startsWith(PRESET_PREFIX)) {
    const want = drillShape(d);
    const base = `${d.id}@${d.sol.game}`;
    const packs = packsFor(d.sol.game, { huFull: true, huPre: true, td: true });
    for (const ref of [base, ...[...packs.hu, ...packs.td].map((l) => l.ref)]) {
      const r = resolveDrillRef(ref, d.sol.game);
      if (r && drillShape(r) === want) return ref;
    }
  }
  return encodeDrill(d);
}

export function sessionsOf(drill: Drill, sessions: SessionRecord[]): SessionRecord[] {
  return sessions.filter((x) => x.drill.id === drill.id).sort((a, b) => a.startedAt - b.startedAt);
}

export function duplicateDrill(d: Drill): Drill {
  const now = Date.now();
  const { builtIn: _b, ...rest } = d;
  void _b;
  return { ...rest, id: newDrillId(d.name), name: `${d.name} (copy)`, tags: d.tags.filter((t) => t !== 'preset'), createdAt: now, updatedAt: now };
}

/** "−0.42 bb (7.6% pot)" or, for frequency-graded decisions, "freq diff 99%" (empty when there is no loss). */
export function decisionLoss(d: DecisionRecord): string {
  const l = lossText(d.lossBb, d.lossPct);
  if (l) return l;
  return d.freqDiff != null && d.freqDiff >= 0.005 ? `freq diff ${Math.round(d.freqDiff * 100)}%` : '';
}
