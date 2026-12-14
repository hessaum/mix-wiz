// "Random from class ▾" for the Lab card picker (SPEC §2.6, WP1 R3): deals one real hand of a pre-draw class with the
// worker's `sampleClassHands` on the game's pre hand table (loaded on first use), avoiding the dead cards. Pure apart from
// the injected `ensureTable` / `call` (PlayerRow passes the `@data` ones; tests pass the base handlers). Owner: WP8.
import type { CardPickerProps } from '../../contracts/ui.ts';
import type { GameSlug } from '../../contracts/ids.ts';
import { BIN_GAMES } from '../../domain/lookup.ts';
import { CLASS_CATALOG } from '../../domain/classes.ts';
import { cardFromId, tryCardId } from '../../domain/cards.ts';

export type LabClassSampler = NonNullable<CardPickerProps['classSampler']>;

export interface ClassSamplerDeps {
  /** Loads `<game>_humc_pre.bin` and hands it to the worker (idempotent). */
  ensureTable(game: GameSlug, kind: 'pre'): Promise<void>;
  /** The worker's `sampleClassHands`: n hands × 5 card ids (fewer when the class has no live hand). */
  sampleClassHands(req: { t: 'sampleClassHands'; game: GameSlug; kind: 'pre'; row: number; n: number; seed: number; dead: number[] }): Promise<Uint8Array>;
  /** Seed source (tests pin it). */
  seed?(): number;
}

/**
 * The picker's class sampler for `game`, offering `classes` (slug + label, in the caller's order). Rows are the
 * `CLASS_CATALOG` index (the pre table's class byte order). Undefined for games without a hand table (Badugi) or with no
 * classes, so the picker hides the button. Hands come back high card first ("Ks9d7c5h2s").
 */
export function labClassSampler(game: GameSlug, classes: readonly { slug: string; label: string }[], deps: ClassSamplerDeps): LabClassSampler | undefined {
  if (!BIN_GAMES.includes(game)) return undefined;
  const catalog = CLASS_CATALOG[game] ?? [];
  const options = classes.filter((c) => catalog.some((k) => k.slug === c.slug)).map((c) => ({ key: c.slug, label: c.label }));
  if (!options.length) return undefined;
  const seed = deps.seed ?? (() => (Math.random() * 0x100000000) >>> 0);
  return {
    options,
    async sample(classKey, dead) {
      const row = catalog.findIndex((c) => c.slug === classKey);
      if (row < 0) return null;
      await deps.ensureTable(game, 'pre');
      const deadIds = dead.map((c) => tryCardId(c)).filter((x): x is number => x != null && x >= 0);
      const out = await deps.sampleClassHands({ t: 'sampleClassHands', game, kind: 'pre', row, n: 1, seed: seed(), dead: deadIds });
      if (out.length < 5) return null;
      return [...out.slice(0, 5)].sort((a, b) => b - a).map((id) => cardFromId(id));
    },
  };
}
