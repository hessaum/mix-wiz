// FROZEN CONTRACT (SPEC §3.3 + §4.2 contracts/ui.ts). Every interface of §3.3 verbatim, written by WP0a.
import type * as React from 'react';
import type { ReactElement, ReactNode } from 'react';
import type { Family, GameSlug, SolutionId } from './ids.ts';
import type { DetailTab, Grouping, ReportKind, ViewMode } from './route.ts';
import type { ActionView, NodeInfo, NodeView, OffPathClass, PathStep, RowInfo, Street, TreeAdapter } from './node.ts';
import type { Certificate } from './cert.ts';
import type { CardModel, CatalogApi, ClassLayout, DeriveApi, FilterState, StudyCtx } from './data.ts';
import type { DecisionRecord, Grade, HandRecord, LeakRow } from './practice.ts';

/** Icon names of the inline SVG set in `ds/icons/` (§3.2). */
export type IconName =
  | 'search' | 'chevron-down' | 'chevron-up' | 'chevron-left' | 'chevron-right' | 'swap' | 'pin' | 'eye' | 'eye-off'
  | 'info' | 'warn' | 'lock' | 'dice' | 'play' | 'pause' | 'retry' | 'undo' | 'link' | 'copy' | 'filter' | 'sort'
  | 'expand' | 'collapse' | 'table' | 'chart' | 'matrix' | 'cards' | 'gear' | 'keyboard' | 'close'
  | 'family-hu' | 'family-mw' | 'family-rc' | 'family-td'
  | 'grade-best' | 'grade-good' | 'grade-slip' | 'grade-miss' | 'grade-blunder' | 'grade-off'
  | 'diamond' | 'more' | 'check' | 'plus' | 'minus' | 'help' | 'menu';

// ── ds: layout & overlays ──
export interface PanelProps { title?: ReactNode; actions?: ReactNode; dense?: boolean; scroll?: boolean; id?: string; children: ReactNode }
export interface SplitProps {
  orientation: 'h' | 'v'; sizes: number[]; min?: number[];
  /**
   * The preset that double-click / Enter on a divider restores (weights, normalised like `sizes`). Without it the
   * reset target is the last `sizes` the panes were moved to (in controlled mode that may be a persisted drag).
   */
  defaultSizes?: number[];
  /** localStorage persistence (`mixwiz.split.<key>`) for consumers without a Memory slot. */
  storageKey?: string;
  /** Pane fractions (sum 1) after a drag end, keyboard step or reset; lets consumers persist into `memory.panels` (§2.3.1). */
  onSizes?(sizes: number[]): void;
  children: ReactNode[];
}
export interface DrawerProps { open: boolean; side: 'right' | 'left'; width?: number; title?: ReactNode; onClose(): void; children: ReactNode }
export interface SheetProps { open: boolean; snap?: ('peek' | 'half' | 'full')[]; initial?: 'peek' | 'half' | 'full'; title?: ReactNode; onClose(): void; children: ReactNode }
export interface ModalProps { open: boolean; title: ReactNode; size?: 'sm' | 'md' | 'lg' | 'xl' | 'full'; footer?: ReactNode; initialFocus?: string; onClose(): void; children: ReactNode }
export interface PopoverProps { anchor: HTMLElement | null; open: boolean; placement?: 'bottom-start' | 'bottom' | 'top' | 'right' | 'left'; onClose(): void; children: ReactNode }
export interface TooltipProps { content: ReactNode; delay?: number; children: ReactElement }
export interface ToastApi { show(t: { kind: 'info' | 'warn' | 'error' | 'success'; title: string; body?: string; action?: { label: string; run(): void }; ttlMs?: number }): string; dismiss(id: string): void }
export interface BannerProps { kind: 'info' | 'warn' | 'error'; title: string; body?: ReactNode; action?: { label: string; run(): void }; onDismiss?(): void }
export interface EmptyStateProps { icon?: IconName; title: string; body?: ReactNode; action?: { label: string; run(): void } }
export interface SkeletonProps { shape: 'line' | 'block' | 'matrix' | 'table' | 'card'; rows?: number; cols?: number; width?: number | string; height?: number | string }
// ── ds: controls ──
export interface ButtonProps { variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'action'; size?: 'sm' | 'md' | 'lg'; actionColor?: string; ink?: string; kbd?: string; icon?: IconName; loading?: boolean; disabled?: boolean; disabledReason?: string; title?: string; onClick?(e: React.MouseEvent): void; children?: ReactNode }
export interface IconButtonProps { icon: IconName; label: string; kbd?: string; active?: boolean; size?: 'sm' | 'md'; onClick(): void }
export interface ChipProps { selected?: boolean; disabled?: boolean; disabledReason?: string; swatch?: string; count?: string; glyph?: string; onClick?(): void; onRemove?(): void; children: ReactNode }
export interface SegmentedProps<T extends string> { value: T; options: { value: T; label: ReactNode; disabled?: boolean; reason?: string; kbd?: string }[]; onChange(v: T): void; size?: 'sm' | 'md'; ariaLabel: string }
export interface SelectProps<T extends string> { value: T; options: { value: T; label: string; group?: string; disabled?: boolean; reason?: string }[]; onChange(v: T): void; ariaLabel: string }
export interface ToggleProps { checked: boolean; onChange(v: boolean): void; label: string; disabled?: boolean; disabledReason?: string }
export interface SliderProps { value: number; min: number; max: number; step?: number; marks?: { value: number; label: string }[]; onChange(v: number): void; ariaLabel: string }
export interface StackedInputProps { parts: { key: string; label: string; color: string; ink: string }[]; value: number[]; onChange(v: number[]): void; onSubmit(): void }
export interface TextFieldProps { value: string; onChange(v: string): void; placeholder?: string; error?: string; errorAt?: number; mono?: boolean; prefix?: ReactNode; suffix?: ReactNode; onEnter?(): void; ariaLabel: string }
export interface TabsProps { value: string; tabs: { value: string; label: ReactNode; kbd?: string; disabled?: boolean; reason?: string; badge?: string }[]; onChange(v: string): void; variant?: 'underline' | 'pill' }
export interface KbdProps { keys: string[] }
// ── ds: data display ──
export interface StatTileProps { label: string; value: ReactNode; sub?: ReactNode; tone?: 'good' | 'warn' | 'bad'; tooltip?: ReactNode; compact?: boolean }
export interface FreqBarProps { segments: { key: string; value: number; color: string; ink: string; label?: string; pattern?: 'snow' | 'break' | 'pruned' | 'hatch' }[]; height?: number; showLabels?: 'auto' | 'always' | 'never'; outlineKey?: string; markerAt?: number; ariaLabel: string }
export interface HeatCellProps { value: number | null; scale: 'seq' | 'div'; domain?: [number, number]; format(v: number): string; muted?: boolean }
export interface DataTableProps<R> { rows: R[]; columns: { key: string; header: ReactNode; width?: number | string; align?: 'left' | 'right' | 'center'; sort?: (a: R, b: R) => number; cell(r: R): ReactNode; sticky?: boolean; hideBelow?: 'sm' | 'md' }[]; rowKey(r: R): string; onRowClick?(r: R): void; selectedKey?: string; dense?: boolean; empty?: ReactNode; mobile?: 'cards' | 'scroll'; defaultSort?: { key: string; dir: 'asc' | 'desc' }; footer?: ReactNode }
export interface LegendProps { items: { key: string; label: string; color: string; value?: string; onClick?(): void; active?: boolean }[] }
export interface SparkLineProps { points: number[]; width?: number; height?: number; color?: string }
export interface LineChartProps { series: { key: string; label: string; color: string; points: { x: number; y: number }[] }[]; xLabel: string; yLabel: string; yDomain?: [number, number]; xTicks?: number[]; format?(y: number): string }
export interface HistogramProps { bins: { label: string; value: number; color?: string; hatch?: boolean }[]; cumulative?: boolean; format?(v: number): string; orientation?: 'v' | 'h' }
// ── ds: cards ──
export interface PlayingCardProps { card: string; size?: 'xs' | 'sm' | 'md' | 'lg'; state?: 'normal' | 'selected' | 'discard' | 'dead' | 'dim' | 'new' | 'back'; onClick?(): void; kbd?: string }
export interface HandProps { cards: string[]; size?: PlayingCardProps['size']; discards?: boolean[]; onToggle?(i: number): void; newIdx?: number[]; label?: ReactNode }
export interface CardPickerProps {
  value: string[]; max: 4 | 5; dead?: string[]; game?: GameSlug; layout?: 'grid' | 'compact'; showLiveLabel?: boolean; onChange(cards: string[]): void; onDone?(): void;
  /** "Random from class" (§2.6). ds never calls the worker: the consumer supplies the classes and the sampler (null = no hand). */
  classSampler?: { options: { key: string; label: string }[]; sample(classKey: string, dead: string[]): Promise<string[] | null> };
}
// ── kit (Study / shared composites) ──
export interface CertificateBadgeProps { cert: Certificate; compact?: boolean }                 // the ONLY way to render a metric
export interface EstimateTagProps { kind: 'model' | 'research' | 'est' | 'mc' | 'exact' | 'approx' | 'pooled' | 'examples' | 'preview' | 'borrowed'; detail?: string }
export interface StatusBarProps { file: string | null; bytes: number | null; cached: 'sw' | 'memory' | 'network' | null; iterations?: number; abstraction?: number }
export interface SolutionPickerProps { open: boolean; initial: SolutionId; catalog: CatalogApi; certificatesSeen: Record<string, Certificate[] | undefined>; onOpen(sol: SolutionId): void; onClose(): void }
export interface HopBarProps { sol: SolutionId; catalog: CatalogApi; onHop(next: SolutionId): void; compact?: boolean }
export interface SpotFinderProps { open: boolean; adapter: TreeAdapter; derive: DeriveApi; onJump(tokens: string[]): void; onClose(): void }
export interface DrawMatchupGridProps { adapter: TreeAdapter; derive: DeriveApi; oopDrawNodeId: string; onOpen(tokens: string[]): void }
export interface LineStripProps { adapter: TreeAdapter; path: PathStep[]; current: NodeView; mixAt(nodeId: string): number[]; onTake(stepIndex: number, actionIdx: number): void; onBack(): void; onForward(): void; onRoot(): void; onRandom(): void; variant: 'hu' | 'td'; compact?: boolean }
export interface SeatStripProps { adapter: TreeAdapter; path: PathStep[]; current: NodeView; committed: number[]; potBb: number; onTake(stepIndex: number, actionIdx: number): void; onStartAtSeat(seat: number): void; onRoot(): void; compact?: boolean }
export interface ClassMatrixProps { node: NodeView; layout: ClassLayout; reach: Float64Array | null; view: ViewMode; impTarget?: string | null; perActionEv?: boolean; scale: 'rh' | 'fh' | 'nm'; actionFilter?: string[]; cmp?: [string, string]; diffBase?: NodeView | null; evUnit: 'bb' | 'pot'; potBb: number | null;
  /** Metric of the active view, per row: equity 0..1 for eq/seq/eqr; P(final tier ≤ target) for imp. */
  equity?: (number | null)[] | null; pinned?: string; hovered?: string; handBadge?: { rowKey: string; cards: string[] } | null; hideOff?: boolean; showFallback?: boolean; offPath: OffPathClass; onHover(k: string | null): void; onPin(k: string | null): void; onExpand(k: string): void }
export interface ClassTableProps extends Omit<ClassMatrixProps, 'layout' | 'scale'> { priors: number[] | null; sort?: { key: string; dir: 'asc' | 'desc' }; onSort?(s: { key: string; dir: 'asc' | 'desc' }): void }
export interface ActionsTableProps { node: NodeView; reach: Float64Array | null; grouping: Grouping; sizeUnit: 'bb' | 'pot' | 'sb'; evUnit: 'bb' | 'pot'; filter?: string[]; offPath: OffPathClass; derived?: { snow?: number; brk?: number; nodeEv?: number }; onFilter(keys: string[]): void; onBreakdown(key: string): void }
export interface InfoboxProps { info: NodeInfo; /** `seat` = the clicked seat (§2.3.5); absent = the default opponent. */ onOpenOpponent(seat?: number): void }
export interface PublicDrawBannerProps { info: NodeInfo; selectors: { seat: number; probs: (number | null)[]; current: 0 | 1 | 2 | 3 | null; partial?: boolean; onSelect(k: 0 | 1 | 2 | 3): void }[] }
export interface DetailPanelProps { ctx: StudyCtx; tab: DetailTab; onTab(t: DetailTab): void }   // DetailTab = 'hand' | 'filters' | 'blockers' | 'node'
export interface BlockersTabProps { ctx: StudyCtx; oppSeat: number; onPinRank?(rank: number): void }
export interface RangesTabProps { ctx: StudyCtx; who: 'hero' | 'opp' | 'both'; groupBy: 'classes' | 'kind' | 'eqbucket'; graph: boolean; cumulative: boolean; onChange(p: Partial<{ who: 'hero' | 'opp' | 'both'; groupBy: 'classes' | 'kind' | 'eqbucket'; graph: boolean; cumulative: boolean }>): void }
export interface StrengthProfileProps { rows: RowInfo[]; reach: Float64Array; equity: (number | null)[] | null; stack?: { strategy: number[][]; actions: ActionView[] } | null; mode: 'filled' | 'reach'; metric: 's' | 'ev' | 'eq'; cumulative?: boolean; overlay?: { reach: Float64Array; equity: (number | null)[] | null } | null; onPin?(rowKey: string): void }
export interface CatchMapProps { game: GameSlug; hand: string[]; keep: string[]; dead: string[]; cells: { rank: number; suit: number | null; tier: number | null; mix: number[] | null; equity: number | null; blocked: boolean; /** catch probability (Σp = 1 over live cells) */ p?: number | null }[]; actions: ActionView[] | null; equityBefore: number | null; tag: string }
export interface FilterPanelProps { node: NodeView; reach: Float64Array | null; value: FilterState; onChange(f: FilterState): void; game: GameSlug }
export interface DrawMakesProps { game: GameSlug; rowKey: string; cardModel: CardModel; hand?: string[] | null; cumulative: boolean; onCumulative(v: boolean): void }
export interface OppSensitivityProps { adapter: TreeAdapter; path: PathStep[]; rowKey: string; derive: DeriveApi }
export interface DrawLabProps { game: GameSlug; hand: string[]; ctx: StudyCtx; open: boolean; onClose(): void }
export interface ExampleHandsProps { game: GameSlug; rowKey: string; mode: 'typical' | 'worst' | 'draws'; seed: number }
export interface ScopeNoteProps { family: Family }
// ── practice / review composites ──
export interface GradeChipProps { grade: Grade; basis: 'ev' | 'freq' | 'freqInput'; lossBb?: number | null; lossPct?: number | null }
export interface PokerTableProps { mode: 'play' | 'replay'; state: TableState; onAction?(a: HeroAction): void; onToggleDiscard?(i: number): void; compact?: boolean }
export interface FeedbackStripProps { decision: DecisionRecord; onChange(): void; onStudy(): void; onDrill(): void; onContinue(): void }
export interface HandReplayerProps { hand: HandRecord; step: number; onStep(n: number): void; onStudy(d: DecisionRecord): void; onDrill(d: DecisionRecord): void }
export interface LeakTableProps { rows: LeakRow[]; mode: 'relative' | 'absolute'; deviation: 'all' | 'high' | 'low'; selected?: string; onSelect(r: LeakRow): void; onStudy(r: LeakRow): void; onDrill(r: LeakRow): void }
export interface LeakDrillDownProps { row: LeakRow; facing?: string; onFacing?(f: string): void; onReplay(handId: string, decisionIdx: number): void; onShowAll(): void }
export interface OmniboxProps { open: boolean; onClose(): void }
export interface GameChipProps { value: GameSlug; onChange(g: GameSlug): void; compact?: boolean }
// ── reports ──
export interface ReportFrameProps { kind: ReportKind; metric: 's' | 'ev' | 'eq'; metricsEnabled: Record<'s' | 'ev' | 'eq', string | true>; players: 'hero' | 'opp' | 'both'; actions: Grouping; groupBy: string; groupOptions: { value: string; label: string }[]; highlight: 'none' | 'bg' | 'text'; view: 'chart' | 'table'; sort?: { key: string; dir: 'asc' | 'desc' }; allRow: ReactNode; filteredRow?: ReactNode; onChange(p: Partial<{ metric: 's' | 'ev' | 'eq'; players: 'hero' | 'opp' | 'both'; actions: Grouping; groupBy: string; highlight: 'none' | 'bg' | 'text'; view: 'chart' | 'table'; sort: { key: string; dir: 'asc' | 'desc' } }>): void; overall?: ReactNode; selected?: ReactNode; children: ReactNode }
// ── lab ──
export interface RangeCompositionProps { game: GameSlug; rows: { key: string; label: string; swatch: string; combos: number; share: number; equity: number | null }[]; unit: 'pct' | 'combos'; cumulative: boolean; onToggleUnit(): void; onCumulative(v: boolean): void; onAdd(key: string, exclude: boolean): void;
  /** the dead-card-adjusted denominator of "% dealt" (default Σ combos) */ dealt?: number;
  /** whether the after-Run equity column applies (P1 only; default true) */ showEquity?: boolean }

// ── practice table types (finalized by WP0a, §4.2) ──
export type TablePhase = 'deal' | 'bet' | 'draw' | 'showdown' | 'feedback' | 'done';
export interface TableSeat {
  idx: number; label: string; stackBb: number; investedBb: number; isHero: boolean; folded: boolean; allIn: boolean; toAct: boolean;
  cards: string[] | null;        // null = face down / class-level
  classLabel?: string; drawCounts: number[]; lastAction?: string;
}
export interface TableState {
  seats: TableSeat[];
  pot: number;                   // bb, includes dead ante
  toCall: number | null;         // bb for the hero
  line: { seat: number; label: string; street: Street }[];
  heroCards: string[] | null;
  discards: boolean[];           // per hero card (cards mode)
  actions: ActionView[];         // hero options at the current node (display order)
  phase: TablePhase;
  street: Street;
  drawInput: 'count' | 'cards';
  classLevel?: boolean;          // TD / Badugi: cards illustrative only
  feedback?: DecisionRecord;
}
export type HeroAction = { kind: 'action'; key: string } | { kind: 'draw'; discard: number[] } | { kind: 'drawCount'; k: 0 | 1 | 2 | 3 } | { kind: 'freq'; dist: number[] };
