// Type helpers of the StudyPage data source. Owner: WP2.
export type { CatalogApi } from '../../contracts/data.ts';
export type { Global } from '../../contracts/route.ts';
export interface LoadOptsLike { signal?: AbortSignal; onProgress?(p: { loaded: number; total: number | null }): void }
