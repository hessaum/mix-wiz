// Study filter grammar and row filtering (SPEC §2.3.7 "Filters"). Pure module.
// Grammar (`f=`): `cls:pat8+pat9;xcls:draw3_plus;kind:draw;act:d1;mixed;close:0.1;keys:7.5;pat:7532x;patx;hideoff;fallback;within`
//   cls / xcls   include / exclude class chips (Alt-click excludes)
//   kind         made | draw | trash (several joined by +)
//   act          action keys (several joined by +)
//   mixed        only rows with ≥ 2 actions ≥ 5%
//   close:<bb>   EV families: top-two in-support EV gap < x bb
//   keys:<r.r>   key cards (ranks, `.`-separated; T J Q K A for 10…14)
//   pat:<dsl>    hand pattern (domain/handDsl.ts); `patx` switches it to Exclude
//   hideoff / showoff   explicit Hide off-path (absent = default: on when > 50% of rows are off)
//   fallback     show multiway uniform-fallback rows
//   within       bar scaling "Within class" (default "Share of range")
import type { FilterState, NodeView } from '@contracts';
import { rowEvFacts } from './model.ts';

/** The reading widgets' filter: the contract FilterState (which now carries the Pattern fields). */
export type ReadFilter = FilterState;

const RANKS = '23456789TJQKA';
export function rankChar(r: number): string { return RANKS[r - 2] ?? '?'; }
export function rankOf(ch: string): number | null {
  const c = ch.toUpperCase() === '1' ? 'A' : ch.toUpperCase();
  const i = RANKS.indexOf(c === '10' ? 'T' : c);
  return i < 0 ? null : i + 2;
}

export function parseFilter(s: string | null | undefined): ReadFilter {
  const f: ReadFilter = {};
  if (!s) return f;
  for (const part of s.split(';')) {
    if (!part) continue;
    const i = part.indexOf(':');
    const k = i < 0 ? part : part.slice(0, i);
    const v = i < 0 ? '' : part.slice(i + 1);
    const list = v.split('+').filter(Boolean);
    switch (k) {
      case 'cls': f.classes = list; break;
      case 'xcls': f.exclude = list; break;
      case 'kind': f.kind = list.filter((x): x is 'made' | 'draw' | 'trash' => x === 'made' || x === 'draw' || x === 'trash'); break;
      case 'act': f.actions = list; break;
      case 'mixed': f.mixedOnly = true; break;
      case 'close': { const x = Number(v); if (Number.isFinite(x) && x > 0) f.closeBb = x; break; }
      case 'keys': f.keyRanks = v.split('.').map((c) => rankOf(c)).filter((r): r is number => r != null); break;
      case 'pat': f.pattern = v; break;
      case 'patx': f.patternExclude = true; break;
      case 'hideoff': f.hideOff = true; break;
      case 'showoff': f.hideOff = false; break;
      case 'fallback': f.showFallback = true; break;
      case 'within': f.scaling = 'full'; break;
      default: break; // unknown tokens are dropped (forward compatible)
    }
  }
  return f;
}

export function serializeFilter(f: ReadFilter | null | undefined): string | undefined {
  if (!f) return undefined;
  const out: string[] = [];
  if (f.classes?.length) out.push(`cls:${f.classes.join('+')}`);
  if (f.exclude?.length) out.push(`xcls:${f.exclude.join('+')}`);
  if (f.kind?.length) out.push(`kind:${f.kind.join('+')}`);
  if (f.actions?.length) out.push(`act:${f.actions.join('+')}`);
  if (f.mixedOnly) out.push('mixed');
  if (f.closeBb != null && f.closeBb > 0) out.push(`close:${Number(f.closeBb.toFixed(3))}`);
  if (f.keyRanks?.length) out.push(`keys:${f.keyRanks.map(rankChar).join('.')}`);
  if (f.pattern) out.push(`pat:${f.pattern}`);
  if (f.pattern && f.patternExclude) out.push('patx');
  if (f.hideOff === true) out.push('hideoff');
  if (f.hideOff === false) out.push('showoff');
  if (f.showFallback) out.push('fallback');
  if (f.scaling === 'full') out.push('within');
  return out.length ? out.join(';') : undefined;
}

/** True when the filter narrows rows (hide/show and scaling toggles alone do not). */
export function isNarrowing(f: ReadFilter): boolean {
  return !!(f.classes?.length || f.exclude?.length || f.kind?.length || f.actions?.length || f.mixedOnly || f.closeBb || f.keyRanks?.length || f.pattern);
}

/** Hide off-path default: on when more than half of the rows are off (§2.3.7). */
export function hideOffDefault(node: Pick<NodeView, 'rowStatus'>): boolean {
  const n = node.rowStatus.filter((s) => s !== 'impossible').length;
  const off = node.rowStatus.filter((s) => s === 'off').length;
  return n > 0 && off / n > 0.5;
}
export function effectiveHideOff(f: ReadFilter, node: Pick<NodeView, 'rowStatus'>): boolean {
  return f.hideOff ?? hideOffDefault(node);
}

export interface FilterExtras {
  /** Per-class share of hands containing the key ranks (worker `keyRanks`), aligned with node.rows. */
  keyShare?: ArrayLike<number> | null;
  /** Per-class share of hands matching the pattern (worker `matchShare`), aligned with node.rows. */
  matchShare?: ArrayLike<number> | null;
}

/**
 * Passing weight per row in [0, 1]: 0 = filtered out; fractions come from Key cards / Pattern composition shares and
 * from the action filter (the share of the row taking the filtered actions).
 */
export function passWeights(node: NodeView, f: ReadFilter, extras: FilterExtras = {}): number[] {
  const actIdx = (f.actions ?? []).map((k) => node.actions.findIndex((a) => a.key === k)).filter((i) => i >= 0);
  return node.rows.map((r, i) => {
    if (node.rowStatus[i] !== 'on') return 0;
    if (f.classes?.length && !f.classes.includes(r.key)) return 0;
    if (f.exclude?.includes(r.key)) return 0;
    if (f.kind?.length && (!r.kind || !f.kind.includes(r.kind))) return 0;
    const row = node.strategy[i] ?? [];
    if (f.mixedOnly && row.filter((p) => p >= 0.05).length < 2) return 0;
    if (f.closeBb != null && f.closeBb > 0) {
      const facts = rowEvFacts(node, i);
      if (facts.top2Gap == null || facts.top2Gap >= f.closeBb) return 0;
    }
    let w = 1;
    if (actIdx.length) w *= actIdx.reduce((s, a) => s + (row[a] ?? 0), 0);
    if (f.keyRanks?.length && extras.keyShare) w *= Number(extras.keyShare[i]) || 0;
    if (f.pattern && extras.matchShare) {
      const m = Number(extras.matchShare[i]) || 0;
      w *= f.patternExclude ? 1 - m : m;
    }
    return Math.max(0, Math.min(1, w));
  });
}
