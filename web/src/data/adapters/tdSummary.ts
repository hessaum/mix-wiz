// Fixed-limit triple-draw pooled summary (SPEC §4.4.5, §2.14.4). Not a tree. Pure module (relative `.ts` imports).
// Owner: WP0b. `file.streets` is an ARRAY (14 entries, file order kept); legacy files are purified by the loader.
import type { GameSlug } from '../../contracts/ids.ts';
import type { ActionView, RowInfo } from '../../contracts/node.ts';
import { familyOfKind, levelOf } from '../../domain/units.ts';
import { classShort } from '../../domain/classes.ts';
import { postTierLabel } from '../../domain/postLabels.ts';
import type { TdSummaryFile } from '../loaders.ts';
import { preRows } from './common.ts';

export interface TdSummaryView { streets: { key: string; title: string; space: 'pre' | 'post'; actor: 'SB' | 'BB' | 'both'; facing: boolean; actions: ActionView[]; rows: RowInfo[]; strategy: number[][] }[]; omitted: { key: string; reason: string }[]; lateDraws: number; cap: number }

/** Street titles (§2.14.4). */
export function tdStreetTitle(key: string): string {
  if (key === 'preflop') return 'SB first action';
  if (key === 'preflop_bb') return 'BB vs complete';
  if (key === 'bet0_vs') return 'Facing a raise pre-draw';
  let m = /^draw(\d)_(oop|ip)$/.exec(key);
  if (m) return `${m[2] === 'oop' ? 'BB' : 'SB'} draw ${m[1]}`;
  m = /^bet(\d)_(oop|ip|vs)$/.exec(key);
  if (m) return `Bet round ${Number(m[1]) + 1} · ${m[2] === 'oop' ? 'BB' : m[2] === 'ip' ? 'SB' : 'facing a bet'}`;
  return key;
}

function actorOf(key: string): 'SB' | 'BB' | 'both' {
  if (key === 'preflop') return 'SB';
  if (key === 'preflop_bb') return 'BB';
  if (/_oop$/.test(key)) return 'BB';
  if (/_ip$/.test(key)) return 'SB';
  return 'both';
}

/** FL header wording for a bare summary action string (no amounts: a pooled street has no single bet size). */
export function tdSummaryActionLabel(action: string, streetKey: string): { key: string; label: string; short: string } {
  switch (action) {
    case 'fold': return { key: 'fold', label: 'Fold', short: 'F' };
    case 'call': return streetKey === 'preflop' ? { key: 'call', label: 'Complete', short: 'C' } : { key: 'call', label: 'Call', short: 'C' };
    case 'check': return { key: 'check', label: 'Check', short: 'X' };
    case 'bet': return { key: 'bet', label: 'Bet', short: 'B' };
    case 'raise': return { key: 'raise', label: 'Raise', short: 'R' };
    case 'pat': return { key: 'pat', label: 'Pat', short: 'Pat' };
    default: {
      const m = /^draw(\d)$/.exec(action);
      if (m) return { key: `d${m[1]}`, label: `Draw ${m[1]}`, short: `D${m[1]}` };
      return { key: action, label: action, short: action.slice(0, 3).toUpperCase() };
    }
  }
}

const TOKEN: Record<string, string> = { fold: 'f', call: 'c', check: 'x', bet: 'b', raise: 'r', pat: 'p' };

/** `streets` is an array (14 entries, file order kept) (§4.4.5). */
export function makeTdSummary(file: TdSummaryFile): TdSummaryView {
  const game = file.game as GameSlug;
  const pre = preRows(game, file.pre_classes ?? []);
  const streets = (Array.isArray(file.streets) ? file.streets : []).map((s) => {
    const space: 'pre' | 'post' = s.space === 'post' ? 'post' : 'pre';
    const rowKeys = space === 'pre'
      ? pre.map((r) => r.key).filter((k) => k in s.rows)
      : Object.keys(s.rows).map((k) => ({ k, m: Number(/m(\d+)/.exec(k)?.[1] ?? NaN) })).sort((a, b) => a.m - b.m).map((x) => x.k);
    const rows: RowInfo[] = space === 'pre'
      ? pre.filter((r) => r.key in s.rows)
      : rowKeys.map((k) => { const m = Number(/m(\d+)/.exec(k)?.[1] ?? 0); return { key: `m${m}`, label: postTierLabel(game, m), short: classShort(game, `m${m}`), space: 'post' as const }; });
    const draw = s.actions.every((a) => a === 'pat' || /^draw\d$/.test(a));
    const actions: ActionView[] = s.actions.map((a, srcIdx) => {
      const w = tdSummaryActionLabel(a, s.key);
      const kind = /^draw\d$/.test(a) || a === 'pat' ? 'draw' : a;
      const drawN = a === 'pat' ? 0 : Number(/^draw(\d)$/.exec(a)?.[1] ?? 0);
      const raisesOnStreet = a === 'raise' && /_vs$/.test(s.key) ? 1 : 0;
      return {
        key: w.key, token: TOKEN[a] ?? w.key, label: w.label, short: w.short, family: draw ? 'draw' : familyOfKind(a),
        level: levelOf({ kind, sizeBb: draw ? drawN : null, potPct: null }, { street: 'pre', raisesOnStreet }, 'td'),
        sizeBb: null, potPct: null, srcIdx, child: { state: 'closed', id: null },
      };
    });
    const strategy = rowKeys.map((k) => s.actions.map((a) => s.rows[k]?.[a] ?? 0));
    return { key: s.key, title: tdStreetTitle(s.key), space, actor: actorOf(s.key), facing: /_vs$/.test(s.key), actions, rows, strategy };
  });
  const lateDraws = typeof file.late_draws === 'number' ? file.late_draws : 1;
  const omitted: { key: string; reason: string }[] = [];
  if (lateDraws < 2) {
    for (const k of ['draw2', 'draw3']) omitted.push({ key: k, reason: `Draws 2 and 3 are pat-only in this abstraction (late_draws = ${lateDraws})` });
  }
  return { streets, omitted, lateDraws, cap: typeof file.cap === 'number' ? file.cap : 3 };
}
