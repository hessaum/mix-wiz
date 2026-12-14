// Display helpers shared by the Review kit (hands table, hand detail, leak report, paste / wizard). Owner: WP6.
import type { GameSlug, SolutionId } from '@contracts';
import type { DecisionRecord, HandRecord, Route } from '@contracts';
import { afterDraws, classLabel, classShort, dealtCards, FMT_LABEL, gameLabel, seatLabelOf, splitStreets, STREET_LABEL, decisionToken } from '@domain';

/** "2-7 HU 100", "2-7 6max 100", "A-5 HU MTT 30", "Badugi TD 100". */
export function solShort(sol: SolutionId): string {
  const fam = sol.family === 'mw' ? `${sol.seats ?? 6}max` : sol.family.toUpperCase();
  return `${gameLabel(sol.game)} ${fam} ${sol.fmt === 'mtt' ? 'MTT ' : ''}${sol.depth}`;
}

/** "2-7 · Heads-up · Cash 100bb · full tree". */
export function solLong(sol: SolutionId): string {
  const fam = sol.family === 'mw' ? `${sol.seats ?? 6}-max` : sol.family === 'hu' ? 'Heads-up' : sol.family === 'rc' ? 'Real-card HU' : 'Triple Draw';
  const src = sol.family === 'hu' ? (sol.src === 'pre' ? ' · RangeFile' : ' · full tree') : '';
  return `${gameLabel(sol.game)} · ${fam} · ${FMT_LABEL[sol.fmt]} ${sol.depth}bb${src}`;
}

export function seatOf(h: Pick<HandRecord, 'sol' | 'heroSeat'>): string { return seatLabelOf(h.sol, h.heroSeat); }

export function rowShort(game: GameSlug, rowKey: string): string {
  if (!rowKey) return '—';
  try { return classShort(game, rowKey); } catch { return rowKey; }
}

export function rowLong(game: GameSlug, rowKey: string): string {
  if (!rowKey) return 'unknown';
  try { return classLabel(game, rowKey); } catch { return rowKey; }
}

/** Final post-draw tier of the hero (last post-space decision row), or null. */
export function finalTier(h: HandRecord): string | null {
  for (let i = h.decisions.length - 1; i >= 0; i--) if (/^m\d+$/.test(h.decisions[i].rowKey)) return h.decisions[i].rowKey;
  return null;
}

/** The hero's final hand (HandRecord.heroCards holds the hand after every recorded draw). */
export function finalCards(h: HandRecord): string[] | null {
  return h.heroCards ? [...h.heroCards] : null;
}

/** The dealt hand. */
export function startCards(h: HandRecord): string[] | null {
  return h.heroCards ? dealtCards(h.heroCards, h.draws) : null;
}

/** Cards held at a decision (before its draw when it is a draw decision). */
export function cardsAtDecision(h: HandRecord, d: DecisionRecord): string[] | null {
  if (!h.heroCards) return null;
  const drawsBefore = splitStreets(d.tokens).filter((s) => s[0] === 'p' || /^d[123]$/.test(s[0])).length;
  const upTo = d.decisionType === 'draw' ? drawsBefore - (isMidDraw(d) ? 1 : 0) : drawsBefore;
  return afterDraws(dealtCards(h.heroCards, h.draws), h.draws, upTo);
}

function isMidDraw(d: DecisionRecord): boolean {
  const last = d.tokens[d.tokens.length - 1];
  return last != null && (last === 'p' || /^d[123]$/.test(last));
}

/** "D1" / "Pat" per round. */
export function drawWord(n: number): string { return n === 0 ? 'Pat' : `D${n}`; }

/** Hero draws › … / villain draws, e.g. "D2 / Pat"; "—" when no draw happened. */
export function drawsText(h: HandRecord): string {
  const hero = h.draws.length > 0 ? [...h.draws].sort((a, b) => a.round - b.round).map((d) => drawWord(d.discarded.length))
    : h.decisions.filter((d) => d.decisionType === 'draw').map((d) => (d.chosen === 'pat' ? 'Pat' : d.chosen.toUpperCase()));
  const vill = h.villains[0]?.drawCounts ?? [];
  if (hero.length === 0 && vill.length === 0) return '—';
  return `${hero.length ? hero.join(' › ') : '—'} / ${vill.length ? vill.map(drawWord).join(' › ') : '—'}`;
}

export function signedBb(x: number | null | undefined, dp = 2): string {
  if (x == null || !Number.isFinite(x)) return '—';
  const v = Math.abs(x) < 0.5 * 10 ** -dp ? 0 : x;
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(dp)}`;
}

export function pct(x: number | null | undefined, dp = 1): string {
  if (x == null || !Number.isFinite(x)) return '—';
  return `${(x * 100).toFixed(dp)}%`;
}

export function fmtTime(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function fmtDay(ms: number): string {
  const d = new Date(ms);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
}
export function fmtDateTime(ms: number): string { return `${fmtDay(ms)} ${fmtTime(ms)}`; }

export function streetName(h: Pick<HandRecord, 'sol'>, street: DecisionRecord['street']): string {
  return STREET_LABEL[h.sol.family][street] ?? street;
}

/** The chosen action's token (for line displays). */
export function chosenToken(d: DecisionRecord): string { return decisionToken(d); }

/** Study deep link of a decision: the node, the hero's row pinned, the hand pinned (§2.10.1). */
export function studyRouteOf(h: HandRecord, d: DecisionRecord): Route {
  const cards = cardsAtDecision(h, d);
  return {
    area: 'study', sol: h.sol,
    q: { line: [...d.tokens], tab: 'strategy', view: 's', mode: null, scale: null, ...(d.rowKey ? { pinnedRow: d.rowKey } : {}), ...(cards && cards.length === 5 ? { pinnedHand: cards.join('') } : {}) },
  };
}

/** Download helper (JSON export). */
export function downloadJson(name: string, data: string): void {
  const blob = new Blob([data], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
