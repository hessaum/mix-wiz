// Omnibox Spot provider (SPEC §2.1): fuzzy match over phrases generated from the loaded catalogs ("BB vs open 2-7 cash
// 100", "SB vs BTN 3-bet 6-max a5 mtt 30", "TD badugi draw 1 BB"). Every query word must appear in the phrase. Owner: WP0b.
import type { GameSlug, SolutionId } from '../../contracts/ids.ts';
import type { Route } from '../../contracts/route.ts';
import type { OmniboxResult } from '../../contracts/app.ts';
import { FMT_LABEL, GAMES, gameLabel, solutionKey } from '../../domain/games.ts';
import { getCatalog } from '../catalog.ts';
import { studyRoute } from './common.ts';
import { huSizesOf, type RawHuSizes } from '../../domain/units.ts';
import { huIsoSpotLines, huThreeBetSpotLines } from '../adapters/huPre.ts';

interface Phrase { text: string; title: string; sol: SolutionId; line: string[] }
const phraseMemo = new Map<string, Phrase[]>();

/** Seat labels of an N-max multiway solution (the files' `positions`). */
export const MW_POSITIONS: Record<number, string[]> = {
  3: ['BTN', 'SB', 'BB'], 4: ['CO', 'BTN', 'SB', 'BB'], 5: ['HJ', 'CO', 'BTN', 'SB', 'BB'], 6: ['UTG2', 'HJ', 'CO', 'BTN', 'SB', 'BB'],
  7: ['UTG1', 'UTG2', 'HJ', 'CO', 'BTN', 'SB', 'BB'], 8: ['UTG', 'UTG1', 'UTG2', 'HJ', 'CO', 'BTN', 'SB', 'BB'],
};

const HU_SPOTS: [string, string[], boolean][] = [
  ['LP open', [], false], ['BB vs open', ['r'], false], ['LP vs 3-bet', ['r', 'r'], false], ['BB draw', ['r', 'c'], false],
  ['LP draw', ['r', 'c', 'd2'], false], ['BB vs limp', ['l'], true], ['LP vs iso raise', ['l', 'r'], true],
];
/** Phrase names of the opener's spots facing the BB's raises over the open (engine files: a second 3-bet size, the BB jam). */
const HU_3BET_NAMES: Record<string, [string, string]> = { opener_vs_3bet: ['LP vs 3-bet', ''], opener_vs_3bet_small: ['LP vs small 3-bet', ''], opener_vs_3bet_jam: ['LP vs BB jam', ' 3-bet shove all-in'] };

/** Phrase names of the limper's spots facing the BB's iso raises (files with two iso sizes, ADR-0020). */
const HU_ISO_NAMES: Record<string, [string, string]> = { opener_vs_iso: ['LP vs small iso', ' raise'], opener_vs_iso_big: ['LP vs big iso', ' raise'] };
/**
 * HU spots of one solution: the fixed list, with the LP-vs-3-bet line(s) from the file's sizes when it has the engine's
 * second 3-bet size or BB jam, and the LP-vs-iso lines (small / big) when it has two iso sizes (sized tokens, like the
 * trees); legacy files keep `r-r` and `l-r`.
 */
function huSpotsFor(caps: { limp?: boolean; sizes?: RawHuSizes }, depth: number): [string, string[], string][] {
  const out: [string, string[], string][] = [];
  const S = huSizesOf(caps.sizes);
  const engine = S.threeBetSmall != null || S.threeBetJam;
  for (const [name, line, limp] of HU_SPOTS) {
    if (limp && !caps.limp) continue;
    if (name === 'LP vs iso raise' && S.iso.length > 1) {
      for (const x of huIsoSpotLines(S, depth)) out.push([HU_ISO_NAMES[x.spot][0], x.line, HU_ISO_NAMES[x.spot][1]]);
      continue;
    }
    if (engine && name === 'LP vs 3-bet') {
      for (const x of huThreeBetSpotLines(S, depth, { small: S.threeBetSmall != null, jam: S.threeBetJam })) out.push([HU_3BET_NAMES[x.spot][0], x.line, HU_3BET_NAMES[x.spot][1]]);
      continue;
    }
    out.push([name, line, '']);
  }
  return out;
}
/** HU open-jam spot (files whose rfi offers a jam, contract A). */
const HU_JAM_SPOT: [string, string[]] = ['BB vs open-jam', ['a']];
/**
 * TD lines that reach a live decision in all 36 walk trees (checked by search.test.ts): the SB raises and the BB calls is
 * the main line, and the BB's Draw 2 is a live SB draw node in every game (c-x and c-x-p are all-pruned in places).
 */
const TD_SPOTS: [string, string[]][] = [
  ['SB first action', []], ['BB vs complete', ['c']], ['BB vs raise', ['r']], ['SB vs 3-bet', ['r', 'r']],
  ['draw 1 BB', ['r', 'c']], ['draw 1 SB', ['r', 'c', 'd2']],
];
/**
 * Legacy multiway sizes (every tree without `open_sizes_by_seat`): the opens are raise 2 / raise 3, and the smaller 3-bet is
 * 2.5× the open (2 → 5, 3 → 7.5). Files with per-seat in-band opens (contract C) use their own two sizes per seat (larger
 * first) with the 3-bet token at 2.5× the open. Lines carry sized tokens (§1.3.2); the resolver takes the nearest size.
 */
const MW_OPENS: number[] = [3, 2];
const THREE_BET_MULT = 2.5;
const tok = (bb: number) => `r${Number(bb.toFixed(3))}`;

/** Per-solution options of the spot list: per-seat open sizes and the SB-complete limp (contract C). */
export interface MwSpotOpts { opens?: Record<string, number[]> | null; limp?: boolean }

/**
 * One multiway spot of an N-max table; `threeBetIdx` numbers the spots that may be pruned from a tree (3-bets, then limp
 * spots) — the bit index of the dead-spot index.
 */
export interface MwSpot { name: string; line: string[]; threeBetIdx: number | null }
const mwSpotMemo = new Map<string, MwSpot[]>();
/**
 * Multiway spots in study order (opens, vs open, 3-bets, vs 3-bet, then the SB-limp spots), seats in table order, the larger
 * open first. Deterministic per (seat count, options): the dead-spot index (`mwSpotIndex.json`) is keyed on `threeBetIdx`.
 * Without options the list is the legacy one (2 / 3 opens, no limp spots).
 */
export function mwSpots(seats: number, opts: MwSpotOpts = {}): MwSpot[] {
  const memoKey = `${seats}|${opts.limp ? 'l' : ''}|${opts.opens ? JSON.stringify(opts.opens) : ''}`;
  const hit = mwSpotMemo.get(memoKey);
  if (hit) return hit;
  const pos = MW_POSITIONS[seats] ?? [];
  const out: MwSpot[] = [];
  const openers = pos.slice(0, -1);
  const opensOf = (p: string): number[] => {
    const own = opts.opens?.[p];
    return own && own.length ? [...own].sort((a, b) => b - a) : MW_OPENS;
  };
  // size rank r (0 = larger) of every opener; seats with one size skip rank 1
  const ranks = [0, 1];
  const openLine = (i: number, bb: number) => (i === 0 ? [tok(bb)] : [`@${pos[i]}`, tok(bb)]);
  const each = (fn: (p: string, i: number, bb: number) => void) => { for (const r of ranks) openers.forEach((p, i) => { const bb = opensOf(p)[r]; if (bb != null) fn(p, i, bb); }); };
  let j = 0;
  openers.forEach((p, i) => out.push({ name: `${p} open`, line: i === 0 ? [] : [`@${p}`], threeBetIdx: null }));
  each((p, i, bb) => { for (const h of pos.slice(i + 1)) out.push({ name: `${h} vs ${p} open ${bb}bb`, line: [...openLine(i, bb), `@${h}`], threeBetIdx: null }); });
  each((p, i, bb) => { for (const h of pos.slice(i + 1)) out.push({ name: `${h} 3-bet vs ${p} open ${bb}bb`, line: [...openLine(i, bb), `@${h}`, tok(bb * THREE_BET_MULT)], threeBetIdx: j++ }); });
  each((p, i, bb) => { for (const h of pos.slice(i + 1)) out.push({ name: `${p} vs ${h} 3-bet ${bb}bb open`, line: [...openLine(i, bb), `@${h}`, tok(bb * THREE_BET_MULT), `@${p}`], threeBetIdx: j++ }); });
  if (opts.limp && pos.length >= 2) {
    const sb = pos[pos.length - 2];
    out.push({ name: `BB vs ${sb} limp`, line: [`@${sb}`, 'l'], threeBetIdx: j++ });
    out.push({ name: `${sb} limp vs BB raise`, line: [`@${sb}`, 'l', 'r'], threeBetIdx: j++ });
  }
  mwSpotMemo.set(memoKey, out);
  return out;
}

/**
 * Dead 3-bet spots per multiway solution (`solutionKey` → hex bitmask over `threeBetIdx`, bit i of the string's nibble
 * i >> 2): the exporter prunes lines below THR_PRE, so ~17% of the generated 3-bet lines do not exist in the tree.
 * Generated from the data and checked by search.test.ts (`MIXWIZ_WRITE=1 node --test src/data/search/search.test.ts`
 * rewrites it). Loaded lazily (kept out of the shell chunk); 3-bet spots are offered once it is in.
 */
let deadIndex: Record<string, string> | null = null;
let indexPromise: Promise<void> | null = null;
export function ensureSpotIndex(): Promise<void> {
  indexPromise ??= import('./mwSpotIndexTable.ts')
    .then((m) => { deadIndex = m.MW_DEAD_SPOTS; phraseMemo.clear(); })
    .catch(() => { indexPromise = null; });
  return indexPromise;
}
const isDead = (hex: string, i: number) => {
  const nib = i >> 2;
  return nib < hex.length && ((parseInt(hex[nib], 16) >> (i & 3)) & 1) === 1;
};
/** Hex bitmask of dead indices (inverse of `isDead`; used by the index writer). */
export function encodeDead(dead: readonly number[]): string {
  if (!dead.length) return '';
  const nibs = new Array<number>((Math.max(...dead) >> 2) + 1).fill(0);
  for (const i of dead) nibs[i >> 2] |= 1 << (i & 3);
  return nibs.map((v) => v.toString(16)).join('');
}

function phrasesFor(game: GameSlug): Phrase[] {
  const cat = getCatalog();
  const out: Phrase[] = [];
  const gl = gameLabel(game);
  const tail = (sol: SolutionId) => `${gl} ${FMT_LABEL[sol.fmt].toLowerCase()} ${sol.depth}`;
  for (const e of cat.list('hu', { game })) {
    for (const [name, line, extra] of huSpotsFor(e.caps, e.sol.depth)) {
      const src = e.sol.src === 'full' ? 'full' : 'preflop';
      out.push({ text: `${name}${extra} ${tail(e.sol)} ${src} hu heads-up`, title: `${name} · ${gl} ${FMT_LABEL[e.sol.fmt]} ${e.sol.depth}bb · ${src === 'full' ? 'Full hand' : 'Preflop + draw'}`, sol: e.sol, line });
    }
    if (e.caps.openJam) {
      const src = e.sol.src === 'full' ? 'full' : 'preflop';
      out.push({ text: `${HU_JAM_SPOT[0]} jam shove ${tail(e.sol)} ${src} hu heads-up`, title: `${HU_JAM_SPOT[0]} · ${gl} ${FMT_LABEL[e.sol.fmt]} ${e.sol.depth}bb · ${src === 'full' ? 'Full hand' : 'Preflop + draw'}`, sol: e.sol, line: HU_JAM_SPOT[1] });
    }
  }
  for (const e of cat.list('rc', { game })) {
    for (const [name, line, extra] of huSpotsFor(e.caps, e.sol.depth)) {
      out.push({ text: `${name}${extra} ${tail(e.sol)} real-card rc`, title: `${name} · ${gl} Real-card ${FMT_LABEL[e.sol.fmt]} ${e.sol.depth}bb`, sol: e.sol, line });
    }
    if (e.caps.openJam) out.push({ text: `${HU_JAM_SPOT[0]} jam shove ${tail(e.sol)} real-card rc`, title: `${HU_JAM_SPOT[0]} · ${gl} Real-card ${FMT_LABEL[e.sol.fmt]} ${e.sol.depth}bb`, sol: e.sol, line: HU_JAM_SPOT[1] });
  }
  for (const e of cat.list('mw', { game })) {
    const n = e.sol.seats ?? 6;
    const t = `${n}-max ${tail(e.sol)} multiway`;
    const head = `${gl} ${n}-max ${FMT_LABEL[e.sol.fmt]} ${e.sol.depth}bb`;
    const dead = deadIndex?.[solutionKey(e.sol)] ?? '';
    for (const sp of mwSpots(n, { opens: e.caps.openSizesBySeat ?? null, limp: !!e.caps.limp })) {
      if (sp.threeBetIdx != null && (deadIndex == null || isDead(dead, sp.threeBetIdx))) continue;
      out.push({ text: `${sp.name} ${t}`, title: `${sp.name} · ${head}`, sol: e.sol, line: sp.line });
    }
  }
  for (const e of cat.list('td', { game })) {
    for (const [name, line] of TD_SPOTS) out.push({ text: `td triple draw ${game === 'badugi' ? 'badugi ' : ''}${name} ${tail(e.sol)}`, title: `${name} · ${gl} Triple Draw ${FMT_LABEL[e.sol.fmt]} ${e.sol.depth}bb`, sol: e.sol, line });
  }
  return out;
}

/** Phrases per game, rebuilt when a family's catalog changes (the provider runs on every keystroke). */
function phrasesMemo(game: GameSlug): Phrase[] {
  const cat = getCatalog();
  if (!deadIndex) void ensureSpotIndex();
  const sig = `${game}|${deadIndex ? 1 : 0}|${(['hu', 'rc', 'mw', 'td'] as const).map((f) => (cat.loaded(f) ? cat.list(f).length : -1)).join(',')}`;
  let ps = phraseMemo.get(sig);
  if (!ps) {
    if (phraseMemo.size > 16) phraseMemo.clear();
    ps = phrasesFor(game);
    phraseMemo.set(sig, ps);
  }
  return ps;
}

/** Every generated spot phrase of a game (tests: each line must resolve in its solution). */
export function spotPhrases(game: GameSlug): { title: string; sol: SolutionId; line: string[] }[] {
  return phrasesMemo(game).map(({ title, sol, line }) => ({ title, sol, line }));
}

const ALIASES: Record<string, string> = { '27': '2-7', deuce: '2-7', a5: 'a-5', '3bet': '3-bet', button: 'btn', mtt: 'mtt', '6max': '6-max', limit: 'td' };

/** Spot: fuzzy over generated phrases. `limit`: the Omnibox asks for every match and re-ranks them by context. */
export function searchSpots(q: string, ctx: { route: Route; game: GameSlug }, limit = 8): OmniboxResult[] {
  const text = q.trim().toLowerCase();
  if (text.length < 2 || text.startsWith('>')) return [];
  const words = text.split(/\s+/).map((w) => ALIASES[w] ?? w).filter(Boolean);
  // a game named in the query overrides the context game
  const named = GAMES.find((g) => words.some((w) => w === g.label.toLowerCase() || w === g.slug));
  const game = named?.slug ?? (ctx.route.area === 'study' ? ctx.route.sol.game : ctx.game);
  const gl = named ? named.label.toLowerCase() : null;
  const rest = words.filter((w) => w !== gl && w !== named?.slug);
  const res: { p: Phrase; score: number; rank: number }[] = [];
  phrasesMemo(game).forEach((p, rank) => {
    const hay = p.text.toLowerCase();
    if (!rest.every((w) => hay.includes(w))) return;
    // whole-word hits count double, a hit at the start of the phrase once more; ties keep the generation order
    // (family, solution, spot type, seat order)
    const tokens = hay.split(/\s+/);
    const score = rest.reduce((s, w) => s + (tokens.includes(w) ? 2 : 1) + (hay.startsWith(w) ? 1 : 0), 0);
    res.push({ p, score, rank });
  });
  res.sort((a, b) => b.score - a.score || a.rank - b.rank);
  return res.slice(0, limit).map(({ p }) => ({
    id: `spot:${solutionKey(p.sol)}:${p.line.join('-')}`, group: 'spot', title: p.title,
    subtitle: p.line.length ? p.line.join('-') : 'root', to: studyRoute(p.sol, { line: p.line }),
  }));
}
