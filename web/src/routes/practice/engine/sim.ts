// Class-level simulation (SPEC §2.9.3): sampling villain (and pre-start hero) actions from σ, draw transitions from
// the card model, start-node search with rejection sampling, eligible-node scan and acceptance estimate for the drill
// builder ("Matches: 1,836 eligible nodes · ≈ 12.4% of dealt hands"). Pure; relative imports only.
import type { ActionView, NodeView, PathStep, Street } from '../../../contracts/node.ts';
import type { Drill } from '../../../contracts/practice.ts';
import { hashSeed, sfc32 } from '../../../domain/rng.ts';
import { DEUCE_PRE_BUCKET_TO_CLASS } from '../../../domain/lookup.ts';
import { huPotType, mwPotType, tdPotType } from './potTypes.ts';
import type { EngineEnv, SeatSim, StartFound, TableLineEntry } from './types.ts';

export const ROW_ON = 0.005;
export const MAX_STEPS = 80;

// ───────────── small helpers ─────────────
export function sampleIndex(weights: readonly number[], r: number): number {
  let sum = 0;
  for (const w of weights) sum += w > 0 ? w : 0;
  if (!(sum > 0)) return -1;
  let x = r * sum;
  let last = -1;
  for (let i = 0; i < weights.length; i++) {
    const w = weights[i] > 0 ? weights[i] : 0;
    if (w <= 0) continue;
    last = i;
    if (x < w) return i;
    x -= w;
  }
  return last;
}

export function nodeSpace(node: NodeView): 'pre' | 'post' { return node.rows[0]?.space ?? 'pre'; }

/** The seat's row at a node (null when unknown: post tier not yet resolved). */
export function rowAt(node: NodeView, s: SeatSim): number | null { return nodeSpace(node) === 'pre' ? s.preRow : s.postRow; }

export function rowIsOn(node: NodeView, row: number | null): boolean {
  if (row == null || row < 0 || row >= node.rows.length) return false;
  const st = node.rowStatus[row];
  if (st === 'impossible' || st === 'off') return false;
  return Math.max(...(node.strategy[row] ?? [0])) > ROW_ON;
}

export function isDecision(node: NodeView | null): node is NodeView { return node != null && node.kind !== 'terminal' && node.actions.length > 0 && node.actor != null; }

export function cloneSeats(seats: readonly SeatSim[]): SeatSim[] { return seats.map((s) => ({ ...s, draws: [...s.draws] })); }

/** Uniform over the node's on rows (used when no card model gives a post tier, e.g. Badugi). */
export function uniformOnRow(node: NodeView, r: number): number | null {
  const on = node.rows.map((_, i) => i).filter((i) => rowIsOn(node, i));
  return on.length ? on[Math.min(on.length - 1, Math.floor(r * on.length))] : null;
}

/** Priors over pre rows (uniform over non-impossible rows when the solution ships none). */
export function preWeights(env: EngineEnv): number[] {
  const rows = env.adapter.rowsFor('pre');
  const pri = env.adapter.priors();
  if (pri && pri.length === rows.length && pri.some((x) => x > 0)) return pri.map((x) => (x > 0 ? x : 0));
  return rows.map(() => 1);
}

/** Card-model bucket of a pre display class (deuce: refined bucket weighted by pre_prior; others identity). */
export function bucketOf(env: EngineEnv, preRow: number, r: number): number {
  const cm = env.cardModel;
  if (!cm) return preRow;
  if (env.game === 'deuce' && cm.pre_prior.length === DEUCE_PRE_BUCKET_TO_CLASS.length) {
    const buckets = DEUCE_PRE_BUCKET_TO_CLASS.map((c, b) => (c === preRow ? cm.pre_prior[b] : 0));
    const b = sampleIndex(buckets, r);
    return b < 0 ? DEUCE_PRE_BUCKET_TO_CLASS.indexOf(preRow) : b;
  }
  return preRow;
}

/** Post tier after drawing k from a pre class (transition.t[b][k][t]); null without a model. */
export function sampleTransition(env: EngineEnv, s: SeatSim, k: number, r1: number, r2: number): number | null {
  const cm = env.cardModel;
  if (!cm) return null;
  if (s.postRow != null) {
    // a later draw from a post tier: transition_post when shipped, else the tier stays
    const tp = cm.transition_post?.t?.[s.postRow]?.[k];
    if (k === 0 || !tp) return s.postRow;
    const t = sampleIndex(tp, r2);
    return t < 0 ? s.postRow : t;
  }
  if (s.preRow == null) return null;
  const b = bucketOf(env, s.preRow, r1);
  const row = cm.transition.t[b]?.[k];
  if (!row) return null;
  const t = sampleIndex(row, r2);
  return t < 0 ? null : t;
}

/** Villain (class-level) action weights at a node: σ of its row, pruned children dropped when another has mass. */
export function policyWeights(node: NodeView, row: number | null): number[] {
  let w: number[];
  if (row != null && rowIsOn(node, row)) w = [...node.strategy[row]];
  else {
    // the row never reaches here: plain average of the on rows (behavioural fallback)
    const on = node.rows.map((_, i) => i).filter((i) => rowIsOn(node, i));
    w = node.actions.map((_, a) => on.reduce((s, i) => s + (node.strategy[i]?.[a] ?? 0), 0));
    if (!w.some((x) => x > 0)) w = node.actions.map(() => 1);
  }
  const alive = w.map((x, a) => (node.actions[a].child.state === 'pruned' ? 0 : x));
  return alive.some((x) => x > 0) ? alive : w;
}

export interface SimCursor { path: PathStep[]; nodeId: string; seats: SeatSim[]; pot: number; line: TableLineEntry[] }

/** Initial blinds per family (EV baselines §0.3): hu/rc LP 0 / BB rest (0.5 dead); td SB 0.5 / BB rest. */
export function initialInvested(env: EngineEnv, root: NodeView): number[] {
  const n = env.adapter.seats.length;
  if (root.betting) return [...root.betting.invested];
  const pot = root.potBb ?? 1.5;
  if (env.family === 'td') return [0.5, Math.max(0, pot - 0.5)].slice(0, n);
  return [0, Math.max(0, pot - 0.5)].slice(0, n);
}

export function startCursor(env: EngineEnv, seatRows: { preRow: number | null }[]): SimCursor | null {
  const root = env.adapter.node(env.adapter.rootId);
  if (!root) return null;
  const inv = initialInvested(env, root);
  const seats: SeatSim[] = env.adapter.seats.map((_, i) => ({ seat: i, preRow: seatRows[i]?.preRow ?? null, postRow: null, draws: [], folded: false, invested: inv[i] ?? 0 }));
  return { path: [], nodeId: env.adapter.rootId, seats, pot: root.potBb ?? inv.reduce((a, b) => a + b, 0), line: [] };
}

/** Applies action `a` of `node` (actor's state, chips, line); returns the child (state + id). Draw tiers use r1/r2. */
export function applyAction(env: EngineEnv, cur: SimCursor, node: NodeView, a: number, r1: number, r2: number, label?: string): { cur: SimCursor; act: ActionView; child: NodeView | null } {
  const act = node.actions[a];
  const actor = node.actor?.seat ?? 0;
  const seats = cloneSeats(cur.seats);
  const s = seats[actor];
  const child = act.child.id != null ? env.adapter.node(act.child.id) : null;
  if (act.family === 'fold') s.folded = true;
  if (act.family === 'draw') {
    s.draws.push(act.level);
    if (nodeSpace(node) === 'pre' || s.postRow != null) s.postRow = sampleTransition(env, s, act.level, r1, r2);
  }
  // chips: mw from the simulated betting state, else pot deltas
  let pot = cur.pot;
  if (child?.betting) {
    child.betting.invested.forEach((v, i) => { if (seats[i]) seats[i].invested = v; });
    pot = child.potBb ?? pot;
  } else if (child && child.potBb != null && node.potBb != null && child.potBb >= node.potBb) {
    s.invested += child.potBb - node.potBb;
    pot = child.potBb;
  } else if (act.family === 'passive' && node.toCallBb != null) {
    s.invested += node.toCallBb;
    pot += node.toCallBb;
  }
  s.lastAction = label ?? act.label;
  const step: PathStep = { nodeId: node.id, actionIdx: a, token: act.token };
  const line: TableLineEntry = { seat: actor, label: label ?? act.label, street: node.street, token: act.token, forced: node.forced || undefined };
  return { cur: { path: [...cur.path, step], nodeId: act.child.id ?? cur.nodeId, seats, pot, line: [...cur.line, line] }, act, child };
}

// ───────────── eligibility (§2.9.2 Situation) ─────────────
export interface NodeCtx { node: NodeView; path: PathStep[]; seats: SeatSim[]; heroSeat: number }

/** Pre-draw tokens of a path (tokens until the first draw node). */
export function preTokens(env: EngineEnv, path: readonly PathStep[]): string[] {
  const out: string[] = [];
  for (const st of path) {
    const n = env.adapter.node(st.nodeId);
    if (!n || n.street !== 'pre') break;
    out.push(st.token);
  }
  return out;
}

/** Pot type of a node reached by `path` (null while undefined, e.g. HU preflop). */
export function potTypeAt(env: EngineEnv, ctx: NodeCtx): string | null {
  if (env.family === 'mw') {
    // pre-draw actions only: draws and post-draw bets of a blind-vs-blind subtree are not raises
    const prior: { seat: number; family: string }[] = [];
    for (const st of ctx.path) {
      const n = env.adapter.node(st.nodeId);
      if (n && n.street !== 'pre') break;
      prior.push({ seat: n?.actor?.seat ?? -1, family: n?.actions[st.actionIdx]?.family ?? 'fold' });
    }
    if (ctx.node.street !== 'pre') return prior.some((a) => a.family === 'aggressive' || a.family === 'allin') ? 'bvb-raised' : 'bvb-limp';
    return mwPotType(prior, ctx.heroSeat);
  }
  if (ctx.node.street === 'pre') return null;
  const pre = preTokens(env, ctx.path);
  return env.family === 'td' ? tdPotType(pre) : huPotType(pre);
}

/** The villain's most recent draw count (HU / TD), or null before any villain draw. */
export function oppDrawAt(ctx: NodeCtx): number | null {
  for (const s of ctx.seats) if (s.seat !== ctx.heroSeat && s.draws.length) return s.draws[s.draws.length - 1];
  return null;
}

export function streetMatches(start: Extract<Drill['start'], { kind: 'street' }>, node: NodeView): boolean {
  return node.street === start.street;
}

/** Node-level eligibility for `street` starts (also used by the builder scan). */
export function nodeEligible(env: EngineEnv, drill: Drill, ctx: NodeCtx): boolean {
  const { node } = ctx;
  if (!isDecision(node) || node.forced) return false;
  if (node.actor?.seat !== ctx.heroSeat) return false;
  const st = drill.start;
  if (st.kind === 'street') {
    if (!streetMatches(st, node)) return false;
    if (st.potTypes?.length) {
      const pt = potTypeAt(env, ctx);
      if (pt == null || !st.potTypes.includes(pt)) return false;
    }
    if (st.oppDraw?.length) {
      const od = oppDrawAt(ctx);
      if (od == null || !st.oppDraw.includes(od as 0 | 1 | 2 | 3)) return false;
    }
  }
  const vf = drill.villainFilter?.drawCounts;
  if (vf?.length) {
    const od = oppDrawAt(ctx);
    if (od != null && !vf.includes(od as 0 | 1 | 2 | 3)) return false;
  }
  return true;
}

/** Row-level filters of the Hands tab (classes, close only, mixed only, trims) for the hero at the start node. */
export function heroRowPasses(env: EngineEnv, drill: Drill, node: NodeView, row: number | null, heroPreRow: number | null): boolean {
  if (row == null || !rowIsOn(node, row)) return false;
  if (node.rowStatus[row] === 'fallback') return false; // never dealt where the class is a uniform fallback
  const h = drill.hands;
  const rowKey = node.rows[row]?.key;
  if (h.classes.length) {
    const preKeys = env.adapter.rowsFor('pre').map((r) => r.key);
    const anyPre = h.classes.some((k) => preKeys.includes(k));
    const key = nodeSpace(node) === 'pre' || !anyPre ? rowKey : heroPreRow != null ? preKeys[heroPreRow] : null;
    if (!key || !h.classes.includes(key)) return false;
  }
  if (h.trimTop > 0 || h.trimBottom > 0) {
    const n = node.rows.length;
    if (row < h.trimTop || row >= n - h.trimBottom) return false;
  }
  const sig = node.strategy[row] ?? [];
  if (h.mixedOnly && sig.filter((x) => x >= 0.035).length < 2) return false;
  if (h.closeOnly) {
    const ev = node.ev?.[row];
    let close: boolean;
    if (ev && ev.some((x) => Number.isFinite(x))) {
      const sup = ev.map((x, a) => ({ x, f: sig[a] ?? 0 })).filter((o) => Number.isFinite(o.x) && o.f >= 0.035).map((o) => o.x).sort((a, b) => b - a);
      const all = ev.filter((x) => Number.isFinite(x)).sort((a, b) => b - a);
      const top = sup.length >= 2 ? sup : all;
      close = top.length >= 2 && top[0] - top[1] < h.closeBb;
    } else close = Math.max(...sig) < 0.9;
    if (!close) return false;
  }
  return true;
}

// ───────────── start search ─────────────

function seatOfLabel(env: EngineEnv, label: string): number {
  return env.adapter.seats.findIndex((s) => s.label === label);
}

const feasibleCache = new WeakMap<EngineEnv, Map<string, Record<string, number>>>();

/**
 * Eligible-node count per hero seat label for a `street` drill (the builder scan, cached per environment and
 * Situation); null for other starts, where every seat has a decision.
 */
export function eligibleBySeat(env: EngineEnv, drill: Drill): Record<string, number> | null {
  if (drill.start.kind !== 'street') return null;
  let m = feasibleCache.get(env);
  if (!m) { m = new Map(); feasibleCache.set(env, m); }
  const key = JSON.stringify([drill.start, drill.hero.seats, drill.villainFilter ?? null]);
  let by = m.get(key);
  if (!by) {
    by = scanEligible(env, drill).bySeat;
    if (m.size > 32) m.clear();
    m.set(key, by);
  }
  return by;
}

/**
 * The hero-seat pool of a drill: its seats that exist in the solution and have at least one eligible node (e.g. in a
 * 2-7 single-raised pot the BB never stands pat, so "post-draw vs a pat hand" deals to the BB only). Falls back to
 * every listed seat when the scan finds none, so the dealer reports the real reason.
 */
export function heroSeatPool(env: EngineEnv, drill: Drill): string[] {
  const labels = drill.hero.seats.filter((l) => seatOfLabel(env, l) >= 0);
  const pool = labels.length ? labels : env.adapter.seats.map((s) => s.label);
  const by = eligibleBySeat(env, drill);
  if (!by) return pool;
  const ok = pool.filter((l) => (by[l] ?? 0) > 0);
  return ok.length ? ok : pool;
}

/**
 * Hero seats to try for hand i, first choice first. Alternation is part of the hand index (§2.9.9: seats[i mod n]
 * over the feasible pool); otherwise the seat is drawn from the hand seed. The rest of the pool follows in order, so
 * the dealer can move on when a seat cannot reach the start (deterministic).
 */
export function heroSeatOrder(env: EngineEnv, drill: Drill, idx: number, handSeed: number): number[] {
  const pool = heroSeatPool(env, drill);
  const first = drill.hero.alternate || pool.length === 1 ? idx % pool.length : Math.floor(sfc32(hashSeed(handSeed, 'seat'))() * pool.length);
  return pool.map((_, j) => Math.max(0, seatOfLabel(env, pool[(first + j) % pool.length])));
}

/** Hero seat of hand i (the first of `heroSeatOrder`). */
export function heroSeatFor(env: EngineEnv, drill: Drill, idx: number, handSeed: number): number {
  return heroSeatOrder(env, drill, idx, handSeed)[0];
}

/** Pre reach of a seat along a forced line (prior × Π σ over its pre-space steps). */
export function lineReachPre(env: EngineEnv, path: readonly PathStep[], seat: number): number[] {
  const w = preWeights(env);
  for (const st of path) {
    const n = env.adapter.node(st.nodeId);
    if (!n || n.actor?.seat !== seat || nodeSpace(n) !== 'pre') continue;
    for (let c = 0; c < w.length; c++) w[c] *= n.strategy[c]?.[st.actionIdx] ?? 0;
  }
  return w;
}

export type StartTarget = { kind: 'forward' } | { kind: 'line'; path: PathStep[]; heroRowKey?: string };

/**
 * One attempt to reach an eligible hero decision. Forward: both seats follow σ from the root. Line: classes from the
 * line reach (pre space), draw tiers from the card model, post-space steps by rejection. Null when the attempt fails.
 */
export function attemptStart(env: EngineEnv, drill: Drill, heroSeat: number, target: StartTarget, seed: number): Omit<StartFound, 'attempts'> | null {
  const rand = sfc32(seed);
  const nSeats = env.adapter.seats.length;
  const rows: { preRow: number | null }[] = [];
  for (let s = 0; s < nSeats; s++) {
    const w = target.kind === 'line' ? lineReachPre(env, target.path, s) : preWeights(env);
    const r = sampleIndex(w, rand());
    if (r < 0) return null;
    rows.push({ preRow: r });
  }
  let cur = startCursor(env, rows);
  if (!cur) return null;

  if (target.kind === 'line') {
    for (const st of target.path) {
      const node = env.adapter.node(st.nodeId);
      if (!isDecision(node)) return null;
      const actor = node.actor?.seat ?? 0;
      const seat = cur.seats[actor];
      if (nodeSpace(node) === 'post') {
        if (seat.postRow == null) seat.postRow = uniformOnRow(node, rand());
        const spotHero = target.heroRowKey != null && actor === heroSeat;
        if (!spotHero) {
          const p = node.strategy[seat.postRow ?? -1]?.[st.actionIdx] ?? 0;
          if (rand() >= p) return null;
        }
      }
      cur = applyAction(env, cur, node, st.actionIdx, rand(), rand()).cur;
    }
    const node = env.adapter.node(cur.nodeId);
    if (!isDecision(node) || node.actor?.seat !== heroSeat) return null;
    const hero = cur.seats[heroSeat];
    if (target.heroRowKey != null) {
      const idx = node.rows.findIndex((r) => r.key === target.heroRowKey);
      if (idx < 0) return null;
      if (nodeSpace(node) === 'pre') hero.preRow = idx; else hero.postRow = idx;
      return { ...cur, nodeId: node.id };
    }
    if (nodeSpace(node) === 'post' && hero.postRow == null) hero.postRow = uniformOnRow(node, rand());
    if (!heroRowPasses(env, drill, node, rowAt(node, hero), hero.preRow)) return null;
    return { ...cur, nodeId: node.id };
  }

  for (let step = 0; step < MAX_STEPS; step++) {
    const node = env.adapter.node(cur.nodeId);
    if (!isDecision(node)) return null;
    const actor = node.actor?.seat ?? 0;
    const seat = cur.seats[actor];
    if (nodeSpace(node) === 'post' && seat.postRow == null) seat.postRow = uniformOnRow(node, rand());
    const row = rowAt(node, seat);
    if (actor === heroSeat) {
      const ctx: NodeCtx = { node, path: cur.path, seats: cur.seats, heroSeat };
      if (nodeEligible(env, drill, ctx) || drill.start.kind === 'root') {
        if (!heroRowPasses(env, drill, node, row, seat.preRow)) return null;
        return { ...cur, nodeId: node.id };
      }
    }
    const a = sampleIndex(policyWeights(node, row), rand());
    if (a < 0) return null;
    const res = applyAction(env, cur, node, a, rand(), rand());
    if (res.act.child.state !== 'node' && res.act.child.state !== 'empty') return null;
    if (!res.child) return null;
    cur = res.cur;
  }
  return null;
}

export const MAX_ATTEMPTS = 6000;

/** Rejection loop: the first successful attempt under `hashSeed(handSeed, 'start', i)`. */
export function findStart(env: EngineEnv, drill: Drill, heroSeat: number, target: StartTarget, handSeed: number, maxAttempts = MAX_ATTEMPTS): StartFound | null {
  for (let i = 0; i < maxAttempts; i++) {
    const r = attemptStart(env, drill, heroSeat, target, hashSeed(handSeed, 'start', i));
    if (r) return { ...r, attempts: i + 1 };
  }
  return null;
}

/** Resolves a drill's `line` start tokens to a path (null when it does not resolve fully). */
export function linePath(env: EngineEnv, tokens: readonly string[]): PathStep[] | null {
  const r = env.adapter.resolve([...tokens]);
  return r.status === 'ok' ? r.path : null;
}

/**
 * Why no hand can be dealt along a line start, or null when it can: some seat has no pre-draw class that plays the line
 * (reach 0, e.g. an action offered at 0%), or the line is off-path (class A / B / C, §4.5.2). The engine deals line
 * starts by the equilibrium reach, so such a line never deals; Study still shows its frozen off-path strategy.
 * `useOffPath` false checks the exact zero reach only (the engine: a class-B line may still deal, rarely).
 */
export function lineUnreachableReason(env: EngineEnv, path: readonly PathStep[], useOffPath = true): string | null {
  for (let s = 0; s < env.adapter.seats.length; s++) {
    const w = lineReachPre(env, path, s);
    if (w.length && !w.some((x) => x > 0)) {
      return `No ${env.adapter.seats[s].label} hand plays this line in equilibrium (it is off-path: reach 0), so no hand can be dealt here. Study it instead, or start the drill earlier in the line.`;
    }
  }
  if (useOffPath && env.derive && path.length) {
    let off: string;
    try { off = env.derive.offPath([...path]); } catch { off = 'on'; }
    if (off === 'A' || off === 'B' || off === 'C') return `This line is off-path (class ${off}): no hand reaches it in equilibrium, so no hand can be dealt here. Study it instead, or start the drill earlier in the line.`;
  }
  return null;
}

// ───────────── builder: eligible-node scan and acceptance estimate ─────────────
export interface ScanResult {
  eligible: number;
  /** Eligible nodes per hero seat label. */
  bySeat: Record<string, number>;
  byStreet: Partial<Record<Street, number>>;
  potTypes: string[];
  offPathSkipped: number;
  decisionNodes: number;
}

/**
 * BFS over the tree counting decision nodes that satisfy the Situation (street, pot types, opponent draw, hero seats)
 * and are on-path (class A and B excluded). Draw counts along the path come from the tokens.
 */
export function scanEligible(env: EngineEnv, drill: Drill): ScanResult {
  const res: ScanResult = { eligible: 0, bySeat: {}, byStreet: {}, potTypes: [], offPathSkipped: 0, decisionNodes: 0 };
  const heroSeats = new Set((drill.hero.seats.length ? drill.hero.seats : env.adapter.seats.map((s) => s.label)).map((l) => seatOfLabel(env, l)).filter((i) => i >= 0));
  const potSeen = new Set<string>();
  type Item = { id: string; path: PathStep[]; draws: number[][] };
  const queue: Item[] = [{ id: env.adapter.rootId, path: [], draws: env.adapter.seats.map(() => []) }];
  const seen = new Set<string>();
  let guard = 0;
  while (queue.length && guard++ < 200000) {
    const it = queue.shift() as Item;
    if (seen.has(it.id)) continue;
    seen.add(it.id);
    const node = env.adapter.node(it.id);
    if (!isDecision(node)) continue;
    res.decisionNodes++;
    const actor = node.actor?.seat ?? 0;
    const allOff = node.rowStatus.every((s) => s !== 'on' && s !== 'fallback');
    const seats: SeatSim[] = it.draws.map((d, i) => ({ seat: i, preRow: null, postRow: null, draws: d, folded: false, invested: 0 }));
    if (heroSeats.has(actor) && !node.forced) {
      const ctx: NodeCtx = { node, path: it.path, seats, heroSeat: actor };
      const pt = potTypeAt(env, { ...ctx });
      if (pt) potSeen.add(pt);
      const startOk = drill.start.kind === 'street' ? nodeEligible(env, drill, ctx) : drill.start.kind === 'root' ? it.path.every((st) => env.adapter.node(st.nodeId)?.actor?.seat !== actor) : false;
      if (startOk) {
        let off = allOff;
        if (!off && env.derive) {
          try { const c = env.derive.offPath(it.path); off = c === 'A' || c === 'B' || c === 'C'; } catch { /* derive unavailable */ }
        }
        if (off) res.offPathSkipped++;
        else {
          res.eligible++;
          const lab = env.adapter.seats[actor]?.label ?? String(actor);
          res.bySeat[lab] = (res.bySeat[lab] ?? 0) + 1;
          res.byStreet[node.street] = (res.byStreet[node.street] ?? 0) + 1;
        }
      }
    }
    node.actions.forEach((a, i) => {
      if (a.child.state !== 'node' && a.child.state !== 'empty') return;
      if (!a.child.id) return;
      const draws = it.draws.map((d) => [...d]);
      if (a.family === 'draw') draws[actor].push(a.level);
      queue.push({ id: a.child.id, path: [...it.path, { nodeId: node.id, actionIdx: i, token: a.token }], draws });
    });
  }
  res.potTypes = [...potSeen];
  return res;
}

/** Monte Carlo share of dealt hands that reach an eligible hero decision (one attempt each). */
export function estimateAcceptance(env: EngineEnv, drill: Drill, n = 1500, seed = 1): number {
  const seats = heroSeatPool(env, drill);
  let ok = 0;
  let line: PathStep[] | null = null;
  if (drill.start.kind === 'line') line = linePath(env, drill.start.tokens);
  for (let i = 0; i < n; i++) {
    const heroSeat = Math.max(0, seatOfLabel(env, seats[i % seats.length]));
    const target: StartTarget = line ? { kind: 'line', path: line } : { kind: 'forward' };
    if (attemptStart(env, drill, heroSeat, target, hashSeed(seed, 'acc', i))) ok++;
  }
  return ok / n;
}
