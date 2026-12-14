// TableState for the PokerTable from the engine's HandState (SPEC §2.9.4), the displayed hero options (Simple /
// Grouped groups as pseudo actions), pot / to-call, draw notes, and feedback detail texts. Pure.
import type { ActionView, NodeView, Street } from '../../../contracts/node.ts';
import type { DecisionRecord } from '../../../contracts/practice.ts';
import type { TableSeat, TableState } from '../../../contracts/ui.ts';
import { groupActions } from '../../../domain/grading.ts';
import { fmtPlusMinus, orderActions } from '../../../domain/units.ts';
import { blockerRegion, blockerTier } from '../../../domain/cards.ts';
import { ranksLabel, sortForDisplay, SUIT_GLYPH } from './cards.ts';
import { isDecision, rowAt } from './sim.ts';
import { keptText } from './hand.ts';
import { heuristicNote } from './notes.ts';
import type { DiscardCheck, EngineEnv, HandState } from './types.ts';

/** Hero options in display order; Simple / Grouped show group buttons (key = group key, label = group label). */
export function displayActions(node: NodeView, difficulty: 'simple' | 'grouped' | 'standard', drawInput: 'count' | 'cards'): ActionView[] {
  const ordered = orderActions([...node.actions]);
  if (difficulty === 'standard') return ordered;
  if (node.kind === 'draw' && drawInput === 'cards') return ordered; // cards mode: the discard count is the choice
  const groups = groupActions(node.actions, difficulty);
  return groups.map((g) => {
    const first = node.actions[g.members[0]];
    return { ...first, key: g.key, label: g.label, short: g.label, child: first.child };
  });
}

const TD_DRAWS_LEFT: Partial<Record<Street, number>> = { pre: 3, draw1: 3, bet1: 2, draw2: 2, bet2: 1, draw3: 1, bet3: 0 };

/** "draws left 1" / TD "Bet 2 · 1 SB · raises left 2/3". */
export function potNote(env: EngineEnv, node: NodeView | null): string | undefined {
  if (!node) return undefined;
  if (env.family === 'td') {
    const parts: string[] = [];
    const left = TD_DRAWS_LEFT[node.street];
    if (left != null) parts.push(`draws left ${left}`);
    if (node.kind !== 'draw' && node.betUnitBb != null) parts.push(`${node.street === 'pre' ? 'Pre' : `Bet ${Number(node.street.slice(3)) + 1}`} · ${node.betUnitBb <= 1 ? '1 SB' : '1 big bet'} (${node.betUnitBb} bb)`);
    if (node.raisesLeft != null) parts.push(`raises left ${node.raisesLeft}/3`);
    return parts.join(' · ') || undefined;
  }
  if (env.family === 'mw') return undefined;
  return node.street === 'pre' || node.street === 'draw1' ? 'draws left 1' : 'draws left 0';
}

export interface ViewOpts { discards: boolean[]; paused: boolean; showClassLabel: boolean }

export function tableState(env: EngineEnv, st: HandState, o: ViewOpts): TableState {
  const node = env.adapter.node(st.nodeId);
  const pre = env.adapter.rowsFor('pre');
  const post = env.adapter.rowsFor('post');
  const actor = node?.actor?.seat ?? null;
  const depth = env.adapter.seats[st.heroSeat]?.stackBb ?? st.depth;
  const seats: TableSeat[] = st.seats.map((s) => {
    const info = env.adapter.seats[s.seat];
    const isHero = s.seat === st.heroSeat;
    let classLabel: string | undefined;
    if (isHero && o.showClassLabel) classLabel = s.postRow != null && s.draws.length ? post[s.postRow]?.label : s.preRow != null ? pre[s.preRow]?.label : undefined;
    return {
      idx: s.seat, label: info?.label ?? `S${s.seat}`, stackBb: Math.max(0, (info?.stackBb ?? depth) - s.invested), investedBb: s.invested,
      isHero, folded: s.folded, allIn: (info?.stackBb ?? depth) - s.invested <= 1e-9, toAct: st.status === 'hero' && actor === s.seat,
      cards: isHero ? st.heroCards : null, classLabel, drawCounts: [...s.draws], lastAction: s.lastAction,
    };
  });
  const hero = st.seats[st.heroSeat];
  const maxInv = Math.max(...st.seats.filter((s) => !s.folded).map((s) => s.invested));
  const owed = Math.max(0, maxInv - hero.invested);
  // a stored toCallBb of 0 with a Call / Limp on offer is the unopened-pot convention of some adapters (hu/pre root:
  // LP limps for 1 bb); the table HUD wants the real price, so fall back to the investment gap there
  const pricedPassive = node?.actions.some((a) => a.key === 'call' || a.key === 'limp') ?? false;
  const toCall = node && node.kind !== 'draw'
    ? (node.toCallBb == null || (node.toCallBb <= 1e-9 && pricedPassive) ? owed : node.toCallBb)
    : node?.toCallBb ?? 0;
  const decision = isDecision(node) && st.status === 'hero';
  const phase: TableState['phase'] = st.status === 'ended' ? 'done' : o.paused ? 'feedback' : node?.kind === 'draw' ? 'draw' : 'bet';
  return {
    seats, pot: st.pot, toCall: decision ? toCall : null,
    line: st.line.map((l) => ({ seat: l.seat, label: l.label, street: l.street })),
    heroCards: st.heroCards, discards: st.heroCards ? st.heroCards.map((_c, i) => o.discards[i] ?? false) : [],
    actions: decision && node ? displayActions(node, st.drill.mode.difficulty, st.drill.mode.drawInput) : [],
    phase, street: node?.street ?? st.startStreet, drawInput: st.drill.mode.drawInput, classLevel: st.cardsKind !== 'real',
  };
}

/** Hero strategy (σ) per display action for the hints / reveal (null when the row is unknown). */
export function heroMixFor(env: EngineEnv, st: HandState, shown: ActionView[]): (number | null)[] | null {
  const node = env.adapter.node(st.nodeId);
  if (!node) return null;
  const row = rowAt(node, st.seats[st.heroSeat]);
  if (row == null) return null;
  const sig = node.strategy[row] ?? [];
  const groups = groupActions(node.actions, st.drill.mode.difficulty);
  return shown.map((a) => {
    const direct = node.actions.findIndex((x) => x.key === a.key);
    if (direct >= 0) return sig[direct] ?? 0;
    const g = groups.find((x) => x.key === a.key);
    return g ? g.members.reduce((s, i) => s + (sig[i] ?? 0), 0) : null;
  });
}

/** §5.3 EV basis caption of the solution's family (null when it stores no per-class EV). */
export function evBasisText(env: Pick<EngineEnv, 'family' | 'adapter'>): string | null {
  if (env.adapter.capabilities.grading !== 'ev') return null;
  if (env.family === 'td') return 'net bb for the actor from the start of the hand (SB fold = −0.50).';
  return 'net bb for the actor from the start of the hand, vs the opponent’s range (LP root fold = 0; BB fold = −1.0 cash, −2.5 MTT).';
}

/** §5.4 texts used by Practice. */
export const HONEST = {
  tdIllustrative: 'Illustrative cards: Triple Draw practice plays at class level until card-exact bucketing is verified.',
  tdPostTiers: 'Post-draw tiers from the same game’s heads-up card model; TD bucketing equality not yet verified.',
  badugi: 'Class-level only: no 4-card hand classifier or examples ship with the data.',
  badugiPrior: 'No class priors ship for Badugi: classes are dealt uniformly.',
  huPreDraw: 'Single-raised pot only. LP’s draw is averaged over BB’s draw count.',
  fallback: 'Uniform fallback: this class never visited this node in training; not solver output.',
  latePat: 'Pat-only (late_draws = 1 abstraction)',
} as const;

export type HonestTag = { kind: 'model' | 'borrowed' | 'est'; text: string; caption?: string };

/**
 * Estimate tags that apply to a decision of this solution (§5.4): borrowed TD priors / tiers, Badugi, model tiers.
 * `cardsKind` is the hand's dealing: once TD deals real cards (verify-td passed, §2.9.3) the hero's class comes from
 * the cards and the post tier from the `.bin` classifier, so neither borrowed tag applies.
 */
export function honestTags(env: EngineEnv, d: Pick<DecisionRecord, 'street' | 'rowKey'> | null, cardsKind: HandState['cardsKind'] | null = null): HonestTag[] {
  const out: HonestTag[] = [];
  const post = d != null && /^m\d+$/.test(d.rowKey);
  if (env.family === 'td' && env.game !== 'badugi' && cardsKind !== 'real') {
    out.push({ kind: 'borrowed', text: 'Class priors borrowed from the heads-up deal distribution (same classes).', caption: 'class priors' });
    if (post) out.push({ kind: 'borrowed', text: HONEST.tdPostTiers, caption: 'post-draw tiers' });
  }
  if (env.game === 'badugi') out.push({ kind: 'est', text: HONEST.badugi, caption: 'class-level only' });
  return out;
}

/** One-line facts for a decision: hu/pre draw note, uniform fallback, real-card blocker tier. */
export function decisionFacts(env: EngineEnv, d: DecisionRecord, cards: string[] | null): string[] {
  const out: string[] = [];
  if (env.adapter.sol.family === 'hu' && env.adapter.sol.src === 'pre' && d.decisionType === 'draw') out.push(HONEST.huPreDraw);
  if (d.unscored === 'fallback') out.push(HONEST.fallback);
  if (env.family === 'rc' && cards && cards.length === 5) out.push(blockerText(env, cards));
  return out;
}

/** "Blocker tier 3 (cards in 2–7; 4 = 4+)". */
export function blockerText(env: Pick<EngineEnv, 'game'>, cards: readonly string[]): string {
  try { return `Blocker tier ${blockerTier(env.game, cards)} (cards in ${blockerRegion(env.game).label}; 4 = 4+)`; } catch { return 'Blocker tier unavailable'; }
}

/** Feedback detail strings for decision `i` of the hand. */
export function feedbackDetail(env: EngineEnv, st: HandState, i: number): {
  kept: string | null; note: string | null; discardCheck: string | null; rowLabel: string; clicked?: string; dist: number[] | null; played: string | null;
  evBasis: string | null; tags: HonestTag[]; facts: string[];
} {
  const d: DecisionRecord | undefined = st.decisions[i];
  if (!d) return { kept: null, note: null, discardCheck: null, rowLabel: '', dist: null, played: null, evBasis: null, tags: [], facts: [] };
  const info = st.decInfo[i];
  const node = env.adapter.node(d.nodeId);
  const rowLabel = node?.rows.find((r) => r.key === d.rowKey)?.label ?? d.rowKey;
  let note: string | null = null;
  if (d.close) {
    // keys since the close-key fix; records stored earlier hold labels, so fall back to a label match
    const find = (k: string) => d.options.find((o) => o.key === k) ?? d.options.find((o) => o.label === k);
    const a = find(d.close.a);
    const b = find(d.close.b);
    const fam = (k: string) => node?.actions.find((x) => x.key === k)?.family ?? 'passive';
    if (a && b) note = heuristicNote(env.game, d.decisionType, { key: a.key, family: fam(a.key) }, { key: b.key, family: fam(b.key) });
  }
  const draw = st.drawInfo[i];
  let discardCheck: string | null = null;
  if (draw?.check && draw.pick === 'user') {
    const c = draw.check;
    discardCheck = discardCheckText(c, env.game);
  }
  const freq = d.basis === 'freqInput' && info?.dist != null;
  return {
    kept: keptText(env, st, i), note, discardCheck, rowLabel, clicked: info?.clicked, dist: freq ? info?.dist ?? null : null, played: freq ? d.gradedAs : null,
    evBasis: evBasisText(env), tags: honestTags(env, d, st.cardsKind), facts: decisionFacts(env, d, info?.cards ?? null),
  };
}

/**
 * The ungraded Discard check line. When the best keep has the same ranks as the user's but other suits (flush /
 * suit-removal effects), the ranks alone would read "keep T-8" to a user who kept T-8, so both keeps print with suits.
 */
export function discardCheckText(c: DiscardCheck, game: EngineEnv['game']): string {
  const heur = c.source === 'heuristic' ? ' (heuristic ranking)' : '';
  const same = c.bestKeep.length === c.userKeep.length && c.bestKeep.every((x) => c.userKeep.includes(x));
  if (same) return `your keep ${ranksLabel(c.userKeep, game) || 'nothing'} is the best Draw ${c.k}${heur}`;
  const eq = c.userEq != null && c.bestEq != null;
  const sameRanks = c.bestKeep.length === c.userKeep.length && c.bestKeep.length > 0 && ranksLabel(c.bestKeep, game) === ranksLabel(c.userKeep, game);
  if (sameRanks) {
    // the difference is taken from the rounded figures so the three numbers on the line agree
    const [bp, up] = eq ? [Math.round((c.bestEq as number) * 1000) / 10, Math.round((c.userEq as number) * 1000) / 10] : [0, 0];
    const gain = eq ? ` · suit choice: ${fmtSigned(bp - up)}% equity (${bp.toFixed(1)}% vs yours ${up.toFixed(1)}%)` : '';
    return `same ranks, different suits: best D${c.k} keeps ${sortForDisplay(c.bestKeep, game).map(pretty).join(' ')}, you kept ${sortForDisplay(c.userKeep, game).map(pretty).join(' ')}${gain}${heur}`;
  }
  const throws = c.bestDiscard.length ? `throws ${c.bestDiscard.map(pretty).join(' ')}` : 'stands pat';
  return `best D${c.k} ${throws} (keep ${ranksLabel(c.bestKeep, game) || 'nothing'})${eq ? ` · equity ${((c.bestEq as number) * 100).toFixed(1)}% vs yours ${((c.userEq as number) * 100).toFixed(1)}%` : ''}${heur}`;
}

const fmtSigned = (x: number) => fmtPlusMinus(x, 1);

function pretty(c: string): string { return `${c[0]}${SUIT_GLYPH[c[1] as keyof typeof SUIT_GLYPH] ?? c[1]}`; }
