// Typed access to scripts/fixtures/rust_vectors.json (written by crates/deuce-cli/examples/export_vectors.rs).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { SCRIPTS, readJson } from './harness.ts';

export const VECTORS_PATH = join(SCRIPTS, 'fixtures', 'rust_vectors.json');

export interface EvalColumns {
  deuce_low_strength: number[]; a5_low_strength: number[]; high_strength: number[];
  badugi_strength: number[]; badugi_size: number[]; archie_low_qualifies: number[]; archie_high_qualifies: number[];
}
export interface GameVectors extends EvalColumns {
  num_pre: number; num_post: number; pre_to_display: number[]; display_classes: string[];
  colex: number[]; pre_bucket: number[]; post_bucket: number[]; blk_tier: number[];
  td_pre_display?: number[]; td_post_bucket?: number[];
}
export interface ShowdownSet { hands: number[][][]; shares: number[][] }
export interface RustVectors {
  format: number; seed: number; generator: string;
  games: Record<'deuce' | 'a5' | 'high' | 'badeucy' | 'badacey' | 'archie', GameVectors>;
  edge: EvalColumns & { cards: number[][] };
  badugi4: { cards: number[][]; strength: number[]; size: number[]; high: number[]; td_pre_display: number[]; td_post_bucket: number[] };
  showdowns: Record<string, { p2: ShowdownSet; p3: ShowdownSet }>;
}

let cache: RustVectors | null | undefined;
/** The vectors, or null when the fixture is absent (cargo unavailable: every gate stays closed). */
export function loadVectors(): RustVectors | null {
  if (cache !== undefined) return cache;
  cache = existsSync(VECTORS_PATH) ? readJson<RustVectors>(VECTORS_PATH) : null;
  return cache;
}
