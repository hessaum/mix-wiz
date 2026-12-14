// One practice hand (SPEC §2.9.3–§2.9.5): dealing, hero decisions with grading, villain responses, draws (count /
// cards input, card-model keep pick, Discard check), hand-end conditions (fold, showdown, closed, terminal, pruned,
// off-tree), forced late pats, timebank and skip. Immutable states so Rewind restores a snapshot. Pure.
import type { NodeView } from '../../../contracts/node.ts';
import type { DecisionRecord, Drill, HandRecord, Unscored } from '../../../contracts/practice.ts';
import type { SolutionId } from '../../../contracts/ids.ts';
import { hashSeed, sfc32 } from '../../../domain/rng.ts';
import { closeDecision, gradeDecision, groupActions, resolveGroup, type CloseOption } from '../../../domain/grading.ts';
import { rngRoll, rngTarget } from '../../../domain/rngMode.ts';
import { compileHandDsl, dslHandWeight, parseHandDsl, type DslWeightFn } from '../../../domain/handDsl.ts';
import { FULL_DECK, cardId, cardOf, heuristicKeep, parseHand, ranksLabel, shuffled } from './cards.ts';
import { keepForDraw } from '../../../domain/discard.ts';

/** The abstraction's keep rule for drawing exactly k (`Game::keep_given_draw`; what the card model assumes). */
export function modelKeep(game: HandState['drill']['sol']['game'], cards: string[], k: number): { keep: string[]; source: 'model' | 'heuristic' } {
  try {
    const keep = keepForDraw(game, cards.map(cardId), k).map(cardOf);
    if (keep.length === cards.length - k) return { keep, source: 'model' };
  } catch { /* game without a keep rule */ }
  return { keep: heuristicKeep(game, cards, k), source: 'heuristic' };
}
import {
  applyAction, cloneSeats, findStart, heroSeatOrder, isDecision, linePath, lineUnreachableReason, nodeSpace, policyWeights, rowAt, rowIsOn, sampleIndex,
  uniformOnRow, type SimCursor, type StartTarget,
} from './sim.ts';
import { DEUCE_PRE_BUCKET_TO_CLASS } from '../../../domain/lookup.ts';
import type { DiscardCheck, EngineEnv, HandState, HeroChoice, SeatSim } from './types.ts';

export type Spot = Extract<Drill['start'], { kind: 'spots' }>['spots'][number];

export interface BeginOpts { idx: number; sessionSeed: number; depth: number; spot?: Spot | null }
export type BeginResult = { ok: true; hand: HandState } | { ok: false; reason: string };

const r01 = (...parts: (number | string)[]) => sfc32(hashSeed(...parts))();

/** Deals hand `idx`: finds the start node, assigns classes, then real (or illustrative) hero cards. */
export async function beginHand(env: EngineEnv, drill: Drill, o: BeginOpts): Promise<BeginResult> {
  const handSeed = o.spot?.seed != null && drill.start.kind === 'spots' ? hashSeed(o.spot.seed, o.idx) : hashSeed(o.sessionSeed, o.idx);
  let target: StartTarget = { kind: 'forward' };
  let seatOrder: number[];
  if (drill.start.kind === 'line' || o.spot) {
    const tokens = o.spot ? o.spot.tokens : drill.start.kind === 'line' ? drill.start.tokens : [];
    const path = linePath(env, tokens);
    if (!path) return { ok: false, reason: `The line ${tokens.join('-') || '(root)'} does not resolve in this solution` };
    const endId = path.length ? env.adapter.node(path[path.length - 1].nodeId)?.actions[path[path.length - 1].actionIdx]?.child.id : env.adapter.rootId;
    const endNode = endId != null ? env.adapter.node(endId) : null;
    if (!isDecision(endNode)) return { ok: false, reason: 'The line ends where nobody acts' };
    const unreachable = lineUnreachableReason(env, path, false);
    if (unreachable) return { ok: false, reason: unreachable };
    seatOrder = [endNode.actor?.seat ?? 0];
    target = { kind: 'line', path, heroRowKey: o.spot?.rowKey };
  } else seatOrder = heroSeatOrder(env, drill, o.idx, handSeed);

  const rangeFn = rangeFilterFor(env, drill);
  if (rangeFn === RANGE_UNRESOLVED) return { ok: false, reason: 'The Hands › range filter names a saved Lab range that is not in the Lab library for this game (deleted, or saved for another game). Pick the range again or paste its text.' };
  const tries = rangeFn && env.realCards && env.deal ? 8 : 1;
  let found: ReturnType<typeof findStart> = null;
  let heroCards: string[] | null = null;
  let cardsKind: HandState['cardsKind'] = 'none';
  let heroSeat = seatOrder[0];
  // the alternation's seat first; when it cannot reach the start, the next seat of the pool (deterministic)
  for (const seat of seatOrder) {
    heroSeat = seat;
    for (let t = 0; t < tries; t++) {
      found = findStart(env, drill, heroSeat, target, t === 0 ? handSeed : hashSeed(handSeed, 'retry', t));
      if (!found) break;
      const dealt = await dealHero(env, found, heroSeat, handSeed, t, o.spot ?? null, rangeFn);
      heroCards = dealt.cards;
      cardsKind = dealt.kind;
      if (dealt.ok) break;
      if (t === tries - 1) return { ok: false, reason: 'No dealt hand matches the range filter at the eligible spots; widen the Hands filter' };
    }
    if (found) break;
  }
  if (!found) return { ok: false, reason: 'No eligible spot was reached in 6,000 simulated deals; widen the Situation or Hands filters' };
  const node = env.adapter.node(found.nodeId) as NodeView;
  const hero = found.seats[heroSeat];
  const preRows = env.adapter.rowsFor('pre');
  const postRows = env.adapter.rowsFor('post');

  const heroClassStart = hero.preRow != null ? preRows[hero.preRow]?.key ?? '' : hero.postRow != null ? postRows[hero.postRow]?.key ?? '' : '';
  return {
    ok: true,
    hand: {
      idx: o.idx, handSeed, solKey: env.solKey, heroSeat, path: found.path, nodeId: found.nodeId, seats: found.seats, pot: found.pot,
      line: found.line, heroCards, cardsKind, dead: [], heroDraws: [], heroClassStart, startStreet: node.street, decisions: [], drawInfo: {},
      decInfo: {}, superseded: [], heroActs: 0, status: 'hero', end: null, villainText: [], endNotes: [], unscoredExtra: [], depth: o.depth, drill,
    },
  };
}

const rangeCache = new Map<string, DslWeightFn | null>();
/** A saved Lab range reference (`$saved:<id>`) the env cannot resolve: such drills do not deal (never unfiltered). */
export const RANGE_UNRESOLVED = Symbol('range-unresolved');
export const SAVED_RANGE_PREFIX = '$saved:';
/**
 * The Hands › range text with a `$saved:<id>` reference replaced by the saved range's text (looked up through
 * `env.savedRange` at call time, so Lab edits apply to the next deal). RANGE_UNRESOLVED when the id is unknown, the
 * range belongs to another game, or it is itself a reference.
 */
export function resolveRangeText(env: Pick<EngineEnv, 'game' | 'savedRange'>, raw: string | undefined): string | null | typeof RANGE_UNRESOLVED {
  const text = raw?.trim();
  if (!text) return null;
  if (!text.startsWith(SAVED_RANGE_PREFIX)) return text;
  const body = env.savedRange?.(text.slice(SAVED_RANGE_PREFIX.length).trim(), env.game)?.trim();
  if (!body || body.startsWith(SAVED_RANGE_PREFIX)) return RANGE_UNRESOLVED;
  return body;
}
/** Compiled Hands › range filter (null when none or unparseable; RANGE_UNRESOLVED for an unresolvable saved range). */
export function rangeFilterFor(env: EngineEnv, drill: Drill): DslWeightFn | null | typeof RANGE_UNRESOLVED {
  const text = resolveRangeText(env, drill.hands.range);
  if (text === RANGE_UNRESOLVED || text == null) return text;
  const key = `${env.game}|${text}`;
  if (rangeCache.has(key)) return rangeCache.get(key) ?? null;
  const pre = env.adapter.rowsFor('pre');
  const p = parseHandDsl(text, env.game, { classes: pre.map((r) => ({ slug: r.key, label: r.label, short: r.short })) });
  let fn: DslWeightFn | null = null;
  if (p.ok) {
    const pri = env.adapter.priors();
    const sum = pri ? pri.reduce((a, b) => a + b, 0) : 0;
    try { fn = compileHandDsl(p.ast, { classShares: pri && sum ? pri.map((x) => x / sum) : null }); } catch { fn = null; }
  }
  rangeCache.set(key, fn);
  return fn;
}

async function dealHero(env: EngineEnv, found: NonNullable<ReturnType<typeof findStart>>, heroSeat: number, handSeed: number, t: number, spot: Spot | null, rangeFn: DslWeightFn | null): Promise<{ ok: boolean; cards: string[] | null; kind: HandState['cardsKind'] }> {
  const node = env.adapter.node(found.nodeId) as NodeView;
  const hero = found.seats[heroSeat];
  const space = nodeSpace(node);
  const preRows = env.adapter.rowsFor('pre');
  const given = spot?.hand ? parseHand(spot.hand) : null;
  if (given && given.length === 5) return { ok: true, cards: given, kind: env.realCards ? 'real' : 'illustrative' };
  if (env.realCards && env.deal) {
    const row = space === 'pre' ? hero.preRow : hero.postRow;
    if (row != null) {
      for (let j = 0; j < (rangeFn ? 12 : 1); j++) {
        let cards: string[] | null;
        try { cards = await env.deal.sampleHand(env.game, space, row, t === 0 && j === 0 ? hashSeed(handSeed, 'cards') : hashSeed(handSeed, 'cards', t, j), []); } catch { cards = null; }
        if (!cards) break;
        if (!rangeFn || dslHandWeight(rangeFn, cards, hero.preRow ?? -1) > 0) return { ok: true, cards, kind: 'real' };
      }
      if (rangeFn) return { ok: false, cards: null, kind: 'none' };
    }
  }
  if (env.examples && hero.preRow != null) {
    const list = env.examples[preRows[hero.preRow]?.key ?? ''] ?? [];
    if (list.length) {
      const pick = parseHand(list[Math.floor(r01(handSeed, 'example') * list.length)]);
      if (pick) return { ok: true, cards: pick, kind: 'illustrative' };
    }
  }
  return { ok: true, cards: null, kind: 'none' };
}

export function currentNode(env: EngineEnv, st: HandState): NodeView | null { return env.adapter.node(st.nodeId); }

/** Hero's strategy row at the current node (σ), or null when the hero's row is unknown / off. */
export function heroRow(env: EngineEnv, st: HandState): number | null {
  const n = currentNode(env, st);
  return n ? rowAt(n, st.seats[st.heroSeat]) : null;
}

/** RNG roll of the current decision (deterministic per hand and path depth; §2.9.6). */
export function rollFor(st: HandState): number { return rngRoll(sfc32(hashSeed(st.handSeed, 'roll', st.path.length))); }

export interface ActOpts {
  ms: number;
  revealed?: boolean;
  hinted?: boolean;
  retried?: boolean;
  timeout?: boolean;
  /** Frequency input distribution when `choice.kind === 'freq'`. */
}

/** Resolves a hero choice to the concrete action index (Simple / Grouped groups → highest-σ member). */
export function resolveChoice(env: EngineEnv, st: HandState, choice: HeroChoice): { idx: number; clicked: string } | null {
  const node = currentNode(env, st);
  if (!node) return null;
  const row = rowAt(node, st.seats[st.heroSeat]);
  const mix = row != null ? node.strategy[row] ?? [] : node.actions.map(() => 0);
  const difficulty = st.drill.mode.difficulty;
  if (choice.kind === 'action') {
    const direct = node.actions.findIndex((a) => a.key === choice.key);
    if (difficulty === 'standard') return direct >= 0 ? { idx: direct, clicked: node.actions[direct].label } : null;
    const groups = groupActions(node.actions, difficulty);
    const g = groups.find((x) => x.key === choice.key) ?? (direct >= 0 ? groups.find((x) => x.members.includes(direct)) : undefined);
    if (!g) return null;
    return { idx: resolveGroup(g.members, mix), clicked: g.label };
  }
  if (choice.kind === 'drawCount') {
    if (node.kind !== 'draw') return null;
    if (difficulty === 'simple' && choice.k > 0) {
      const members = node.actions.map((a, i) => (a.family === 'draw' && a.level > 0 ? i : -1)).filter((i) => i >= 0);
      if (!members.length) return null;
      return { idx: resolveGroup(members, mix), clicked: 'Draw' };
    }
    const i = node.actions.findIndex((a) => a.family === 'draw' && a.level === choice.k);
    return i >= 0 ? { idx: i, clicked: node.actions[i].label } : null;
  }
  if (choice.kind === 'draw') {
    if (node.kind !== 'draw') return null;
    const i = node.actions.findIndex((a) => a.family === 'draw' && a.level === choice.discard.length);
    return i >= 0 ? { idx: i, clicked: node.actions[i].label } : null;
  }
  // frequency input: the action taken is drawn from the hero's own distribution
  const u = choice.dist.map((x) => (x > 0 ? x : 0));
  const i = sampleIndex(u, r01(st.handSeed, 'freq', st.path.length));
  return i >= 0 ? { idx: i, clicked: node.actions[i].label } : null;
}

function unscoredReason(o: ActOpts, offPath: 'on' | 'A' | 'B' | 'C', rowOn: boolean, fallback: boolean): Unscored | undefined {
  if (o.timeout) return 'timeout';
  if (o.revealed) return 'revealed';
  if (o.retried) return 'retried';
  if (!rowOn || offPath === 'A' || offPath === 'B' || offPath === 'C') return 'offpath';
  if (fallback) return 'fallback';
  // hinted last: the decision is otherwise gradeable, so it keeps its grade and score (excluded from stats by default)
  if (o.hinted) return 'hinted';
  return undefined;
}

/** Builds the graded decision record for action `idx` at the current hero node. */
export function gradeAt(env: EngineEnv, st: HandState, idx: number, o: ActOpts, dist?: number[]): DecisionRecord {
  const node = currentNode(env, st) as NodeView;
  const row = rowAt(node, st.seats[st.heroSeat]);
  const rowOn = rowIsOn(node, row);
  const mix = row != null ? [...(node.strategy[row] ?? node.actions.map(() => 0))] : node.actions.map(() => 0);
  const evRow = row != null && node.ev ? node.ev[row].map((x) => (Number.isFinite(x) ? x : null)) : null;
  let offPath: 'on' | 'A' | 'B' | 'C' = 'on';
  if (env.derive) { try { offPath = env.derive.offPath(st.path); } catch { offPath = 'on'; } }
  const freqInput = st.drill.mode.input === 'frequency' && dist != null;
  const evOk = env.adapter.capabilities.grading === 'ev' && evRow != null && evRow[idx] != null && offPath === 'on';
  const basis: DecisionRecord['basis'] = freqInput ? 'freqInput' : evOk ? 'ev' : 'freq';
  const rngOn = st.drill.mode.rng !== 'off';
  const roll = rngOn ? rollFor(st) : undefined;
  const target = rngOn && roll != null ? rngTarget(mix, roll, st.drill.mode.rng as 'high' | 'low') : -1;
  const g = gradeDecision({ basis, mix, ev: evOk || freqInput ? evRow : null, chosen: idx, potBb: node.potBb, dist, target: rngOn ? target : null });
  const argmax = mix.reduce((b, x, i) => (x > mix[b] + 1e-12 ? i : b), 0);
  // §5.3: class A / C nodes show no EV ("—"); class B keeps the raw-profile EV (rendered dimmed and tagged)
  const evShown = offPath === 'A' || offPath === 'C' ? null : evRow;
  const options: CloseOption[] = node.actions.map((a, i) => ({ key: a.key, label: a.label, freq: mix[i] ?? 0, ev: evShown?.[i] ?? null }));
  const unscored = unscoredReason(o, offPath, rowOn, row != null && node.rowStatus[row] === 'fallback');
  const keepGrade = !unscored || unscored === 'hinted';
  const tokens = st.path.map((p) => p.token);
  const rec: DecisionRecord = {
    solKey: st.solKey, tokens, nodeId: node.id, street: node.street, seat: st.heroSeat, rowKey: row != null ? node.rows[row]?.key ?? '' : '',
    options, chosen: node.actions[idx].key, gradedAs: node.actions[idx].label, target: node.actions[rngOn && target >= 0 ? target : argmax]?.key ?? '',
    grade: keepGrade ? g.grade : null, basis, score: keepGrade ? g.score : null, lossBb: g.lossBb, lossPct: g.lossPct, freqDiff: g.freqDiff,
    decisionType: node.kind === 'draw' ? 'draw' : 'bet', potBb: node.potBb, offPath, ms: Math.max(0, Math.round(o.ms)),
  };
  if (roll != null) rec.rngRoll = roll;
  if (unscored) rec.unscored = unscored;
  const close = offPath === 'on' ? closeDecision(options, basis) : null;
  // closeDecision names the pair by label; the record stores action keys (FeedbackStrip / the heuristic note look up by key)
  if (close) {
    const keyOf = (label: string) => options.find((x) => x.label === label)?.key ?? label;
    rec.close = { a: keyOf(close.a), b: keyOf(close.b), deltaBb: close.deltaBb };
  }
  return rec;
}

// ───────────── draws (real cards) ─────────────

/**
 * Opponent post-tier distribution for the keep ranking (count-mode pick and the Discard check): the villain's range
 * given the public line, never its sampled hidden tier. After the villain drew: its post-tier reach along the path
 * (derive, card model). Still to draw: its pre-class reach pushed through the card-model transition, weighted by its σ
 * over draw counts at its draw node after the hero's action. Uniform when nothing better is known.
 */
export function oppPostRange(env: EngineEnv, st: HandState, heroActIdx: number): number[] | null {
  const cm = env.cardModel;
  if (!cm) return null;
  const n = cm.equity.share.length;
  const uniform = () => Array.from({ length: n }, () => 1 / n);
  const norm = (w: ArrayLike<number>): number[] | null => {
    let sum = 0;
    for (let i = 0; i < w.length; i++) sum += w[i] > 0 ? w[i] : 0;
    return sum > 0 ? Array.from(w, (x) => (x > 0 ? x / sum : 0)) : null;
  };
  const v = st.seats.find((x) => x.seat !== st.heroSeat && !x.folded);
  if (!v || !env.derive) return uniform();
  let r: ReturnType<NonNullable<EngineEnv['derive']>['reachAlong']>;
  try { r = env.derive.reachAlong(st.path, v.seat); } catch { return uniform(); }
  if (r.post && r.post.length === n) return norm(r.post) ?? uniform();
  if (!r.pre) return uniform();
  const node = env.adapter.node(st.nodeId);
  const childId = node?.actions[heroActIdx]?.child.id;
  const vNode = childId != null ? env.adapter.node(childId) : null;
  const vDraw = vNode && vNode.kind === 'draw' && vNode.actor?.seat === v.seat && nodeSpace(vNode) === 'pre' ? vNode : null;
  const refined = env.game === 'deuce' && cm.pre_prior.length === DEUCE_PRE_BUCKET_TO_CLASS.length;
  const out = new Array<number>(n).fill(0);
  for (let c = 0; c < r.pre.length; c++) {
    const w = r.pre[c];
    if (!(w > 0)) continue;
    const ks: { k: number; p: number }[] = vDraw
      ? vDraw.actions.map((a, i) => ({ k: a.level, p: a.family === 'draw' ? vDraw.strategy[c]?.[i] ?? 0 : 0 })).filter((x) => x.p > 0)
      : [0, 1, 2, 3].map((k) => ({ k, p: 0.25 }));
    const buckets = refined ? DEUCE_PRE_BUCKET_TO_CLASS.map((cls, b) => (cls === c ? cm.pre_prior[b] ?? 0 : 0)) : null;
    const bSum = buckets ? buckets.reduce((a, b) => a + b, 0) : 1;
    const bList = buckets && bSum > 0 ? buckets.map((bw, b) => ({ b, bw: bw / bSum })).filter((x) => x.bw > 0) : [{ b: c, bw: 1 }];
    for (const { b, bw } of bList) {
      for (const { k, p } of ks) {
        const t = cm.transition.t[b]?.[k];
        if (!t) continue;
        for (let i = 0; i < n; i++) out[i] += w * bw * p * (t[i] ?? 0);
      }
    }
  }
  return norm(out) ?? uniform();
}

async function performHeroDraw(env: EngineEnv, st: HandState, k: number, choice: HeroChoice, actIdx: number): Promise<{ cards: string[] | null; info: HandState['drawInfo'][number] | null; dead: string[]; postRow: number | null; draw: HandRecord['draws'][number] | null }> {
  const cards = st.heroCards;
  if (!cards || st.cardsKind === 'none') return { cards, info: null, dead: st.dead, postRow: null, draw: null };
  let keep: string[];
  let pick: 'model' | 'heuristic' | 'user';
  let check: DiscardCheck | undefined;
  const ranked = env.deal && st.cardsKind === 'real'
    ? await env.deal.rankKeeps(env.game, cards, st.dead, null, oppPostRange(env, st, actIdx), env.cardModel?.equity.share ?? null).catch(() => null)
    : null;
  const bestFor = (kk: number) => ranked?.find((r) => r.k === kk) ?? null;
  if (choice.kind === 'draw') {
    keep = cards.filter((_, i) => !choice.discard.includes(i));
    pick = 'user';
    const best = ranked?.[0];
    const sameK = bestFor(k);
    const userEq = ranked?.find((r) => r.keep.length === keep.length && r.keep.every((c) => keep.includes(c)))?.equity ?? null;
    const mk = modelKeep(env.game, cards, k);
    const hk = mk.keep;
    check = {
      k, userKeep: keep, bestKeep: sameK?.keep ?? hk, bestDiscard: sameK?.discard ?? cards.filter((c) => !hk.includes(c)),
      bestK: best?.k ?? k, userEq, bestEq: sameK?.equity ?? null, source: ranked ? 'model' : mk.source,
    };
  } else {
    const b = bestFor(k);
    const mk = b ? null : modelKeep(env.game, cards, k);
    keep = b ? b.keep : (mk as { keep: string[] }).keep;
    pick = b ? 'model' : (mk as { source: 'model' | 'heuristic' }).source;
  }
  const discarded = cards.filter((c) => !keep.includes(c));
  const dead = [...st.dead, ...discarded];
  let drawn: string[] = [];
  if (discarded.length) {
    const unseen = FULL_DECK.filter((c) => !cards.includes(c) && !dead.includes(c));
    drawn = shuffled(unseen, sfc32(hashSeed(st.handSeed, 'deck', st.heroDraws.length))).slice(0, discarded.length);
  }
  const next = [...keep, ...drawn];
  let postRow: number | null = null;
  if (env.deal && st.cardsKind === 'real') {
    try { postRow = (await env.deal.classify(env.game, next)).post; } catch { postRow = null; }
  }
  return { cards: next, info: { keep, pick, check, k: discarded.length }, dead, postRow, draw: { round: st.heroDraws.length + 1, discarded, drawn } };
}

// ───────────── hero action ─────────────

/** Applies the hero's choice: grades it, performs draws, then lets the villains act until the hero's next decision or the end. */
export async function heroAct(env: EngineEnv, st0: HandState, choice: HeroChoice, o: ActOpts): Promise<HandState> {
  if (st0.status !== 'hero') return st0;
  const node = currentNode(env, st0);
  if (!isDecision(node)) return st0;
  const res = resolveChoice(env, st0, choice);
  if (!res) return st0;
  const dist = choice.kind === 'freq' ? choice.dist : undefined;
  const rec = gradeAt(env, st0, res.idx, o, dist);
  const act = node.actions[res.idx];
  const decisionIdx = st0.decisions.length;
  const info: HandState['decInfo'][number] = { cards: st0.heroCards ? [...st0.heroCards] : null };
  if (res.clicked && res.clicked !== node.actions[res.idx].label) info.clicked = res.clicked;
  if (dist) info.dist = [...dist];
  let st: HandState = { ...st0, decisions: [...st0.decisions, rec], heroActs: st0.heroActs + 1, drawInfo: { ...st0.drawInfo }, decInfo: { ...st0.decInfo, [decisionIdx]: info } };

  // draws: kept cards and new cards (real or illustrative)
  let heroPost: number | null = null;
  if (act.family === 'draw') {
    const d = await performHeroDraw(env, st, act.level, choice, res.idx);
    if (d.info) st.drawInfo[decisionIdx] = d.info;
    if (d.draw) {
      st = { ...st, heroDraws: [...st.heroDraws, d.draw] };
      st.decisions = st.decisions.map((x, i) => (i === decisionIdx ? { ...x, chosenDiscard: d.draw?.discarded ?? [] } : x));
    }
    st = { ...st, heroCards: d.cards, dead: d.dead };
    heroPost = d.postRow;
  }
  const cur: SimCursor = { path: st.path, nodeId: st.nodeId, seats: st.seats, pot: st.pot, line: st.line };
  const step = applyAction(env, cur, node, res.idx, r01(st.handSeed, 'tierB', st.path.length), r01(st.handSeed, 'tierT', st.path.length));
  if (heroPost != null) step.cur.seats[st.heroSeat].postRow = heroPost;
  st = { ...st, path: step.cur.path, nodeId: step.cur.nodeId, seats: step.cur.seats, pot: step.cur.pot, line: step.cur.line };

  const ended = endFromChild(env, st, node, res.idx);
  if (ended) return ended;
  if (st.drill.mode.game === 'spot') return finish(env, st, 'partial', 'Spot complete: the drill grades one decision per hand.');
  return advance(env, st);
}

/** Villains act (σ of their class / tier) until the hero must decide, or the hand ends. */
export function advance(env: EngineEnv, st0: HandState): HandState {
  let st = st0;
  for (let guard = 0; guard < 80; guard++) {
    const node = currentNode(env, st);
    if (!node) return finish(env, st, 'partial', 'The line ends here.');
    if (node.kind === 'terminal' || node.actions.length === 0) return terminalEnd(env, st, node);
    const actor = node.actor?.seat ?? 0;
    const seats = cloneSeats(st.seats);
    const seat = seats[actor];
    if (nodeSpace(node) === 'post' && seat.postRow == null) seat.postRow = uniformOnRow(node, r01(st.handSeed, 'uni', st.path.length));
    st = { ...st, seats };
    if (st.drill.mode.game === 'street' && node.street !== st.startStreet) return finish(env, st, 'partial', 'Street complete.');
    if (actor === st.heroSeat) {
      if (node.forced) {
        // forced late pat: auto-resolves, recorded as unscored auto-pat
        const rec = gradeAt(env, st, 0, { ms: 0 });
        const auto: DecisionRecord = { ...rec, grade: null, score: null, unscored: 'autopat', gradedAs: 'Pat (abstraction: late draws pat-only)' };
        const step = applyAction(env, { path: st.path, nodeId: st.nodeId, seats: st.seats, pot: st.pot, line: st.line }, node, 0, 0, 0, 'Pat (abstraction: late draws pat-only)');
        st = { ...st, decInfo: { ...st.decInfo, [st.decisions.length]: { cards: st.heroCards ? [...st.heroCards] : null } }, decisions: [...st.decisions, auto], path: step.cur.path, nodeId: step.cur.nodeId, seats: step.cur.seats, pot: step.cur.pot, line: step.cur.line };
        const e = endFromChild(env, st, node, 0);
        if (e) return e;
        continue;
      }
      const row = rowAt(node, seats[actor]);
      if (!rowIsOn(node, row)) {
        const allOff = node.rowStatus.every((s) => s !== 'on' && s !== 'fallback');
        return finish(env, st, 'offtree', allOff
          ? 'You left the solver’s line: no class continues here. Later decisions are not graded.'
          : 'You left the solver’s line: your hand never reaches this node in equilibrium. Later decisions are not graded.');
      }
      return { ...st, status: 'hero' };
    }
    const row = rowAt(node, seat);
    const a = sampleIndex(policyWeights(node, row), r01(st.handSeed, 'villain', st.path.length));
    if (a < 0) return finish(env, st, 'partial', 'The opponent has no action here.');
    const step = applyAction(env, { path: st.path, nodeId: st.nodeId, seats: st.seats, pot: st.pot, line: st.line }, node, a,
      r01(st.handSeed, 'tierB', st.path.length), r01(st.handSeed, 'tierT', st.path.length));
    st = { ...st, path: step.cur.path, nodeId: step.cur.nodeId, seats: step.cur.seats, pot: step.cur.pot, line: step.cur.line };
    const e = endFromChild(env, st, node, a);
    if (e) return e;
  }
  return finish(env, st, 'partial', 'Hand stopped (step limit).');
}

/** Hand-end handling for the child of action `a` at `node` (terminal / pruned / closed); null when play continues. */
function endFromChild(env: EngineEnv, st: HandState, node: NodeView, a: number): HandState | null {
  const act = node.actions[a];
  const state = act.child.state;
  const actorLabel = env.adapter.seats[node.actor?.seat ?? 0]?.label ?? '';
  if (state === 'pruned') {
    // the line continues in the solver (e.g. a blind-vs-blind call that goes on to the draw): never a showdown or an
    // equity leaf; the practice hand stops because the continuation is not exported
    const text = env.family === 'mw'
      ? `Line continues${act.child.continues === 'draw' ? ' to the draw' : ''} — not exported (public reach below ${node.street !== 'pre' ? '0.002%, post-draw subtree' : '0.03%'}); the practice hand stops here (no showdown); decision graded.`
      : 'Line pruned below 0.4% reach; hand ends here; decision graded.';
    return finish(env, { ...st, unscoredExtra: [...st.unscoredExtra, 'pruned'] }, 'pruned', text);
  }
  if (state === 'closed') {
    if (env.family === 'mw') return finish(env, st, 'leaf', 'Preflop closes here → to the draw: all-in draw-equity leaf (no post-draw betting in this pot).');
    return finish(env, st, 'leaf', 'Post-draw not in this solution: the hand ends at the draw.');
  }
  if (state === 'terminal') {
    if (act.family === 'fold') {
      const left = st.seats.filter((s) => !s.folded);
      if (env.family === 'mw' && left.length === 1) {
        const w = env.adapter.seats[left[0].seat]?.label ?? '';
        return foldEnd(env, st, left[0].seat, `Hand over: ${w} wins the pot.`);
      }
      return foldEnd(env, st, left.length === 1 ? left[0].seat : -1, `${actorLabel} folds.`);
    }
    const child = act.child.id ? env.adapter.node(act.child.id) : null;
    return child ? terminalEnd(env, st, child) : showdown(env, st);
  }
  if (state === 'empty') {
    const child = act.child.id ? env.adapter.node(act.child.id) : null;
    if (child && child.actor?.seat !== st.heroSeat) return null;
  }
  return null;
}

function terminalEnd(env: EngineEnv, st: HandState, node: NodeView): HandState {
  if (node.terminal?.reason === 'fold') {
    const left = st.seats.filter((s) => !s.folded);
    return foldEnd(env, st, left.length === 1 ? left[0].seat : -1, 'Fold.');
  }
  if (node.terminal?.reason === 'allin-leaf') return finish(env, st, 'leaf', 'All-in: the hand goes to the draw-equity leaf.');
  return showdown(env, st);
}

function foldEnd(env: EngineEnv, st: HandState, winner: number, text: string): HandState {
  const hero = st.seats[st.heroSeat];
  const net = winner === st.heroSeat ? st.pot - hero.invested : -hero.invested;
  return finish(env, st, 'fold', text, winner < 0 ? null : net);
}

function showdown(env: EngineEnv, st: HandState): HandState {
  const hero = st.seats[st.heroSeat];
  const vill = st.seats.find((s) => s.seat !== st.heroSeat && !s.folded);
  const cm = env.cardModel;
  const post = env.adapter.rowsFor('post');
  if (env.game === 'badugi' || !cm || hero.postRow == null || vill?.postRow == null) {
    return finish(env, st, 'showdown', env.game === 'badugi' ? 'Showdown: hand result not simulated; grading uses class EV.' : 'Showdown: no card model to settle the pot.', null);
  }
  const share = cm.equity.share[hero.postRow]?.[vill.postRow];
  if (share == null) return finish(env, st, 'showdown', 'Showdown.', null);
  const net = share * st.pot - hero.invested;
  const tag = env.cardModelBorrowed ? 'borrowed heads-up card model' : 'card-model share';
  const text = `Showdown: your ${post[hero.postRow]?.label ?? 'tier'} vs ${post[vill.postRow]?.label ?? 'tier'}; you get ${(share * 100).toFixed(0)}% of the pot (${tag}).`;
  return finish(env, st, 'showdown', text, net);
}

/** Villain summary lines for the end card ("Opponent (solver, class-level): Pat 9 → stood pat → tier 9-low"). */
export function villainLines(env: EngineEnv, st: HandState): string[] {
  const pre = env.adapter.rowsFor('pre');
  const post = env.adapter.rowsFor('post');
  return st.seats.filter((s) => s.seat !== st.heroSeat).map((s) => {
    const who = env.family === 'mw' || env.adapter.seats.length > 2 ? `${env.adapter.seats[s.seat]?.label ?? 'Seat'} (solver, class-level)` : 'Opponent (solver, class-level)';
    const parts = [s.preRow != null ? pre[s.preRow]?.label ?? '?' : '?'];
    for (const k of s.draws) parts.push(k === 0 ? 'stood pat' : `drew ${k}`);
    if (s.postRow != null && s.draws.length) parts.push(`tier ${post[s.postRow]?.label ?? s.postRow}`);
    if (s.folded) parts.push('folded');
    return `${who}: ${parts.join(' → ')}`;
  });
}

function finish(env: EngineEnv, st: HandState, kind: HandRecord['end']['kind'], text: string, heroNetBb: number | null = null): HandState {
  return { ...st, status: 'ended', end: { kind, heroNetBb: heroNetBb == null ? null : Math.round(heroNetBb * 100) / 100, text }, villainText: villainLines(env, st) };
}

/** Space before answering: the decision is recorded as unscored `skipped` and the hand ends. */
export function skipHand(env: EngineEnv, st: HandState, ms: number): HandState {
  if (st.status !== 'hero') return st;
  const node = currentNode(env, st);
  if (!isDecision(node)) return st;
  const rec = gradeAt(env, st, 0, { ms });
  const skipped: DecisionRecord = { ...rec, chosen: '', gradedAs: 'Skipped', grade: null, score: null, unscored: 'skipped', lossBb: null, lossPct: null, freqDiff: null };
  return finish(env, { ...st, decInfo: { ...st.decInfo, [st.decisions.length]: { cards: st.heroCards ? [...st.heroCards] : null } }, decisions: [...st.decisions, skipped] }, 'skipped', 'Skipped before answering (unscored).');
}

/** Timebank expiry (§2.9.4): auto-check if legal, else auto-fold, else (draw step) stand pat. */
export function timeoutChoice(env: EngineEnv, st: HandState): { choice: HeroChoice; text: string } | null {
  const node = currentNode(env, st);
  if (!isDecision(node)) return null;
  if (node.actions.some((a) => a.key === 'check')) return { choice: { kind: 'action', key: 'check' }, text: 'Time ran out: auto-checked' };
  if (node.actions.some((a) => a.family === 'fold')) return { choice: { kind: 'action', key: node.actions.find((a) => a.family === 'fold')?.key ?? 'fold' }, text: 'Time ran out: auto-folded' };
  if (node.kind === 'draw') return { choice: { kind: 'drawCount', k: 0 }, text: 'Time ran out: stood pat' };
  return null;
}

/** HandRecord for the history store. */
export function toHandRecord(env: EngineEnv, st: HandState, sessionId: string | null, sol: SolutionId, at: number, id: string): HandRecord {
  const pre = env.adapter.rowsFor('pre');
  const post = env.adapter.rowsFor('post');
  return {
    id, source: 'practice', sessionId, idx: st.idx, sol, seed: st.handSeed, heroSeat: st.heroSeat,
    heroCards: st.cardsKind === 'real' ? st.heroCards : null, heroClassStart: st.heroClassStart, draws: st.heroDraws,
    villains: st.seats.filter((s) => s.seat !== st.heroSeat).map((s) => {
      const v: HandRecord['villains'][number] = { seat: s.seat, classLabel: s.preRow != null ? pre[s.preRow]?.label ?? '' : '', drawCounts: [...s.draws] };
      if (s.postRow != null && s.draws.length) v.tierLabel = post[s.postRow]?.label;
      return v;
    }),
    decisions: withSuperseded(st), end: st.end ?? { kind: 'partial', heroNetBb: null, text: '' }, status: 'analyzed', at,
    ...(env.fileHash ? { fileHash: env.fileHash } : {}),
  };
}

/**
 * The hand's decisions with the ones Rewind replaced put back, each just before the decision that took its place.
 * Session counters count both (the original graded, the retry unscored `retried`), so the stored hand does too.
 */
export function withSuperseded(st: Pick<HandState, 'decisions' | 'superseded'>): DecisionRecord[] {
  if (!st.superseded.length) return st.decisions;
  const out: DecisionRecord[] = [];
  for (let i = 0; i <= st.decisions.length; i++) {
    for (const x of st.superseded) if (Math.min(x.pos, st.decisions.length) === i) out.push(x.d);
    if (i < st.decisions.length) out.push(st.decisions[i]);
  }
  return out;
}

/** "Graded as: Draw 1 · kept 8-5-3-2 (card-model pick)" detail of a draw decision (none for Pat). */
export function keptText(env: EngineEnv, st: HandState, decisionIdx: number): string | null {
  const info = st.drawInfo[decisionIdx];
  if (!info || info.k === 0) return null;
  const k = info.keep.length ? ranksLabel(info.keep, env.game) : 'nothing';
  const src = info.pick === 'model' ? 'card-model pick' : info.pick === 'heuristic' ? 'heuristic pick' : 'your pick';
  return `kept ${k} (${src})`;
}

/** Seat summary used by tests and the replayer. */
export function seatSummary(s: SeatSim): string { return `${s.seat}:${s.preRow ?? '-'}/${s.postRow ?? '-'}:${s.draws.join('')}`; }
