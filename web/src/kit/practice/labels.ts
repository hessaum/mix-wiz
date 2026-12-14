// Display labels for practice records (SPEC §3 "practice per-street stats use STREET_LABEL[family][street]"): row keys
// (class slugs, post tiers `m8`) through the class catalogue, streets through STREET_LABEL, unscored reasons through
// UNSCORED_REASONS. Records carry raw keys; nothing in the Practice UI prints them. Owner: WP5.
import type { DecisionRecord, Family, GameSlug, Street, Unscored } from '@contracts';
import { classLabel, gameLabel, STREET_LABEL, UNSCORED_REASONS } from '@domain';

const FAMILIES: readonly Family[] = ['hu', 'mw', 'rc', 'td'];

/** Family and game of a solution key ("hu:deuce:cash:100:full"). */
export function solParts(solKey: string): { family: Family; game: GameSlug } | null {
  const [family, game] = solKey.split(':');
  return FAMILIES.includes(family as Family) && game ? { family: family as Family, game: game as GameSlug } : null;
}

/** "Pat 9", "2-card draw (7/8)", "9-low" … (raw key only when the catalogue does not know it). */
export function rowText(game: GameSlug, rowKey: string | null | undefined): string {
  if (!rowKey) return '—';
  try { return classLabel(game, rowKey); } catch { return rowKey; }
}

/** "Pre-draw", "Draw", "Post-draw" (HU) · "Draw 1", "Bet 2" … (TD). */
export function streetText(family: Family, street: Street | string): string {
  const l = STREET_LABEL[family]?.[street as Street];
  if (l && l !== '—') return l;
  return STREET_LABEL.td[street as Street] ?? String(street);
}

/** "Draw · 2-card draw (7/8)" for a decision (street and the hero's class / tier at that node). */
export function decisionWhere(d: Pick<DecisionRecord, 'solKey' | 'street' | 'rowKey'>, withGame = false): string {
  const p = solParts(d.solKey);
  if (!p) return `${d.street}${d.rowKey ? ` · ${d.rowKey}` : ''}`;
  const parts = [streetText(p.family, d.street)];
  if (d.rowKey) parts.push(rowText(p.game, d.rowKey));
  return `${withGame ? `${gameLabel(p.game)} · ` : ''}${parts.join(' · ')}`;
}

/** "Retried 1, Skipped 2" from a reason → count map. */
export function unscoredSummary(u: Partial<Record<Unscored, number>>): string {
  return UNSCORED_REASONS.filter((r) => (u[r.id] ?? 0) > 0).map((r) => `${r.label} ${u[r.id]}`).join(', ');
}

/** "1 spot" / "3 spots". */
export function plural(n: number, one: string, many = `${one}s`): string { return `${n.toLocaleString('en')} ${n === 1 ? one : many}`; }
