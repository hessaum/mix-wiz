// Shared contract (SPEC §4.2), written by WP0a. A change here must keep every consumer compiling.
import type { Family, Fmt, GameSlug, HuSrc, SolutionId, SolutionKey } from './ids.ts';
import type { Route } from './route.ts';
import type { OffPathClass, Street } from './node.ts';

export type Grade = 'best' | 'good' | 'slip' | 'miss' | 'blunder' | 'off';
export type Unscored = 'revealed' | 'skipped' | 'offpath' | 'retried' | 'autopat' | 'pruned' | 'fallback' | 'hinted' | 'timeout';
export interface Drill {
  id: string; version: 1; name: string; description?: string; tags: string[]; builtIn?: boolean; createdAt: number; updatedAt: number;
  sol: { family: Family; game: GameSlug; fmt: Fmt; depths: number[]; seats?: number; src?: HuSrc };
  start: { kind: 'root' } | { kind: 'line'; tokens: string[] } | { kind: 'street'; street: Street; potTypes?: string[]; oppDraw?: (0 | 1 | 2 | 3)[] }
       | { kind: 'spots'; spots: { solKey: SolutionKey; tokens: string[]; rowKey?: string; hand?: string; seed?: number }[] };
  hero: { seats: string[]; alternate: boolean };
  villainFilter?: { drawCounts?: (0 | 1 | 2 | 3)[] };
  hands: { classes: string[]; range?: string /* handDsl text or '$saved:<id>' */; closeOnly: boolean; closeBb: number; mixedOnly: boolean; trimTop: number; trimBottom: number; showClassLabel: boolean };
  mode: { game: 'spot' | 'street' | 'full'; difficulty: 'simple' | 'grouped' | 'standard'; drawInput: 'count' | 'cards'; input: 'actions' | 'frequency'; rng: 'off' | 'high' | 'low';
          pauseAfter: 'each' | 'mistake' | 'never'; learning: boolean; autoNext: 'off' | 'instant' | '1s' | '3s'; timebank: 0 | 15 | 30; handsPerSession: number | null };
  display: { hints: boolean; resultsImmediately: boolean; showRng: boolean; showStreak: boolean; showVillainRange: boolean; showDrawOdds: boolean; hiddenInfo?: ('strategy' | 'ranges' | 'hand' | 'history')[] };
}
export interface DecisionRecord { solKey: SolutionKey; tokens: string[]; nodeId: string; street: Street; seat: number; rowKey: string;
  options: { key: string; label: string; freq: number; ev: number | null }[]; chosen: string; gradedAs: string; chosenDiscard?: string[];
  target: string; rngRoll?: number; grade: Grade | null; basis: 'ev' | 'freq' | 'freqInput'; unscored?: Unscored; score: number | null;
  lossBb: number | null; lossPct: number | null; freqDiff: number | null /* f* − f, 0..1; TVD in frequency input */; decisionType: 'draw' | 'bet';
  potBb: number | null; offPath: OffPathClass; matchedSize?: string; close?: { a: string; b: string; deltaBb: number | null }; ms: number }
export interface HandRecord { id: string; source: 'practice' | 'manual' | 'paste'; sessionId: string | null; starred?: boolean; idx: number; sol: SolutionId; seed: number | null;
  heroSeat: number; heroCards: string[] | null; heroClassStart: string; draws: { round: number; discarded: string[]; drawn: string[] }[];
  villains: { seat: number; classLabel: string; tierLabel?: string; drawCounts: number[] }[]; decisions: DecisionRecord[];
  end: { kind: 'fold' | 'showdown' | 'leaf' | 'pruned' | 'offtree' | 'skipped' | 'partial'; heroNetBb: number | null; text: string };
  partialReason?: string; status?: 'analyzed' | 'partial' | 'unsupported'; rawText?: string; at: number; fileHash?: string }
export interface SessionRecord { id: string; drill: Drill; seed: number; startedAt: number; endedAt?: number; hands: number; decisions: number;
  graded: { ev: number; freq: number }; scoreSum: number; lossSumBb: number; lossPctSum: number; freqDiffSum: number; mistakes: number; mistakeLossBb: number;
  byType: Record<'draw' | 'bet', { graded: number; scoreSum: number; lossSumBb: number; freqDiffSum: number; mistakes: number }>;
  grades: Partial<Record<Grade, number>>; unscored: Partial<Record<Unscored, number>> }
export interface HistoryStore { available(): Promise<boolean>; putSession(s: SessionRecord): Promise<void>; putHand(h: HandRecord): Promise<void>;
  listHands(q: { from?: number; to?: number; game?: GameSlug; source?: 'practice' | 'manual' | 'paste'; sessionId?: string; starred?: boolean; limit?: number }): Promise<HandRecord[]>;
  deleteHands(ids: string[]): Promise<void>; setStarred(id: string, v: boolean): Promise<void>;
  getHand(id: string): Promise<HandRecord | null>; listSessions(limit?: number): Promise<SessionRecord[]>; exportAll(): Promise<string>; importAll(json: string): Promise<number>; count(): Promise<number> }
export interface LeakRow { stat: string; scope: string; user: number; solver: number; n: number; lowSample: boolean; study: Route; drill: Drill;
  facing?: string[];                                    // available facing variants, e.g. ['vs-open','vs-3bet']
  breakdown: { dim: 'seat' | 'oppDraw' | 'class'; key: string; user: number; solver: number; n: number }[];
  worst: { handId: string; decisionIdx: number }[];     // top 10 by lossBb (EV) or lowest score (freq)
  filter: string }                                     // Review › Hands filter that shows the stat's hands
