// Built-in drill presets (SPEC §2.9.10) and the per-game packs of Practice home (§2.9.1). `d=preset:<id>` resolves
// to a full Drill; `preset:<id>@<game>` pins the game (pack links). Pure; relative imports only.
import type { Family, GameSlug } from '../../contracts/ids.ts';
import type { Drill } from '../../contracts/practice.ts';
import type { Street } from '../../contracts/node.ts';
import { familySupports, gameLabel } from '../../domain/games.ts';
import { DRILL_DISPLAY_DEFAULT, DRILL_HANDS_DEFAULT, DRILL_MODE_DEFAULT, decodeDrill, getDrill, mistakesDeck, normalizeDrill, MISTAKES_DRILL_ID } from '../../data/drills/store.ts';

export type PresetId =
  | 'hu-preflop' | 'hu-draw-srp' | 'hu-snow-break' | 'hu-postdraw-vs-pat' | 'hu-full'
  | 'mw-rfi' | 'mw-sb-first-in' | 'mw-bb-defend' | 'mw-vs-3bet' | 'rc-snow' | 'td-deuce' | 'td-draw1' | 'td-badugi';

interface PresetDef {
  id: PresetId; name: string; description: string; family: Family; src?: 'full' | 'pre'; seats?: number;
  games?: GameSlug[]; fixedGame?: GameSlug; start: Drill['start']; hero: Drill['hero'];
  mode: Pick<Drill['mode'], 'game' | 'difficulty' | 'drawInput'>; classes?: (g: GameSlug) => string[];
}

const LP_BB = { seats: ['LP', 'BB'], alternate: true };
const MW_OPENERS = { seats: ['UTG2', 'HJ', 'CO', 'BTN', 'SB'], alternate: true };
const SB_BB = { seats: ['SB', 'BB'], alternate: true };

const SNOW_CLASSES: Partial<Record<GameSlug, string[]>> = {
  deuce: ['pat7', 'pat8', 'pat9', 'pat10', 'draw3_plus'],
  a5: ['pat6', 'pat7', 'pat8', 'pat9', 'pat10', 'draw3_plus'],
};

export const PRESETS: readonly PresetDef[] = [
  { id: 'hu-preflop', name: 'Preflop (HU)', description: 'Every preflop decision: LP first in, BB vs open or limp, LP vs 3-bet or iso.', family: 'hu', src: 'pre',
    start: { kind: 'street', street: 'pre' }, hero: LP_BB, mode: { game: 'spot', difficulty: 'standard', drawInput: 'cards' } },
  { id: 'hu-draw-srp', name: 'SRP draws', description: 'The first draw in single-raised pots; pick how many to draw.', family: 'hu', src: 'full',
    start: { kind: 'street', street: 'draw1', potTypes: ['srp'] }, hero: LP_BB, mode: { game: 'spot', difficulty: 'grouped', drawInput: 'count' } },
  { id: 'hu-snow-break', name: 'Snow or break', description: 'Made hands and trash at the draw: stand pat, break, or snow.', family: 'hu', src: 'full', games: ['deuce', 'a5'],
    start: { kind: 'street', street: 'draw1', potTypes: ['srp', '3bet'] }, hero: LP_BB, mode: { game: 'spot', difficulty: 'simple', drawInput: 'count' },
    classes: (g) => SNOW_CLASSES[g] ?? SNOW_CLASSES.deuce ?? [] },
  { id: 'hu-postdraw-vs-pat', name: 'Post-draw vs a pat hand', description: 'First post-draw decision when the opponent stood pat.', family: 'hu', src: 'full',
    start: { kind: 'street', street: 'bet1', potTypes: ['srp'], oppDraw: [0] }, hero: LP_BB, mode: { game: 'spot', difficulty: 'standard', drawInput: 'cards' } },
  { id: 'hu-full', name: 'Full hand (HU)', description: 'Play whole hands against the solver.', family: 'hu', src: 'full',
    start: { kind: 'root' }, hero: LP_BB, mode: { game: 'full', difficulty: 'standard', drawInput: 'cards' } },
  { id: 'mw-rfi', name: 'Raise first in (6-max)', description: 'Your first decision with every earlier seat folded.', family: 'mw', seats: 6,
    start: { kind: 'street', street: 'pre', potTypes: ['unopened'] }, hero: MW_OPENERS, mode: { game: 'spot', difficulty: 'standard', drawInput: 'cards' } },
  { id: 'mw-sb-first-in', name: 'Small blind first in (6-max)', description: 'Folded to you in the small blind: fold, raise, or complete (limp) where the solve offers it (cash).', family: 'mw', seats: 6,
    start: { kind: 'street', street: 'pre', potTypes: ['unopened'] }, hero: { seats: ['SB'], alternate: false }, mode: { game: 'spot', difficulty: 'standard', drawInput: 'cards' } },
  { id: 'mw-bb-defend', name: 'BB defence (6-max)', description: 'Big blind facing a single open.', family: 'mw', seats: 6,
    start: { kind: 'street', street: 'pre', potTypes: ['vs-open'] }, hero: { seats: ['BB'], alternate: false }, mode: { game: 'spot', difficulty: 'standard', drawInput: 'cards' } },
  { id: 'mw-vs-3bet', name: 'Facing a 3-bet (6-max)', description: 'Your open got 3-bet.', family: 'mw', seats: 6,
    start: { kind: 'street', street: 'pre', potTypes: ['vs-3bet'] }, hero: MW_OPENERS, mode: { game: 'spot', difficulty: 'standard', drawInput: 'cards' } },
  { id: 'rc-snow', name: 'Real-card draws', description: 'Draw decisions in the real-card solution.', family: 'rc',
    start: { kind: 'street', street: 'draw1' }, hero: { seats: ['LP'], alternate: false }, mode: { game: 'spot', difficulty: 'grouped', drawInput: 'count' } },
  { id: 'td-deuce', name: 'Triple Draw 2-7', description: 'Full Triple Draw hands, small blind and big blind alternating.', family: 'td', fixedGame: 'deuce',
    start: { kind: 'root' }, hero: SB_BB, mode: { game: 'full', difficulty: 'standard', drawInput: 'count' } },
  { id: 'td-draw1', name: 'Triple Draw: first draw', description: 'The first draw in Triple Draw.', family: 'td', games: ['deuce', 'a5'],
    start: { kind: 'street', street: 'draw1' }, hero: SB_BB, mode: { game: 'spot', difficulty: 'grouped', drawInput: 'count' } },
  { id: 'td-badugi', name: 'Triple Draw Badugi', description: 'Badugi Triple Draw at class level.', family: 'td', fixedGame: 'badugi',
    start: { kind: 'root' }, hero: SB_BB, mode: { game: 'full', difficulty: 'standard', drawInput: 'count' } },
];

export const PRESET_PREFIX = 'preset:';

export function presetGame(def: PresetDef, want: GameSlug): GameSlug {
  if (def.fixedGame) return def.fixedGame;
  if (def.games) return def.games.includes(want) ? want : def.games[0];
  return familySupports(def.family, want) ? want : 'deuce';
}

/** The full Drill of a preset for a game (`memory.game` when the family supports it, else deuce). */
export function presetDrill(id: PresetId, want: GameSlug, over?: { potTypes?: string[]; street?: Street; dropOppDraw?: boolean; name?: string }): Drill | null {
  const def = PRESETS.find((p) => p.id === id);
  if (!def) return null;
  const game = presetGame(def, want);
  let start: Drill['start'] = def.start.kind === 'street' ? { ...def.start } : def.start;
  if (over && start.kind === 'street') {
    start = { ...start, ...(over.potTypes ? { potTypes: over.potTypes } : {}), ...(over.street ? { street: over.street } : {}) };
    if (over.dropOppDraw) delete (start as { oppDraw?: unknown }).oppDraw;
  } else if (over?.street) start = { kind: 'street', street: over.street };
  const sol: Drill['sol'] = { family: def.family, game, fmt: 'cash', depths: [100] };
  if (def.src) sol.src = def.src;
  if (def.seats) sol.seats = def.seats;
  return {
    id: `${PRESET_PREFIX}${id}`, version: 1, name: over?.name ?? def.name, description: def.description, tags: ['preset'], builtIn: true, createdAt: 0, updatedAt: 0,
    sol, start, hero: { ...def.hero, seats: [...def.hero.seats] },
    hands: { ...DRILL_HANDS_DEFAULT, classes: def.classes ? def.classes(game) : [] },
    mode: { ...DRILL_MODE_DEFAULT, ...def.mode },
    display: { ...DRILL_DISPLAY_DEFAULT },
  };
}

export interface PackLevel { key: string; label: string; ref: string; drill: Drill | null; disabledReason?: string }

/** Mix Wiz packs of a game (§2.9.1): L1–L4 from HU presets, plus the TD ladder when the game has Triple Draw. */
export function packsFor(game: GameSlug, has: { huFull: boolean; huPre: boolean; td: boolean }): { hu: PackLevel[]; td: PackLevel[] } {
  const ref = (id: PresetId, extra = '') => `${PRESET_PREFIX}${id}@${game}${extra}`;
  const hu: PackLevel[] = [
    { key: 'L1', label: 'L1 Preflop', ref: ref('hu-preflop'), drill: presetDrill('hu-preflop', game, { name: 'L1 Preflop' }) },
    { key: 'L2', label: 'L2 Draws', ref: ref('hu-draw-srp', '+3bet'), drill: presetDrill('hu-draw-srp', game, { potTypes: ['srp', '3bet'], name: 'L2 Draws' }) },
    { key: 'L3', label: 'L3 Post-draw', ref: ref('hu-postdraw-vs-pat', '+any'), drill: presetDrill('hu-postdraw-vs-pat', game, { dropOppDraw: true, name: 'L3 Post-draw' }) },
    { key: 'L4', label: 'L4 Full hand', ref: ref('hu-full'), drill: presetDrill('hu-full', game, { name: 'L4 Full hand' }) },
  ];
  if (!has.huPre && !has.huFull) hu[0].disabledReason = 'No heads-up solution for this game';
  for (const l of hu.slice(1)) if (!has.huFull) l.disabledReason = 'Needs a full-hand tree (not shipped for this game)';
  const td: PackLevel[] = [];
  if (familySupports('td', game) && has.td) {
    const root = game === 'badugi' ? 'td-badugi' : 'td-deuce';
    td.push({ key: 'T1', label: 'Pre-draw', ref: ref(root), drill: presetDrill(root, game, { name: 'TD Pre-draw' }) });
    if (game !== 'badugi') td.push({ key: 'T2', label: 'Draw 1', ref: ref('td-draw1'), drill: presetDrill('td-draw1', game, { name: 'TD Draw 1' }) });
    (['bet1', 'bet2', 'bet3'] as Street[]).forEach((st, i) => {
      td.push({ key: `T${3 + i}`, label: `Bet ${i + 2}`, ref: ref('td-draw1', `+${st}`), drill: presetDrill('td-draw1', game, { street: st, name: `TD Bet ${i + 2}` }) });
    });
    for (const l of td) {
      if (!l.drill) continue;
      l.drill = { ...l.drill, sol: { ...l.drill.sol, game }, mode: { ...l.drill.mode, game: 'spot' } };
    }
  }
  return { hu, td };
}

/**
 * Resolves the route's `d=` value: `preset:<id>[@<game>][+variant]`, the Mistakes deck, a stored drill id, or a
 * base64url-encoded drill. Null when nothing matches.
 */
export function resolveDrillRef(ref: string | undefined, memoryGame: GameSlug): Drill | null {
  if (!ref) return null;
  if (ref.startsWith(PRESET_PREFIX)) {
    const m = /^preset:([a-z0-9-]+)(?:@([a-z0-9]+))?(?:\+([a-z0-9-]+))?$/.exec(ref);
    if (!m) return null;
    const id = m[1] as PresetId;
    const game = (m[2] as GameSlug | undefined) ?? memoryGame;
    const v = m[3];
    if (!v) return presetDrill(id, game);
    const packs = packsFor(game, { huFull: true, huPre: true, td: true });
    const lvl = [...packs.hu, ...packs.td].find((l) => l.ref === ref);
    if (lvl?.drill) return lvl.drill;
    return presetDrill(id, game);
  }
  if (ref === MISTAKES_DRILL_ID) return mistakesDeck();
  const stored = getDrill(ref);
  if (stored) return stored;
  const dec = decodeDrill(ref);
  return dec ? normalizeDrill(dec) : null;
}

// ───────────── Quick start (Practice home) ─────────────
export type QsFamily = 'hu' | 'mw' | 'td' | 'rc';
export type QsSituation = 'pre' | 'draw' | 'post' | 'full';
export const QS_FAMILY: { value: QsFamily; label: string }[] = [
  { value: 'hu', label: 'HU NL' }, { value: 'mw', label: '6-max preflop' }, { value: 'td', label: 'Triple Draw' }, { value: 'rc', label: 'Real-card HU' },
];
export const QS_SITUATION: { value: QsSituation; label: string }[] = [
  { value: 'pre', label: 'Preflop' }, { value: 'draw', label: 'Draw' }, { value: 'post', label: 'Post-draw' }, { value: 'full', label: 'Full hand' },
];

/** Quick start → preset (null with a reason when the family has no such situation). */
export function quickPreset(f: QsFamily, sit: QsSituation, game: GameSlug): { id: PresetId } | { reason: string } {
  if (f === 'hu') return { id: sit === 'pre' ? 'hu-preflop' : sit === 'draw' ? 'hu-draw-srp' : sit === 'post' ? 'hu-postdraw-vs-pat' : 'hu-full' };
  if (f === 'mw') return sit === 'pre' ? { id: 'mw-rfi' } : { reason: 'Multiway drills cover preflop; post-draw play exists only in blind-vs-blind pots of cash files where the SB completes (Study)' };
  if (f === 'rc') return sit === 'draw' ? { id: 'rc-snow' } : { reason: 'Real-card drills cover the draw' };
  if (!familySupports('td', game)) return { reason: `${gameLabel(game)} has no Triple Draw solution` };
  if (sit === 'draw') return game === 'badugi' ? { reason: 'Badugi Triple Draw is played as full hands' } : { id: 'td-draw1' };
  return { id: game === 'badugi' ? 'td-badugi' : 'td-deuce' };
}

