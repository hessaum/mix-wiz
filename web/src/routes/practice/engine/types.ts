// Practice engine types (SPEC §2.9.3–§2.9.9). Pure; the browser data services live in services.ts.
import type { CardModel, DeriveApi } from '../../../contracts/data.ts';
import type { Family, GameSlug, SolutionKey } from '../../../contracts/ids.ts';
import type { PathStep, Street, TreeAdapter } from '../../../contracts/node.ts';
import type { DecisionRecord, Drill, HandRecord } from '../../../contracts/practice.ts';

/** Real-card services (worker + `.bin`); every call may resolve null when unsupported. */
export interface DealSvc {
  /** A real hand of a pre class (display index) or a post tier ("final tier is row"). */
  sampleHand(game: GameSlug, kind: 'pre' | 'post', row: number, seed: number, dead: string[]): Promise<string[] | null>;
  /** Pre class (display index) and post tier of a real hand. */
  classify(game: GameSlug, cards: string[]): Promise<{ pre: number | null; post: number | null }>;
  /** Keep options ranked by card-model equity (best first); `k` restricts the discard count. */
  rankKeeps(game: GameSlug, hand: string[], dead: string[], k: number | null, oppPost: number[] | null, share: number[][] | null): Promise<KeepOption[] | null>;
}
export interface KeepOption { keep: string[]; discard: string[]; k: number; equity: number }

/** Everything the engine needs for one solution. */
export interface EngineEnv {
  solKey: SolutionKey;
  family: Family;
  game: GameSlug;
  adapter: TreeAdapter;
  derive: DeriveApi | null;
  /** Post-draw transition / showdown model (own game; TD deuce/a5: the HU model, `borrowed`). */
  cardModel: CardModel | null;
  cardModelBorrowed: boolean;
  /** Real cards (hu, mw, rc; TD only after verify-td). False: class-level dealing with illustrative cards. */
  realCards: boolean;
  deal: DealSvc | null;
  /** class_examples[game] (illustrative hands for class-level dealing). */
  examples: Record<string, string[]> | null;
  /** `solutionHash(adapter)` from @data, written as `HandRecord.fileHash` (Review's stale-solution notice). */
  fileHash?: string;
  /** Resolves a saved Lab range (`$saved:<id>`) of `game` to its text at call time; null when unknown or another game's. */
  savedRange?(id: string, game: GameSlug): string | null;
}

export interface SeatSim {
  seat: number;
  /** Pre-space class (index into rowsFor('pre')). */
  preRow: number | null;
  /** Post-space tier (index into rowsFor('post')); null until the seat's draw resolves it. */
  postRow: number | null;
  draws: number[];
  folded: boolean;
  invested: number;
  lastAction?: string;
}

export interface TableLineEntry { seat: number; label: string; street: Street; token: string; forced?: boolean }

/** A found start: the path to the hero's first decision and the class-level state of every seat. */
export interface StartFound { path: PathStep[]; nodeId: string; seats: SeatSim[]; line: TableLineEntry[]; pot: number; attempts: number; spotHand?: string[] | null }

export interface DiscardCheck { k: number; userKeep: string[]; bestKeep: string[]; bestDiscard: string[]; bestK: number; userEq: number | null; bestEq: number | null; source: 'model' | 'heuristic' }

export interface HandState {
  idx: number;
  handSeed: number;
  solKey: SolutionKey;
  heroSeat: number;
  path: PathStep[];
  nodeId: string;
  seats: SeatSim[];
  pot: number;
  line: TableLineEntry[];
  heroCards: string[] | null;
  cardsKind: 'real' | 'illustrative' | 'none';
  /** Cards no longer in the deck (hero discards). */
  dead: string[];
  heroDraws: HandRecord['draws'];
  heroClassStart: string;
  startStreet: Street;
  decisions: DecisionRecord[];
  /** Per decision index: keep info for draws ("kept 8-5-3-2 (card-model pick)") and the cards-mode Discard check. */
  drawInfo: Record<number, { keep: string[]; pick: 'model' | 'heuristic' | 'user'; check?: DiscardCheck; k?: number }>;
  /**
   * Per decision index: what the hero held and chose at decision time (cards before any draw of that decision, the
   * clicked group label in Simple / Grouped, the submitted distribution in frequency input). Deck spots, Study pins,
   * "+ Drill this" and the feedback use these, never the post-action state.
   */
  decInfo: Record<number, DecisionInfo>;
  /**
   * Decisions replaced by Rewind (Z), each with the index of the decision it preceded. They were counted in the
   * session counters, so the persisted HandRecord keeps them too (placed just before their replacement).
   */
  superseded: { pos: number; d: DecisionRecord }[];
  /** Hero decisions taken (for spot / street mode termination). */
  heroActs: number;
  status: 'hero' | 'ended';
  end: HandRecord['end'] | null;
  /** Text of the hand-end card ("Opponent (solver, class-level): Pat 9 → stood pat → tier 9-low"). */
  villainText: string[];
  /** Extra end-card lines (off-tree, pruned, closed, …). */
  endNotes: string[];
  /** Unscored entries recorded for the cut-off remainder of the hand (pruned lines). */
  unscoredExtra: DecisionRecord['unscored'][];
  depth: number;
  drill: Drill;
}

export interface DecisionInfo { cards: string[] | null; clicked?: string; dist?: number[] }

export type HeroChoice =
  | { kind: 'action'; key: string }                    // concrete action key or a group key (Simple / Grouped)
  | { kind: 'draw'; discard: number[] }                 // cards mode: indices into heroCards
  | { kind: 'drawCount'; k: 0 | 1 | 2 | 3 }             // count mode
  | { kind: 'freq'; dist: number[] };                   // frequency input
