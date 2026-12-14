// Types shared by the Review kit and the review route (the route implements `ReviewEngine` over routes/review/analyze.ts
// and the history store; the kit stays presentational). Owner: WP6.
import type { ActionView, DecisionRecord, HandRecord, NodeView, OffPathClass, SolutionId, TreeAdapter } from '@contracts';
import type { ParsedHandText } from '@domain';

/** Input of one analysis (mirrors routes/review/analyze.ts `AnalyzeInput`). */
export interface ReviewAnalyzeInput {
  id: string;
  source: 'manual' | 'paste';
  sol: SolutionId;
  heroSeat: number;
  heroCards: string[] | null;
  heroClass: string | null;
  heroTiers: (string | null)[];
  line: string[];
  draws: HandRecord['draws'];
  villains?: HandRecord['villains'];
  end?: HandRecord['end'];
  at: number;
  rawText?: string;
  notes?: string[];
  /** Per written token: marked "(hero)" in a pasted text (unmarked hero-seat steps were played by the drill). */
  heroFlags?: boolean[];
}

export interface ReviewStep {
  lineIdx: number;
  token: string;
  isHero: boolean;
  /** Hero-seat step played by the drill (not marked "(hero)" in the pasted text): shown, not graded. */
  preset?: boolean;
  outside: boolean;
  action?: { label: string } | null;
  matchedSize?: string;
  offPath: OffPathClass;
  graded: boolean;
  reason?: string;
  decision?: DecisionRecord;
}

export interface ReviewAnalysis {
  hand: HandRecord;
  status: 'analyzed' | 'partial' | 'unsupported';
  reasons: string[];
  steps: ReviewStep[];
  graded: number;
  heroSteps: number;
}

/** A written line placed in the tree. `line` is the line with `@POS` expanded into folds; nodes / actions align with it. */
export interface ReviewWalk { line: string[]; /** Index of each `line` token in the written line. */ src: number[]; nodes: NodeView[]; actions: ActionView[]; consumed: number }

export interface ReviewEngine {
  /** Loads (and caches) the tree of a solution. */
  adapter(sol: SolutionId): Promise<TreeAdapter>;
  /** Places a written line in the tree (nearest sizes). */
  walk(adapter: TreeAdapter, line: readonly string[]): ReviewWalk;
  analyze(input: ReviewAnalyzeInput): Promise<ReviewAnalysis>;
  /** Analysis input of a parsed paste (null when the parse failed). */
  fromParsed(p: ParsedHandText, id: string): ReviewAnalyzeInput | null;
  /** Saves hands to history (source manual / paste). */
  save(hands: HandRecord[]): Promise<void>;
}
