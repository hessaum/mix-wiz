// Shared contract (SPEC §4.2), written by WP0a. A change here must keep every consumer compiling.
import type { GameSlug, SolutionId, SolutionKey } from './ids.ts';

export type StudyTab = 'strategy' | 'ranges' | 'breakdown' | 'reports' | 'snow' | 'summary';
export type ViewMode = 's' | 'sev' | 'seq' | 'ev' | 'loss' | 'cmp' | 'eq' | 'eqr' | 'imp' | 'all' | 'rng' | 'diff';
export type Grouping = 'all' | 'grouped' | 'simple' | 'graph';
export type DetailTab = 'hand' | 'filters' | 'blockers' | 'node';
export type ReportKind = 'depth' | 'game' | 'oppdraw' | 'pots' | 'positions' | 'streets' | 'cardremoval' | 'avr' | 'classx' | 'compare' | 'quality';
export interface StudyQuery {
  line: string[]; tab: StudyTab; view: ViewMode; mode: 'm' | 't' | 'c' /* Card Matrix */ | null; scale: 'rh' | 'fh' | 'nm' | null;
  pinnedRow?: string; pinnedHand?: string; actionFilter?: string[]; cmp?: [string, string]; base?: string[];
  grouping?: Grouping; unit?: 'bb' | 'pot' | 'sb'; report?: ReportKind; filter?: string; seat?: number;
  detail?: DetailTab; target?: string /* v=imp target tier, 'm<k>' */;
  from?: 'practice' /* opened from a Practice session (§2.9.4 '← back to session'); dropped when the solution changes */;
  /** With `from=practice`: the session to return to (`ps=<seed>.<drill ref>`, the Practice play route's `d` + `seed`). */
  session?: PracticeSessionRef;
}
/** A Practice session as its play route names it (`#/practice/play?d=<drill>&seed=<seed>`). */
export interface PracticeSessionRef { drill: string; seed: number }
export type Route =
  | { area: 'home' }
  | { area: 'study'; sol: SolutionId; q: StudyQuery }
  | { area: 'reports'; kind: ReportKind; params: Record<string, string> }
  | { area: 'practice'; page: 'home' | 'drills' | 'drill' | 'drill-new' | 'drill-edit' | 'play' | 'sessions' | 'stats'; drill?: string; drillId?: string; seed?: number }
  | { area: 'review'; page: 'hands' | 'hand' | 'leaks' | 'new'; handId?: string; params: Record<string, string> }
  | { area: 'lab'; page: 'equity' | 'classeq' | 'outcomes' | 'library'; params: Record<string, string> }
  | { area: 'hand'; game: GameSlug; cards: string; sol?: SolutionKey }
  | { area: 'library'; page: 'catalog' | 'about' | 'quality' | 'grading'; params?: { file?: string /* Quality: the row to show, `?file=` */ } }
  | { area: 'settings' };
export interface Global { seed?: number; freeze?: boolean; gallery?: boolean; kit?: string; fixture?: 'history' }
export interface ParsedLocation { route: Route; global: Global; legacy?: string; unknown?: string }
/** Where a navigation came from: the TopNav / BottomNav area item, the Home "Start here" card, or a Practice session
 *  opening Study in the same tab ("Study this spot": the entry behind it is the Practice page, §2.9.4). */
export type EntryFrom = 'nav' | 'start-here' | 'practice';
/**
 * How the current route was entered, set per dispatch (a fresh object each time, so consumers can act once per entry).
 * `bare`: no solution in the URL (a bare `#/study`, or a nav click on Study) — §2.2.1 picker auto-open.
 */
export interface RouteEntry { bare: boolean; from?: EntryFrom }
export interface RouterApi {
  route: Route; global: Global;
  navigate(to: Route, opts?: { replace?: boolean; snapUndo?: Route | null; entry?: EntryFrom }): void;
  href(to: Route): string;
  lastApplied: Route | null;   // last valid route applied (Undo target for snapping, §1.3.4)
  entry?: RouteEntry;
}
