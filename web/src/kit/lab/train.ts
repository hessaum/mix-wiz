// "Train ▸" / "Practice" links (SPEC §2.8 result tools, §2.6 hand report): a drill built from the Lab situation or a
// hand, passed inline as `d=base64url(DrillJSON)` (§1.3.1 practice query).
import type { Drill, GameSlug, Route } from '@contracts';

const SINGLE_DRAW: readonly GameSlug[] = ['deuce', 'a5', 'high', 'badeucy', 'badacey', 'archie'];

export function base64url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** A draw-decision drill for `game` restricted to a DSL range (classes, patterns or one exact hand). */
export function drillFor(game: GameSlug, range: string, name: string, now = Date.now()): Drill {
  const td = !SINGLE_DRAW.includes(game);
  return {
    id: `lab-${now.toString(36)}`, version: 1, name, tags: ['lab'], createdAt: now, updatedAt: now,
    sol: td ? { family: 'td', game, fmt: 'cash', depths: [100] } : { family: 'hu', game, fmt: 'cash', depths: [100], src: 'full' },
    start: { kind: 'street', street: 'draw1' },
    hero: { seats: td ? ['SB', 'BB'] : ['LP', 'BB'], alternate: true },
    hands: { classes: [], range, closeOnly: false, closeBb: 0.5, mixedOnly: false, trimTop: 0, trimBottom: 0, showClassLabel: false },
    mode: { game: 'spot', difficulty: 'standard', drawInput: 'cards', input: 'actions', rng: 'off', pauseAfter: 'mistake', learning: false, autoNext: 'off', timebank: 0, handsPerSession: 25 },
    display: { hints: false, resultsImmediately: false, showRng: false, showStreak: true, showVillainRange: false, showDrawOdds: true },
  };
}

export function trainRoute(drill: Drill): Route {
  return { area: 'practice', page: 'play', drill: base64url(JSON.stringify(drill)) };
}
