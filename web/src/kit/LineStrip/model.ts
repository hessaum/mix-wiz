// Pure model of the line strips (SPEC §2.4): columns per decision node on the path plus the current node, grouped by
// street (§4.4.2 street rule; `phase` is never read), compact action labels and child-state texts. Relative imports
// only, so `node --test` runs it. Owner: WP2.
import type { Family } from '../../contracts/ids.ts';
import type { ActionView, ChildState, NodeView, PathStep, Street } from '../../contracts/node.ts';
import { STREET_LABEL, fmtBb } from '../../domain/units.ts';
import { mwPrunedReason } from '../../domain/games.ts';

export { mwPrunedReason };

export interface StripCol {
  /** Column index = step index on the path (the current node has index path.length). */
  idx: number;
  node: NodeView;
  /** Display index of the action taken at this step; null for the current node. */
  chosen: number | null;
  isCurrent: boolean;
}

export interface StripGroup { street: Street; label: string; cols: StripCol[]; drawSummary: string | null }

/** Columns of the strip: one per path step (decision node) plus the current node. Missing nodes are skipped. */
export function buildColumns(path: readonly PathStep[], current: NodeView, nodeOf: (id: string) => NodeView | null): StripCol[] {
  const cols: StripCol[] = [];
  path.forEach((st, i) => {
    const node = nodeOf(st.nodeId);
    if (node) cols.push({ idx: i, node, chosen: st.actionIdx, isCurrent: false });
  });
  cols.push({ idx: path.length, node: current, chosen: null, isCurrent: true });
  return cols;
}

const DRAW_SHORT = ['Pat', 'D1', 'D2', 'D3'];

/** Draw count of a draw action (Pat = 0). */
export function drawCount(a: ActionView): number | null {
  if (a.family !== 'draw') return null;
  return Math.max(0, Math.min(3, Math.round(a.level)));
}

/** Street groups in path order. Draw groups carry "BB D2 · LP ?" once counts are known (§2.4.1). */
export function groupByStreet(cols: readonly StripCol[], family: Family): StripGroup[] {
  const out: StripGroup[] = [];
  for (const c of cols) {
    const street = c.node.kind === 'terminal' ? (out[out.length - 1]?.street ?? c.node.street) : c.node.street;
    const last = out[out.length - 1];
    if (last && last.street === street) last.cols.push(c);
    else out.push({ street, label: STREET_LABEL[family][street], cols: [c], drawSummary: null });
  }
  for (const g of out) {
    if (!g.street.startsWith('draw')) continue;
    const parts = g.cols.filter((c) => c.node.kind === 'draw').map((c) => {
      const who = c.node.actor?.label ?? '?';
      if (c.chosen == null) return `${who} ?`;
      const a = c.node.actions[c.chosen];
      const k = a ? drawCount(a) : null;
      return `${who} ${k == null ? '?' : DRAW_SHORT[k]}`;
    });
    g.drawSummary = parts.length ? parts.join(' · ') : null;
  }
  return out;
}

/**
 * Compact label for a strip row: draws "Pat" / "D2"; NL bets "Bet 75%" (the bb size goes to the tooltip); preflop
 * sizes "Open 2.5", "3-bet 8.5"; otherwise the adapter's label (TD labels are already synthesized FL wording).
 */
export function stripLabel(a: ActionView): string {
  if (a.family === 'draw') return a.short || DRAW_SHORT[drawCount(a) ?? 0];
  const m = /^(\S+)[^(]*\((\d+(?:\.\d+)?)% pot\)/.exec(a.label);
  if (m) return `${m[1]} ${m[2]}%`;
  return a.label;
}

/** Tooltip of a strip row: full label, size and the child state explanation (`street`: of the node holding the action). */
export function actionTitle(a: ActionView, family: Family, street?: Street | null): string {
  const bits = [a.label];
  if (a.sizeBb != null && a.family !== 'draw' && !a.label.includes(fmtBb(a.sizeBb))) bits.push(`to ${fmtBb(a.sizeBb)}bb`);
  const st = childStateText(a.child.state, family, street, a.child.continues);
  if (st) bits.push(st);
  return bits.join(' · ');
}

/**
 * Explanation of a child state (§2.4.1 table, §5.4). Empty for ordinary nodes. A pruned line continues in the solver (never
 * a hand end); `continues` ('draw': the action closes the betting and the pot goes on to the draw) refines the mw copy.
 */
export function childStateText(state: ChildState, family: Family, street?: Street | null, continues?: 'draw' | null): string {
  switch (state) {
    case 'pruned':
      return family === 'mw'
        ? `${mwPrunedReason(street, continues)}; strategy in the parent stays valid`
        : 'Pruned: reach below 0.4%; strategy shown in parent only';
    case 'closed':
      return family === 'mw' ? '→ to the draw (all-in draw-equity leaf)' : 'Line closed in this source (not continued in this file)';
    case 'terminal': return family === 'mw' ? 'Hand over' : 'Ends the hand';
    case 'empty': return 'No class continues here in equilibrium (off-path line)';
    default: return '';
  }
}

/** Toast for a click on a non-navigable child (§2.12). Null when the child can be entered. */
export function blockedChildToast(state: ChildState, family: Family, street?: Street | null, continues?: 'draw' | null): string | null {
  if (state === 'pruned') {
    return family === 'mw'
      ? `${mwPrunedReason(street, continues)}; the strategy in the parent stays valid`
      : 'Pruned: reach below 0.4%; strategy shown in parent only';
  }
  return null;
}

/** "45.7" (one decimal, no %); "—" when undefined. */
export function fmtFreq(x: number | undefined | null): string {
  if (x == null || !Number.isFinite(x)) return '—';
  return (x * 100).toFixed(1);
}

/** Final-card text of a terminal node: "Hand over: LP folds" / "Showdown: pot 23.0". */
export function terminalText(prev: StripCol | undefined, current: NodeView): string {
  const reason = current.terminal?.reason ?? 'unknown';
  if (reason === 'fold') {
    const who = prev?.node.actor?.label ?? 'A player';
    return `Hand over: ${who} folds`;
  }
  if (reason === 'allin-leaf') return 'All-in: to the draw (equity leaf)';
  if (reason === 'showdown') return `Showdown: pot ${current.potBb != null ? current.potBb.toFixed(1) : '—'}`;
  return 'Hand over';
}

/** Chip text of a compact (xs) strip step: "LP Open", "BB Call", "BB D2", or "LP ?" for the current node. */
export function compactChip(c: StripCol): string {
  const who = c.node.actor?.label ?? '';
  if (c.isCurrent) return c.node.kind === 'terminal' ? 'End' : `${who} ?`;
  const a = c.chosen != null ? c.node.actions[c.chosen] : null;
  return `${who} ${a ? stripLabel(a) : '?'}`.trim();
}
