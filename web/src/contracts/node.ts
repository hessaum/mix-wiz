// Shared contract (SPEC §4.2), written by WP0a. A change here must keep every consumer compiling.
import type { SolutionId, SolutionKey } from './ids.ts';
import type { StudyTab, ViewMode, ReportKind } from './route.ts';
import type { Certificate } from './cert.ts';
import type { CardModel } from './data.ts';

export type Street = 'pre' | 'draw1' | 'bet1' | 'draw2' | 'bet2' | 'draw3' | 'bet3';
export type ActionFamily = 'fold' | 'passive' | 'aggressive' | 'allin' | 'draw';
/**
 * What an action leads to. `terminal`: the hand is over (fold win / showdown); `closed`: the source stops here (mw: the
 * all-in draw-equity leaf; hu pre: post-draw not in this source); `pruned`: the line CONTINUES in the solver but its
 * child was not exported (reach below the exporter threshold) — never a pot-ending leaf or a showdown.
 */
export type ChildState = 'node' | 'terminal' | 'pruned' | 'closed' | 'empty';
export interface ActionView {
  key: string;            // 'fold','check','call','limp','open','iso','3bet','4bet','raise:7.5','bet:75','allin','pat','d1','d2','d3'
  token: string;          // line token (§1.3.2)
  label: string;          // NL: from data ('Bet 6.6 (75% pot)', 'Raise to 3bb', 'Draw 1'); TD: synthesized FL wording ('Bet 1', 'Raise to 2', '3-bet to 3', 'Cap 4')
  short: string;          // ≤ 6 chars ('B75', 'R3', 'D1', 'Pat'; TD 'X','B','C','R','3B','CAP')
  family: ActionFamily;
  level: number;          // aggressive 1..6 | 7 = all-in; draw 0..3; passive/fold 0
  sizeBb: number | null;  // 'to' amount where meaningful
  potPct: number | null;  // NL bets: parsed from label; always null for TD
  srcIdx: number;         // column in the source strategy/ev arrays
  child: {
    state: ChildState; id: string | null;
    /**
     * `pruned` children only, when known: what the not-exported line goes on to. 'draw': the action closes the
     * pre-draw betting and the pot goes on to the draw (multiway: a blind-vs-blind pot entering the post-draw subgame).
     */
    continues?: 'draw';
    /** `pruned` children only: the exporter marked the action `pruned: true` (multiway; authoritative over inference). */
    flagged?: true;
  };
}
export type RowStatus = 'on' | 'off' | 'impossible' | 'fallback';
export interface RowInfo { key: string; label: string; short: string; space: 'pre' | 'post'; kind?: 'made' | 'draw' | 'trash' }
export type NodeNote =
  | 'srp-only' | 'ip-averaged-over-oop-draw' | 'pooled-summary' | 'flat-table-merged-sizes' | 'legacy-purified'
  | 'raw-tree-not-purified' | 'class-level-abstraction' | 'post-tier-model' | 'pruned-actions-present'
  | 'all-actions-pruned' | 'late-draw-pat-only' | 'mw-equity-leaf' | 'mw-pruned-children' | 'borrowed-priors' | 'borrowed-post-model' | 'no-priors' | 'preview';
export interface NodeView {
  id: string; street: Street; kind: 'bet' | 'draw' | 'terminal';
  actor: { seat: number; label: string } | null;
  potBb: number | null; toCallBb: number | null; betUnitBb?: number; raisesLeft?: number;
  rows: RowInfo[];               // display order (classes[] / pre_classes[] order, or m0..mN numeric)
  actions: ActionView[];         // display order: aggressive by size desc (all-in first) … passive … fold; draws Pat→D3
  strategy: number[][];          // [row][displayAction]  (legacy files already purified by the loader)
  ev: number[][] | null;         // [row][displayAction] bb; NaN where shown as "—"
  rowStatus: RowStatus[];
  forced?: boolean;
  notes: NodeNote[];
  terminal?: { reason: 'fold' | 'showdown' | 'allin-leaf' | 'unknown' };
  betting?: { invested: number[]; betTo: number; active: boolean[]; toAct: number; anteBb: number };   // mw: simulated state (§4.4.3)
}
export interface PathStep { nodeId: string; actionIdx: number; token: string }
export interface SeatInfo { idx: number; label: string; stackBb: number }
export interface Capabilities {
  ev: boolean; priors: 'file' | 'borrowed' | 'none'; postModel: boolean; equity: 'research' | 'model' | 'both' | 'none';
  views: ViewMode[]; tabs: StudyTab[]; reports: ReportKind[]; grading: 'ev' | 'freq'; oppDrawSelector: 'full' | 'partial' | 'none';
}
export interface ResolveResult { path: PathStep[]; nodeId: string; consumed: number; status: 'ok' | 'partial' }
export interface TreeAdapter {
  sol: SolutionId; key: SolutionKey; file: string; rootId: string; seats: SeatInfo[];
  rowsFor(space: 'pre' | 'post'): RowInfo[];
  priors(): number[] | null;                   // pre space, aligned with rowsFor('pre'); 0 for impossible
  node(id: string): NodeView | null;           // memoized (LRU 512)
  children(id: string): { action: ActionView; childId: string | null }[];
  parentOf(id: string): { parentId: string; actionIdx: number } | null;
  resolve(tokens: string[]): ResolveResult;
  tokensOf(path: PathStep[]): string[];        // canonical writer (§1.3.2)
  certificates: Certificate[];
  capabilities: Capabilities;
  cardModel?: CardModel | null;                // attached lazily by derive when needed
}
export type OffPathClass = 'on' | 'A' | 'B' | 'C';
export interface NodeInfo {
  node: NodeView; offPath: OffPathClass; actorLabel: string; position: 'IP' | 'OOP' | null;
  potBb: number | null; toCallBb: number | null; potOdds: number | null; effStackBb: number | null;
  drawHistory: { seat: number; label: string; draws: number[] }[]; drawsRemaining?: number;
  reachBySeat: { seat: number; label: string; reach: number; model: boolean }[]; anteNote: boolean;
}
