// Synthesized fixed-limit action wording (SPEC §4.4.2, D27): the data's labels carry cumulative amounts and a meaningless
// "(x% pot)" suffix, so TD labels are built from the action kind and the betting on the current street. Pure module.
// Owner: WP0b. Amounts are street-relative bb (1 small bet = 1 bb here, so the 'sb' unit changes the label suffix only).

export interface FlLabelCtx { street: 'pre' | 'bet1' | 'bet2' | 'bet3'; betsOnStreet: number; unitBb: number; toCallBb: number | null; isSbRoot: boolean; unit: 'bb' | 'sb' }

const amt = (x: number, unit: 'bb' | 'sb') => {
  const v = Number(x.toFixed(2));
  return unit === 'sb' ? `${v} SB` : `${v}`;
};

/** Synthesized fixed-limit wording (D27): Check / Bet 1 / Call 1 / Complete / Raise to 2 / 3-bet to 3 / Cap 4 / Pat / Draw k. */
export function flActionLabel(kind: string, ctx: FlLabelCtx): { label: string; short: string } {
  const k = kind.toLowerCase();
  switch (k) {
    case 'fold': return { label: 'Fold', short: 'F' };
    case 'check': return { label: 'Check', short: 'X' };
    case 'bet': return { label: `Bet ${amt(ctx.unitBb, ctx.unit)}`, short: 'B' };
    case 'call':
    case 'complete':
      if (ctx.isSbRoot) return { label: 'Complete', short: 'C' };
      return { label: ctx.toCallBb != null && ctx.toCallBb > 0 ? `Call ${amt(ctx.toCallBb, ctx.unit)}` : 'Call', short: 'C' };
    case 'raise': {
      const nth = ctx.betsOnStreet + 1; // the bet this raise makes (pre-draw: the blind is the first bet)
      const to = nth * ctx.unitBb;
      if (nth <= 2) return { label: `Raise to ${amt(to, ctx.unit)}`, short: 'R' };
      if (nth === 3) return { label: `3-bet to ${amt(to, ctx.unit)}`, short: '3B' };
      return { label: `Cap ${amt(to, ctx.unit)}`, short: 'CAP' };
    }
    case 'pat': return { label: 'Pat', short: 'Pat' };
    default: {
      const d = /^(?:draw|d)(\d)$/.exec(k);
      if (d) return Number(d[1]) === 0 ? { label: 'Pat', short: 'Pat' } : { label: `Draw ${d[1]}`, short: `D${d[1]}` };
      return { label: kind, short: kind.slice(0, 3).toUpperCase() };
    }
  }
}

/** Re-expresses a synthesized bb label in small bets ("Bet 2" → "Bet 2 SB"; prefs.flUnit = 'sb'). */
export function flLabelInUnit(label: string, unit: 'bb' | 'sb'): string {
  if (unit === 'bb') return label;
  return /\d$/.test(label) ? `${label} SB` : label;
}

/**
 * Bet unit per street (§4.4.2): 1 bb pre-draw and after draw 1, 2 bb after draws 2 and 3. A draw street takes the unit of
 * the betting round it leads into (draw1 → 1, draw2 / draw3 → 2).
 */
export function flUnitOf(street: string): number { return street === 'bet2' || street === 'bet3' || street === 'draw2' || street === 'draw3' ? 2 : 1; }
