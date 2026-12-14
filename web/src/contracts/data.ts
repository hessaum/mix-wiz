// Shared contract (SPEC §4.2), written by WP0a. A change here must keep every consumer compiling.
import type { Family, Fmt, GameSlug, SolutionId, SolutionKey } from './ids.ts';
import type { StudyQuery } from './route.ts';
import type { NodeInfo, NodeView, OffPathClass, PathStep, TreeAdapter } from './node.ts';

export type ResStatus = 'idle' | 'loading' | 'ready' | 'error' | 'missing';
export interface Res<T> { status: ResStatus; data: T | null; prev: T | null; error?: string; progress?: { loaded: number; total: number | null }; retry(): void }
export interface CatalogEntry { sol: SolutionId; key: SolutionKey; file: string; companions: string[]; bytesHint: number | null;
  caps: { full?: boolean; limp?: boolean; postDraw?: boolean; equivalentTo?: SolutionKey[];
    /** Multiway: post-draw betting in blind-vs-blind pots only (contract C `limp.post_draw_bvb`). */ postDrawBvb?: boolean;
    /** HU: the opener may open-jam at the root. */ openJam?: boolean;
    /** HU: nominal pre-draw sizes from the file (contract A `sizes`); absent = the legacy lattice. */
    sizes?: { open_to?: number; three_bet_to?: number; four_bet_to?: number; iso_to?: number | number[]; iso_3bet_to?: number; iso_big_3bet_to?: number; open_jam?: boolean; three_bet_small_to?: number; four_bet_small_to?: number; three_bet_jam?: boolean };
    /** Multiway: in-band open sizes ("to", bb) per seat label (contract C `open_sizes_by_seat`); absent = legacy 2 / 3. */
    openSizesBySeat?: Record<string, number[]> } }
export interface CatalogApi {
  loaded(f: Family): boolean; list(f: Family, filter?: Partial<SolutionId>): CatalogEntry[]; has(sol: SolutionId): boolean;
  games(f: Family): GameSlug[]; fmts(f: Family, game: GameSlug, seats?: number): Fmt[];
  depths(f: Family, game: GameSlug, fmt: Fmt, seats?: number): number[]; seats(game: GameSlug): number[];
}
export interface SnapChange { field: keyof SolutionId | 'line'; from: unknown; to: unknown; reason: string }
export interface CardModel { pre_prior: number[]; transition: { t: number[][][] }; equity: { share: number[][] }; transition_post?: { t: number[][][] }; abstraction_version: number }
export interface ClassLayout { rows: number; cols: number; cells: (string | null)[]; rowLabels?: string[]; colLabels?: string[]; kind: 'grid' | 'ladder' }
export interface DeriveApi {
  reachAlong(path: PathStep[], seat: number): { pre: Float64Array | null; post: Float64Array | null; model: boolean };
  offPath(path: PathStep[]): OffPathClass;
  mix(nodeId: string, reach: Float64Array | null): number[];         // per display action
  actionEv(nodeId: string, reach: Float64Array | null): (number | null)[];
  nodeEv(nodeId: string, reach: Float64Array | null): number | null;
  oppDrawProbs(path: PathStep[]): { seat: number; probs: (number | null)[]; current: 0 | 1 | 2 | 3 | null; partial: boolean }[];
  matchup(oopDrawNodeId: string): { k: number; m: number; p: number; nodeId: string | null; offPath: OffPathClass; oopEv: number | null; oopBet: number | null }[];
  info(path: PathStep[]): NodeInfo;
}
export interface FilterState { classes?: string[]; exclude?: string[]; kind?: ('made' | 'draw' | 'trash')[]; actions?: string[]; mixedOnly?: boolean; closeBb?: number | null; hideOff?: boolean; showFallback?: boolean; keyRanks?: number[]; scaling?: 'range' | 'full';
  /** §2.3.7 Pattern filter (rank pattern text) and whether it excludes matches. */ pattern?: string; patternExclude?: boolean }
export interface StudyCtx { sol: SolutionId; adapter: TreeAdapter; derive: DeriveApi; path: PathStep[]; node: NodeView; info: NodeInfo;
  reachHero: Float64Array | null; reachOpp: Float64Array | null; q: StudyQuery; setQuery(next: Partial<StudyQuery>, opts?: { push?: boolean }): void }
