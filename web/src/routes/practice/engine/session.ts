// Session runner (SPEC §2.9.4–§2.9.9): hands of a drill under one seed, seat alternation, multi-depth drills,
// spot lists, Stop for feedback, Rewind snapshots, reveal / hints / skip / timebank, counters and per-hand records.
// Framework-free (subscribe / getSnapshot for useSyncExternalStore); persistence is injected. Pure.
import type { SolutionId } from '../../../contracts/ids.ts';
import type { DecisionRecord, Drill, HandRecord, SessionRecord } from '../../../contracts/practice.ts';
import { hashSeed, sfc32 } from '../../../domain/rng.ts';
import { accumulateDecision, emptySession, isMistake } from '../../../domain/grading.ts';
import { beginHand, heroAct, skipHand, timeoutChoice, toHandRecord, type Spot } from './hand.ts';
import type { EngineEnv, HandState, HeroChoice } from './types.ts';

export interface SessionDeps {
  /** Loads (and caches) the engine environment of a solution. */
  loadEnv(sol: SolutionId): Promise<EngineEnv>;
  now(): number;
  newId(prefix: string): string;
  /** Called once per finished hand (and again after a Rewind finishes it differently; same id). */
  onHand?(h: HandRecord): void;
  /** Called after every hand with the updated session counters. */
  onSession?(s: SessionRecord): void;
  /** Called for every hero decision (Mistakes deck fill rule) with the hero's cards at decision time. */
  onDecision?(d: DecisionRecord, hand: HandState, cards: string[] | null): void;
}

export type SessionStatus = 'loading' | 'dealing' | 'play' | 'error' | 'complete';

export interface SessionView {
  status: SessionStatus;
  error: string | null;
  env: EngineEnv | null;
  sol: SolutionId | null;
  hand: HandState | null;
  record: SessionRecord;
  /** The decision whose feedback is shown (latest of the current hand). */
  feedback: DecisionRecord | null;
  feedbackIdx: number;
  /** Stop for feedback: the next hero decision waits for Continue. */
  paused: boolean;
  revealed: boolean;
  canRewind: boolean;
  streak: number;
  bestStreak: number;
  /** Scores of graded decisions in order (sparkline). */
  scores: number[];
  hands: HandRecord[];
  note: string | null;
  handNo: number;
  total: number | null;
  /** An answer is being processed (worker calls); input arriving now is queued by the route. */
  processing: boolean;
}

interface Snapshot { hand: HandState; feedback: DecisionRecord | null; feedbackIdx: number }

export function solOf(drill: Drill, depth: number): SolutionId {
  const sol: SolutionId = { family: drill.sol.family, game: drill.sol.game, fmt: drill.sol.fmt, depth };
  if (drill.sol.family === 'mw') sol.seats = drill.sol.seats ?? 6;
  if (drill.sol.family === 'hu') sol.src = drill.sol.src ?? 'full';
  return sol;
}

/** The depth of hand i of a multi-depth drill (§2.9.2: multi-select = random per hand). */
export function depthFor(drill: Drill, seed: number, idx: number): number {
  const ds = drill.sol.depths;
  return ds.length <= 1 ? ds[0] : ds[Math.floor(sfc32(hashSeed(seed, 'depth', idx))() * ds.length)];
}

/** The spot of hand i of a spots drill (cycles through a seeded order). */
export function spotFor(drill: Drill, seed: number, idx: number): Spot | null {
  if (drill.start.kind !== 'spots' || drill.start.spots.length === 0) return null;
  const n = drill.start.spots.length;
  const round = Math.floor(idx / n);
  const order = Array.from({ length: n }, (_, i) => i);
  const r = sfc32(hashSeed(seed, 'spots', round));
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  return drill.start.spots[order[idx % n]];
}

export function parseSolKey(key: string): SolutionId | null {
  const p = key.split(':');
  const [family, game, fmt, d, extra] = p;
  if (!['hu', 'mw', 'rc', 'td'].includes(family) || (fmt !== 'cash' && fmt !== 'mtt')) return null;
  const sol = { family, game, fmt, depth: Number(d) } as SolutionId;
  if (family === 'hu') sol.src = extra === 'pre' ? 'pre' : 'full';
  if (family === 'mw') sol.seats = Number(extra) || 6;
  return Number.isFinite(sol.depth) ? sol : null;
}

export class PracticeSession {
  readonly drill: Drill;
  readonly seed: number;
  private deps: SessionDeps;
  private view: SessionView;
  private subs = new Set<() => void>();
  private snapshots: Snapshot[] = [];
  private retryNext = false;
  private decisionStart = 0;
  private busy = false;
  private pendingAct: Promise<void> | null = null;
  private disposed = false;

  constructor(drill: Drill, seed: number, deps: SessionDeps) {
    this.drill = drill;
    this.seed = seed >>> 0;
    this.deps = deps;
    const id = deps.newId('session');
    this.view = {
      status: 'loading', error: null, env: null, sol: null, hand: null, record: emptySession(id, drill, this.seed, deps.now()),
      feedback: null, feedbackIdx: -1, paused: false, revealed: false, canRewind: false, streak: 0, bestStreak: 0, scores: [], hands: [],
      note: null, handNo: 0, total: drill.mode.handsPerSession, processing: false,
    };
  }

  subscribe = (cb: () => void): (() => void) => { this.subs.add(cb); return () => { this.subs.delete(cb); }; };
  getSnapshot = (): SessionView => this.view;
  dispose(): void { this.disposed = true; this.subs.clear(); }

  private set(p: Partial<SessionView>): void {
    if (this.disposed) return;
    this.view = { ...this.view, ...p };
    this.subs.forEach((cb) => cb());
  }

  /** Deals the first hand. */
  start(): Promise<void> { return this.deal(0); }

  /** Next hand (Space / N after a hand ended, or skip before answering). */
  async next(): Promise<void> {
    if (this.pendingAct) await this.pendingAct;
    const v = this.view;
    if (this.busy || v.status === 'loading' || v.status === 'dealing') return;
    if (v.hand && v.hand.status === 'hero') {
      if (v.paused) { this.set({ paused: false, feedback: null, feedbackIdx: -1 }); this.decisionStart = this.deps.now(); return; }
      this.skip();
      return;
    }
    if (v.total != null && v.handNo >= v.total) { this.set({ status: 'complete' }); return; }
    await this.deal(v.handNo);
  }

  private async deal(idx: number): Promise<void> {
    this.busy = true;
    this.set({ status: this.view.env ? 'dealing' : 'loading', note: null });
    try {
      const spot = spotFor(this.drill, this.seed, idx);
      const sol = spot ? parseSolKey(spot.solKey) : solOf(this.drill, depthFor(this.drill, this.seed, idx));
      if (!sol) throw new Error(`Unknown solution ${spot?.solKey}`);
      const env = await this.deps.loadEnv(sol);
      const res = await beginHand(env, this.drill, { idx, sessionSeed: this.seed, depth: sol.depth, spot });
      if (!res.ok) { this.set({ status: 'error', error: res.reason, env, sol }); return; }
      this.snapshots = [];
      this.retryNext = false;
      this.decisionStart = this.deps.now();
      this.set({ status: 'play', error: null, env, sol, hand: res.hand, feedback: null, feedbackIdx: -1, paused: false, revealed: false, canRewind: false, handNo: idx + 1 });
    } catch (e) {
      this.set({ status: 'error', error: e instanceof Error ? e.message : String(e) });
    } finally { this.busy = false; }
  }

  /** H: reveal the solution for this decision (unscored). */
  reveal(): void { if (this.view.hand?.status === 'hero' && !this.view.paused) this.set({ revealed: true }); }

  /** The hero's answer. An answer arriving while the previous one is processed runs after it (against the new state). */
  act(choice: HeroChoice, extra: { hinted?: boolean; timeoutText?: string } = {}): Promise<void> {
    const prev = this.pendingAct;
    const p = (prev ? prev.catch(() => undefined).then(() => this.actInner(choice, extra)) : this.actInner(choice, extra)).finally(() => { if (this.pendingAct === p) this.pendingAct = null; });
    this.pendingAct = p;
    return p;
  }

  /** True while an answer or a deal is in flight (the route queues keys meanwhile). */
  isBusy(): boolean { return this.busy || this.pendingAct != null; }

  private async actInner(choice: HeroChoice, extra: { hinted?: boolean; timeoutText?: string }): Promise<void> {
    const v = this.view;
    const env = v.env;
    if (this.busy || !env || !v.hand || v.hand.status !== 'hero' || v.paused) return;
    this.busy = true;
    this.set({ processing: true });
    try {
      const before = v.hand;
      const next = await heroAct(env, before, choice, {
        ms: this.deps.now() - this.decisionStart, revealed: v.revealed, hinted: extra.hinted, retried: this.retryNext, timeout: !!extra.timeoutText,
      });
      if (next === before) { this.set({ processing: false }); return; }
      this.snapshots.push({ hand: before, feedback: v.feedback, feedbackIdx: v.feedbackIdx });
      this.retryNext = false;
      this.afterAct(env, next, extra.timeoutText ?? null);
    } finally { this.busy = false; if (this.view.processing) this.set({ processing: false }); }
  }

  private afterAct(env: EngineEnv, hand: HandState, note: string | null): void {
    const v = this.view;
    let record = v.record;
    let { streak, bestStreak } = v;
    const scores = [...v.scores];
    const from = v.hand && v.hand.idx === hand.idx ? v.hand.decisions.length : 0;
    const newDecisions = hand.decisions.slice(from);
    newDecisions.forEach((d, j) => {
      record = accumulateDecision(record, d);
      if (d.grade != null && d.score != null) {
        scores.push(d.score);
        streak = d.grade === 'best' || d.grade === 'good' ? streak + 1 : isMistake(d.grade) ? 0 : streak;
        bestStreak = Math.max(bestStreak, streak);
      }
      this.deps.onDecision?.(d, hand, hand.decInfo[from + j]?.cards ?? null);
    });
    for (const u of hand.unscoredExtra.slice(v.hand?.unscoredExtra.length ?? 0)) if (u) record = { ...record, unscored: { ...record.unscored, [u]: (record.unscored[u] ?? 0) + 1 } };
    // the decision the hero just made (auto-pats come after it)
    const lastHero = [...hand.decisions].reverse().findIndex((d) => d.unscored !== 'autopat');
    const fbIdx = lastHero < 0 ? hand.decisions.length - 1 : hand.decisions.length - 1 - lastHero;
    const fb = hand.decisions[fbIdx] ?? null;
    let paused = false;
    let hands = v.hands;
    if (hand.status === 'ended') {
      const firstEnd = v.hand?.status !== 'ended' && !v.hands.some((h) => h.idx === hand.idx);
      if (firstEnd) record = { ...record, hands: record.hands + 1, endedAt: this.deps.now() };
      const sol = v.sol as SolutionId;
      const prev = v.hands.find((h) => h.idx === hand.idx);
      const rec = toHandRecord(env, hand, record.id, sol, this.deps.now(), prev?.id ?? this.deps.newId('hand'));
      hands = [...v.hands.filter((h) => h.idx !== hand.idx), rec];
      this.deps.onHand?.(rec);
      this.deps.onSession?.(record);
    } else {
      const p = this.drill.mode.pauseAfter;
      paused = fb != null && (p === 'each' || (p === 'mistake' && (isMistake(fb.grade) || fb.unscored === 'timeout')));
      this.decisionStart = this.deps.now();
    }
    this.set({ hand, record, feedback: fb, feedbackIdx: fbIdx, paused, revealed: false, canRewind: this.snapshots.length > 0, streak, bestStreak, scores, hands, note, processing: false });
  }

  /** Space before answering: skipped (unscored), then the next hand. */
  skip(): void {
    const v = this.view;
    if (!v.env || !v.hand || v.hand.status !== 'hero') return;
    const ended = skipHand(v.env, v.hand, this.deps.now() - this.decisionStart);
    this.afterAct(v.env, ended, null);
    void this.next();
  }

  /** Timebank expiry. */
  async timeout(): Promise<void> {
    const v = this.view;
    if (!v.env || !v.hand || v.hand.status !== 'hero' || v.paused) return;
    const t = timeoutChoice(v.env, v.hand);
    if (t) await this.act(t.choice, { timeoutText: t.text });
  }

  /**
   * Z: restore the state before the last hero decision; the new answer is recorded as `retried` (unscored). Rule: the
   * replaced decision(s) stay counted in the session and are kept in the hand's record (`HandState.superseded`), so
   * the session counters, Stats and Review agree.
   */
  rewind(): boolean {
    if (this.pendingAct) { void this.pendingAct.then(() => { this.rewind(); }); return true; }
    const snap = this.snapshots.pop();
    if (!snap) return false;
    this.retryNext = true;
    this.decisionStart = this.deps.now();
    const cur = this.view.hand;
    const pos = snap.hand.decisions.length;
    const replaced = cur && cur.idx === snap.hand.idx ? cur.decisions.slice(pos).map((d) => ({ pos, d })) : [];
    const superseded = [...(cur && cur.idx === snap.hand.idx ? cur.superseded : snap.hand.superseded), ...replaced];
    this.set({ hand: { ...snap.hand, superseded }, feedback: null, feedbackIdx: -1, paused: false, revealed: false, canRewind: this.snapshots.length > 0, note: 'Rewind: choose again (unscored)' });
    return true;
  }

  /** Continue after "Stop for feedback". */
  resume(): void { if (this.view.paused) { this.decisionStart = this.deps.now(); this.set({ paused: false }); } }

  /** ↺ in the rail: clears the session counters only (history untouched). Returns the previous record for Undo. */
  resetCounters(): SessionRecord {
    const prev = this.view.record;
    this.set({ record: { ...emptySession(prev.id, this.drill, this.seed, prev.startedAt), hands: 0 }, scores: [], streak: 0, bestStreak: 0 });
    return prev;
  }
  restoreCounters(r: SessionRecord, scores: number[], streak: number, bestStreak: number): void { this.set({ record: r, scores, streak, bestStreak }); }
}
