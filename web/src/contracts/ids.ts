// Shared contract (SPEC §4.2), written by WP0a. A change here must keep every consumer compiling.
export const GAME_SLUGS = ['deuce', 'a5', 'high', 'badeucy', 'badacey', 'archie', 'badugi'] as const;
export type GameSlug = (typeof GAME_SLUGS)[number];
export type Family = 'hu' | 'mw' | 'rc' | 'td';
export type Fmt = 'cash' | 'mtt';
export type HuSrc = 'pre' | 'full';
export interface SolutionId { family: Family; game: GameSlug; fmt: Fmt; depth: number; seats?: number; src?: HuSrc }
export type SolutionKey = string;   // solutionKey(sol): "hu:deuce:cash:100:full" | "mw:deuce:mtt:30:4" | "rc:high:cash:100" | "td:badugi:mtt:10"
