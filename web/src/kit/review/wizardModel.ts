// Review › Wizard state (SPEC §2.10.3) and its URL form, plus the hero's class / tier derivation. Pure. Owner: WP6.
// URL params (route `#/review/new?tab=wizard&…`): sol=<key> seat=<LP|BB|…> cards=9s7d5c4h2c cls=<class> line=r-c-d2-p
// dr=<discarded>><drawn>;… (one per hero draw round, e.g. `Kc>2c;`), tiers=m3,m5 (post tier overrides), src=paste.
import type { GameSlug, HandRecord, NodeView, SolutionId } from '@contracts';
import type { ParsedHandText } from '@domain';
import { classifyFirstGuess, dealtCards, DEFAULT_SOLUTION, handSize, isDrawToken, normalizeToken, parseSolutionKey, postTierFirstGuess, seatLabels, solutionKey } from '@domain';

export interface WizardDraw { discarded: string[]; drawn: string[] }

export interface WizardValue {
  sol: SolutionId;
  seat: number;
  /** Hero's starting cards ([] = class-level entry). */
  cards: string[];
  /** Class override (no cards, or a game without a JS classifier). */
  cls: string | null;
  line: string[];
  /** Hero's draw rounds in order (kept cards = cards − discarded). */
  draws: WizardDraw[];
  /** Post tier overrides per hero draw round. */
  tiers: (string | null)[];
  src: 'manual' | 'paste';
}

export const EMPTY_WIZARD: WizardValue = { sol: DEFAULT_SOLUTION, seat: 0, cards: [], cls: null, line: [], draws: [], tiers: [], src: 'manual' };

const CARD_RE = /([2-9TJQKA][cdhs])/gi;
function cardsOf(s: string | undefined): string[] {
  if (!s) return [];
  return (s.match(CARD_RE) ?? []).map((c) => c[0].toUpperCase() + c[1].toLowerCase());
}

export function parseLineText(text: string): { tokens: string[]; bad: string | null } {
  const out: string[] = [];
  for (const raw of text.split(/[\s\-|,]+/)) {
    if (!raw) continue;
    const t = normalizeToken(raw);
    if (t == null) return { tokens: out, bad: raw };
    out.push(t);
  }
  return { tokens: out, bad: null };
}

export function wizardFromParams(p: Record<string, string>): WizardValue {
  let sol = DEFAULT_SOLUTION;
  try { if (p.sol) sol = parseSolutionKey(p.sol) ?? DEFAULT_SOLUTION; } catch { sol = DEFAULT_SOLUTION; }
  const labels = seatLabels(sol);
  const si = p.seat ? labels.findIndex((l) => l.toUpperCase() === p.seat.toUpperCase()) : -1;
  const draws = (p.dr ?? '').split(';').filter((x) => x.length > 0).map((x) => {
    const [d, n] = x.split('>');
    return { discarded: cardsOf(d), drawn: cardsOf(n) };
  });
  return {
    sol,
    seat: si >= 0 ? si : 0,
    cards: cardsOf(p.cards),
    cls: p.cls || null,
    line: p.line ? parseLineText(p.line).tokens : [],
    draws,
    tiers: (p.tiers ?? '').split(',').filter((x) => x !== '').map((x) => (x === '-' ? null : x)),
    src: p.src === 'paste' ? 'paste' : 'manual',
  };
}

export function wizardToParams(v: WizardValue): Record<string, string> {
  const out: Record<string, string> = { tab: 'wizard', sol: solutionKey(v.sol), seat: seatLabels(v.sol)[v.seat] ?? String(v.seat) };
  if (v.cards.length) out.cards = v.cards.join('');
  if (v.cls) out.cls = v.cls;
  if (v.line.length) out.line = v.line.join('-');
  if (v.draws.length) out.dr = v.draws.map((d) => `${d.discarded.join('')}>${d.drawn.join('')}`).join(';');
  if (v.tiers.some((t) => t)) out.tiers = v.tiers.map((t) => t ?? '-').join(',');
  if (v.src === 'paste') out.src = 'paste';
  return out;
}

/** Indices (into `line`) of the hero's draw tokens, from the placed nodes (`nodes[i]` is the node where token i acts). */
export function heroDrawSteps(nodes: readonly NodeView[], line: readonly string[], seat: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < Math.min(nodes.length, line.length); i++) {
    if (nodes[i].kind === 'draw' && nodes[i].actor?.seat === seat && isDrawToken(line[i])) out.push(i);
  }
  return out;
}

export function drawCountOf(tok: string): number { return tok === 'p' ? 0 : Number(tok.slice(1)); }

export function heroClassOf(game: GameSlug, v: WizardValue): string | null {
  if (v.cls) return v.cls;
  if (v.cards.length !== handSize(game)) return null;
  try { return classifyFirstGuess(game, v.cards); } catch { return null; }
}

/** Cards after the first k hero draws (null when a draw's drawn cards are missing). `tokens`: the hero's draw tokens. */
export function cardsAfter(v: WizardValue, k: number, tokens: readonly string[] = []): string[] | null {
  if (v.cards.length === 0) return null;
  let cards = [...v.cards];
  for (let i = 0; i < k; i++) {
    const d = v.draws[i] ?? (tokens[i] === 'p' ? { discarded: [], drawn: [] } : null);
    if (!d) return null;
    if (d.drawn.length !== d.discarded.length || (tokens[i] != null && d.discarded.length !== drawCountOf(tokens[i]))) return null;
    cards = [...cards.filter((c) => !d.discarded.includes(c)), ...d.drawn];
  }
  return cards;
}

/** Post tier of the hero after hero draw k (1-based); the override wins. */
export function heroTierAfter(game: GameSlug, v: WizardValue, k: number, tokens: readonly string[] = []): string | null {
  const o = v.tiers[k - 1];
  if (o) return o;
  const cards = cardsAfter(v, k, tokens);
  if (!cards || cards.length !== handSize(game)) return null;
  try {
    const i = postTierFirstGuess(game, cards);
    return i == null ? null : `m${i}`;
  } catch {
    return null;
  }
}

/** Problems of the hero's draw entries vs the line's draw counts (shown inline, not blocking). */
export function drawIssues(v: WizardValue, heroDraws: readonly string[]): string[] {
  const out: string[] = [];
  heroDraws.forEach((tok, k) => {
    const n = drawCountOf(tok);
    const d = v.draws[k];
    if (!d || v.cards.length === 0) return;
    if (d.discarded.length !== n) out.push(`Draw ${k + 1}: you marked ${d.discarded.length} discard${d.discarded.length === 1 ? '' : 's'} for ${tok === 'p' ? 'Pat' : `Draw ${n}`}`);
    else if (d.drawn.length > 0 && d.drawn.length !== n) out.push(`Draw ${k + 1}: ${d.drawn.length} drawn card${d.drawn.length === 1 ? '' : 's'} for ${n} discard${n === 1 ? '' : 's'}`);
  });
  return out;
}

/** HandRecord.draws of the hero (rounds numbered by the line's draw rounds). */
export function recordDraws(v: WizardValue, heroDrawIdx: readonly number[], line: readonly string[]): HandRecord['draws'] {
  const out: HandRecord['draws'] = [];
  heroDrawIdx.forEach((i, k) => {
    let round = 0;
    for (let j = 0; j <= i; j++) if (isDrawToken(line[j]) && (j === 0 || !isDrawToken(line[j - 1]))) round++;
    const d = v.draws[k];
    const n = drawCountOf(line[i]);
    if (d && d.discarded.length === n) out.push({ round, discarded: [...d.discarded], drawn: [...d.drawn] });
    else if (n === 0) out.push({ round, discarded: [], drawn: [] });
  });
  return out;
}

/** Wizard steps 1–4 pre-filled from one pasted hand (the user confirms, then Analyze). */
export function parsedToWizard(p: ParsedHandText): WizardValue | null {
  const h = p.hand;
  if (!p.ok || !h || !h.sol || h.heroSeat == null || !p.line) return null;
  const heroDrawSteps = (p.steps ?? []).filter((s) => s.isHero && isDrawToken(s.token));
  const draws: WizardDraw[] = heroDrawSteps.map((s) => ({ discarded: s.discarded ?? [], drawn: s.drawn ?? [] }));
  const tiers: (string | null)[] = [];
  for (const st of p.steps ?? []) {
    if (!st.isHero || !st.tier) continue;
    const done = [...st.prefix, st.token].filter((t, i, a) => isDrawToken(t) && (i === 0 || !isDrawToken(a[i - 1]))).length - (isDrawToken(st.token) ? 1 : 0);
    if (done >= 1) { while (tiers.length < done) tiers.push(null); tiers[done - 1] = st.tier; }
  }
  const cards = h.heroCards ? dealtCards(h.heroCards, h.draws ?? []) : [];
  return {
    sol: h.sol, seat: h.heroSeat, cards, cls: cards.length ? null : (h.heroClassStart || null), line: [...p.line], draws, tiers, src: 'paste',
  };
}
