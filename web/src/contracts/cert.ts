// Shared contract (SPEC §4.2), written by WP0a. A change here must keep every consumer compiling.
export interface Certificate { id: string; label: string; value: string; qualifier?: string; tone?: 'good' | 'warn' | 'bad' | 'neutral'; tooltip: string; scope: 'solution' | 'seat' | 'node' }
