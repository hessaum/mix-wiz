// Shared contract (SPEC §4.2), written by WP0a. A change here must keep every consumer compiling.
import type { GameSlug, SolutionKey } from './ids.ts';

export type DrawPolicy = { kind: 'pat' } | { kind: 'fixed'; k: 0 | 1 | 2 | 3 } | { kind: 'keep'; keep: string[] }
  | { kind: 'solver'; sol: SolutionKey; tokens: string[]; seat: number } | { kind: 'maxEquity' }
  | { kind: 'natural' }                                  // default for classes/ranges when dr ≥ 1 (§2.8)
  | { kind: 'heuristic'; id: 'break9' | 'neverBreak8' | 'pat10' };
type PlayerBase = { policy: DrawPolicy | null /* null = default per §2.8 */; history?: (0 | 1 | 2 | 3)[] };
export type PlayerSpec = (PlayerBase & { kind: 'hand'; cards: string[]; discards?: string[] }) | (PlayerBase & { kind: 'classes'; classes: { key: string; weight: number }[] })
  | (PlayerBase & { kind: 'range'; text: string }) | (PlayerBase & { kind: 'node'; sol: SolutionKey; tokens: string[]; seat: number });
export type Clause =
  | { p: number; pred: 'classAt'; classes: string[] } | { p: number; pred: 'tierAfter'; round: number; tierAtMost: number }
  | { p: number; pred: 'contains'; rank: number } | { p: number; pred: 'drew'; round: number; k: 0 | 1 | 2 | 3 };
export type Question = 'equity' | 'tiers' | 'eqDist' | 'bestDiscard' | 'nextDraw' | 'classTable' | 'howOften' | 'research';
export interface EquityRequest { game: GameSlug; players: PlayerSpec[]; drawsRemaining: 0 | 1 | 2 | 3; dead: string[]; method: 'auto' | 'exact' | 'mc'; questions: Question[];
  howOften?: { player: number; clauses: Clause[] }; require?: Clause[]; budget: 50000 | 200000 | 1000000; comparePolicy?: { player: number; policy: DrawPolicy } }
export interface DiscardRank { keep: string[]; discard: string[]; k: number; equity: number; se: number | null; pAtMost?: number }
export interface EquityResult { method: 'exact' | 'mc' | 'tier-model'; samples: number; se: number | null;
  players: { equity: number; win: number; tie: number; scoop?: number; halfLow?: number; halfHigh?: number; tiers?: number[]; howOften?: number }[];
  bestDiscard?: DiscardRank[]; classTable?: { key: string; equity: number }[]; policyText: string[]; warnings: string[];
  eqDist?: { bins: number[] /* 20 buckets of P1 equity, sums to 1 */ };
  nextDraw?: { rank: number; suit: number | null; tier: number /* -1 = not catchable */; equity: number /* NaN when not catchable */; p?: number /* catch probability, Σp = 1 */ }[];
  nextDrawKeep?: string[] /* the kept core the engine used for nextDraw */;
  acceptance?: number /* MC accept rate under history / require clauses */;
  compare?: { policyText: string; equity: number; se: number | null; delta: number } }
export interface SavedRange { id: string; name: string; game: GameSlug; text: string; tags: string[]; source?: { sol: SolutionKey; tokens: string[]; seat: number } }
