// Action colour for a decision option known only by its key (DecisionRecord.options carry key + label). Owner: WP5.
import type { ActionFamily } from '@contracts';
import { actionFill, type ActionFill } from '@ds';

export function familyOfKey(key: string): { family: ActionFamily; level: number } {
  if (key === 'fold') return { family: 'fold', level: 0 };
  if (key === 'check' || key === 'call' || key === 'limp' || key.startsWith('call')) return { family: 'passive', level: 0 };
  if (key === 'allin' || key.startsWith('allin')) return { family: 'allin', level: 6 };
  if (key === 'pat') return { family: 'draw', level: 0 };
  const d = /^d([1-5])$/.exec(key);
  if (d) return { family: 'draw', level: Number(d[1]) };
  return { family: 'aggressive', level: 3 };
}

/** Fills for a list of option keys; aggressive sizes get increasing levels in order. */
export function fillsForKeys(keys: readonly string[]): ActionFill[] {
  const agg = keys.filter((k) => familyOfKey(k).family === 'aggressive');
  return keys.map((k) => {
    const f = familyOfKey(k);
    if (f.family === 'aggressive') {
      const i = agg.indexOf(k);
      const level = agg.length <= 1 ? 3 : 1 + Math.round((i / (agg.length - 1)) * 4);
      return actionFill({ family: 'aggressive', level, key: k });
    }
    return actionFill({ ...f, key: k });
  });
}

/** Bet / raise sizes smallest first (R then 1–n; the legacy A key takes the smallest). */
export function sizesAscending<T extends { family: ActionFamily; sizeBb: number | null; level: number }>(actions: readonly T[]): T[] {
  return actions.filter((a) => a.family === 'aggressive').sort((a, b) => (a.sizeBb ?? a.level) - (b.sizeBb ?? b.level) || a.level - b.level);
}
