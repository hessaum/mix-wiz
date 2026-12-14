// "Random from class ▾" (SPEC §2.6) for CardPicker: runs the consumer's sampler (ds never calls the worker) and checks
// what it returns before the picker commits it. Pure apart from awaiting the sampler; tested. Owner: WP1.
import type { CardPickerProps } from '@contracts';
import { normCard } from '../PlayingCard/card.ts';

export type ClassSampler = NonNullable<CardPickerProps['classSampler']>;

/** The notice when the sampler finds no hand of the class among the live cards (sampler returned null / []). */
export const NO_CLASS_HAND = 'No hand of this class with these dead cards';

export type ClassSampleResult = { ok: true; cards: string[] } | { ok: false; notice: string };

/**
 * Asks `sampler` for a hand of class `key` avoiding `dead`. A null / empty answer gives the "no hand" notice; a
 * rejected promise, unreadable cards, repeated or dead cards, or more than `max` cards give a "could not deal" notice
 * (the picker never commits a hand it would reject when typed).
 */
export async function sampleFromClass(sampler: ClassSampler, key: string, dead: readonly string[], max: number): Promise<ClassSampleResult> {
  const label = sampler.options.find((o) => o.key === key)?.label ?? key;
  const failed: ClassSampleResult = { ok: false, notice: `Could not deal a hand of this class (${label})` };
  let hand: string[] | null;
  try {
    hand = await sampler.sample(key, [...dead]);
  } catch {
    return failed;
  }
  if (!hand || hand.length === 0) return { ok: false, notice: `${NO_CLASS_HAND} (${label})` };
  const deadSet = new Set(dead.map((c) => normCard(c)).filter((c): c is string => !!c));
  const cards = hand.map((c) => normCard(c));
  if (cards.length > max || cards.some((c) => !c || deadSet.has(c)) || new Set(cards).size !== cards.length) return failed;
  return { ok: true, cards: cards as string[] };
}
