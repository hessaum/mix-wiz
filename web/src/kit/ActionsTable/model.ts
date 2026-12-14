// Pure helpers of the Actions table (review fixes: secondary % pot in bb mode; pruned rows explained once, never
// inline, so the action label and the numeric columns are never squeezed).
import type { ActionView } from '@contracts';

/** Secondary size text next to an NL bet label in bb mode ("Bet to 10.8" + "150%"), so every surface agrees. */
export function actionSubText(a: Pick<ActionView, 'family' | 'potPct'>, unit: 'bb' | 'pot' | 'sb'): string | null {
  if (unit !== 'bb' || a.potPct == null || a.family === 'draw') return null;
  return `${Math.round(a.potPct)}%`;
}

/** Tooltip of the ⌀ marker and the footer legend shown once when a node has pruned actions. */
export const PRUNED_TITLE = 'Line continues — not exported: reach below the exporter threshold. The strategy and EV shown here stay valid; the line goes on in the solver but its subtree was not exported (not a hand end).';
export const PRUNED_LEGEND = 'line continues — not exported (reach below the exporter threshold; strategy here stays valid)';
