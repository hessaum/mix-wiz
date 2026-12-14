// Game list, display names, family support, solution keys and the honest-scope text (SPEC §1.2, §5.5).
// Pure module: relative `.ts` imports, `import type` only from contracts (SPEC §4.1 rule 2). Owner: WP0a.
import type { Family, Fmt, GameSlug, HuSrc, SolutionId, SolutionKey } from '../contracts/ids.ts';
import type { Street } from '../contracts/node.ts';

export interface GameInfo { slug: GameSlug; label: string; prefix: string; families: Family[]; tag?: string }

/** Display order (§1.2): 2-7 · A-5 · High · Badeucy · Badacey · Archie 66 · Badugi. */
export const GAMES: readonly GameInfo[] = [
  { slug: 'deuce', label: '2-7', prefix: '', families: ['hu', 'mw', 'rc', 'td'] },
  { slug: 'a5', label: 'A-5', prefix: 'a5_', families: ['hu', 'mw', 'rc', 'td'] },
  { slug: 'high', label: 'High', prefix: 'high_', families: ['hu', 'mw', 'rc'] },
  { slug: 'badeucy', label: 'Badeucy', prefix: 'badeucy_', families: ['hu', 'mw', 'rc'] },
  { slug: 'badacey', label: 'Badacey', prefix: 'badacey_', families: ['hu', 'mw', 'rc'] },
  { slug: 'archie', label: 'Archie 66', prefix: 'archie_', families: ['hu', 'mw', 'rc'] },
  { slug: 'badugi', label: 'Badugi', prefix: 'badugi_', families: ['td'], tag: 'TD only' },
];

export const GAME_ORDER: readonly GameSlug[] = GAMES.map((g) => g.slug);
export const FAMILIES: readonly Family[] = ['hu', 'mw', 'rc', 'td'];
export const FMTS: readonly Fmt[] = ['cash', 'mtt'];

export const FAMILY_LABEL: Record<Family, string> = { hu: 'Heads-up NL', mw: 'Multiway preflop', rc: 'Real-card HU', td: 'Fixed limit' };
export const FAMILY_SHORT: Record<Family, string> = { hu: 'HU', mw: 'MW', rc: 'RC', td: 'TD' };
export const FAMILY_GLYPH: Record<Family, string> = { hu: '⟷', mw: '◯', rc: '◎', td: '≡' };
export const FAMILY_GROUP: Record<Family, 'Single draw' | 'Triple draw'> = { hu: 'Single draw', mw: 'Single draw', rc: 'Single draw', td: 'Triple draw' };
export const FMT_LABEL: Record<Fmt, string> = { cash: 'Cash', mtt: 'MTT' };

const BY_SLUG = new Map<string, GameInfo>(GAMES.map((g) => [g.slug, g]));

export function isGameSlug(s: unknown): s is GameSlug { return typeof s === 'string' && BY_SLUG.has(s); }
export function isFamily(s: unknown): s is Family { return s === 'hu' || s === 'mw' || s === 'rc' || s === 'td'; }
export function isFmt(s: unknown): s is Fmt { return s === 'cash' || s === 'mtt'; }
export function gameInfo(g: GameSlug): GameInfo { return BY_SLUG.get(g) as GameInfo; }
export function gameLabel(g: GameSlug): string { return BY_SLUG.get(g)?.label ?? g; }
/** File prefix of the HU RangeFile / card model / equity research files ('' for 2-7). */
export function filePrefix(g: GameSlug): string { return BY_SLUG.get(g)?.prefix ?? ''; }
export function familyGames(f: Family): GameSlug[] { return GAMES.filter((g) => g.families.includes(f)).map((g) => g.slug); }
export function familySupports(f: Family, g: GameSlug): boolean { return BY_SLUG.get(g)?.families.includes(f) ?? false; }

/** Static full-tree coverage (D3): used only to pick the parse-time default of `src`; the catalog stays the source of truth. */
export const FULL_DEPTHS: Record<Fmt, readonly number[]> = { cash: [50, 100, 150, 200], mtt: [50, 75, 100] };
export function defaultHuSrc(game: GameSlug, fmt: Fmt, depth: number): HuSrc {
  return game !== 'badugi' && FULL_DEPTHS[fmt].includes(depth) ? 'full' : 'pre';
}

export const DEFAULT_GAME: GameSlug = 'deuce';
/** Canonical default solution (D8): `#/study/hu/deuce/cash-100?src=full`. */
export const DEFAULT_SOLUTION: SolutionId = { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' };

/** "hu:deuce:cash:100:full" | "mw:deuce:mtt:30:4" | "rc:high:cash:100" | "td:badugi:mtt:10" (§1.2). */
export function solutionKey(sol: SolutionId): SolutionKey {
  const base = `${sol.family}:${sol.game}:${sol.fmt}:${sol.depth}`;
  if (sol.family === 'hu') return `${base}:${sol.src ?? defaultHuSrc(sol.game, sol.fmt, sol.depth)}`;
  if (sol.family === 'mw') return `${base}:${sol.seats ?? 6}`;
  return base;
}

/** Number of `:`-separated fields of a key of this family (hu and mw: 5, rc and td: 4). */
export function solutionKeyArity(f: Family): number { return f === 'hu' || f === 'mw' ? 5 : 4; }

export function parseSolutionKey(key: string): SolutionId | null {
  const p = key.split(':');
  const [family, game, fmt, d, extra] = p;
  if (!isFamily(family) || !isGameSlug(game) || !isFmt(fmt)) return null;
  if (p.length !== solutionKeyArity(family)) return null;
  const depth = Number(d);
  if (!Number.isFinite(depth) || depth <= 0) return null;
  if (family === 'hu') {
    if (extra !== 'pre' && extra !== 'full') return null;
    return { family, game, fmt, depth, src: extra };
  }
  if (family === 'mw') {
    const seats = Number(extra);
    if (!Number.isInteger(seats) || seats < 3 || seats > 8) return null;
    return { family, game, fmt, depth, seats };
  }
  return { family, game, fmt, depth };
}

export function sameSolution(a: SolutionId, b: SolutionId): boolean {
  return a.family === b.family && a.game === b.game && a.fmt === b.fmt && a.depth === b.depth
    && (a.seats ?? null) === (b.seats ?? null) && (a.src ?? null) === (b.src ?? null);
}

/** "2-7 · HU · Cash 100bb · Full" style title. */
export function solutionTitle(sol: SolutionId): string {
  const parts = [gameLabel(sol.game), sol.family === 'mw' ? `${sol.seats ?? 6}-max` : FAMILY_SHORT[sol.family], `${FMT_LABEL[sol.fmt]} ${sol.depth}bb`];
  if (sol.family === 'hu') parts.push(sol.src === 'pre' ? 'Pre' : 'Full');
  return parts.join(' · ');
}

/**
 * Why the multiway Monte-Carlo best response (`mc_br_bb`, `mc_br_by_seat`) is not a certificate in files with blind-vs-blind
 * post-draw subgames (the engine's own file note, ADR-0021; scratchpad limp/multiway.md "Certificates"): the sampled best
 * response fixes the opponents' cards per deal and, through the post-draw betting round, effectively sees the opponent's
 * made hand. One sentence, shared by the certificate badges, the Library notes and HONEST_SCOPE.
 */
export const MW_POST_BR_CAVEAT =
  'Through the post-draw betting round the sampled best response is clairvoyant (it fixes the opponents’ cards per deal and effectively sees the opponent’s made hand), so the gap it reports is biased high by several bb, does not shrink with iterations and is not an exploitability certificate; convergence there rests on the abstraction regret bound and agreement across seeds.';

/**
 * Why a multiway line was not exported (crates/deuce-cli/src/sixmax_export.rs `enumerate_pruned`): pre-draw lines below
 * THR_PRE = 0.0003 public reach, lines inside a blind-vs-blind post-draw subtree (draw and post-draw betting nodes) below
 * THR_POST = 0.00002. `street` is the street of the node holding the pruned action ('pre' or unknown → THR_PRE). A pruned
 * line CONTINUES in the solver (it is not a hand end); `continues` 'draw' names a closing action whose pot goes on to the
 * draw (e.g. a blind-vs-blind call into the post-draw subgame).
 */
export function mwPrunedReason(street?: Street | null, continues?: 'draw' | null): string {
  const head = continues === 'draw' ? 'Line continues to the draw — not exported' : 'Line continues — not exported';
  return street && street !== 'pre'
    ? `${head}: public reach below 0.002% (exporter THR_POST, post-draw subtree)`
    : `${head}: public reach below 0.03% (exporter THR_PRE)`;
}

/** Honest-scope text (§5.5), one string constant (rendered by Library › About and ScopeNote). */
export const HONEST_SCOPE_TITLE = 'Honest scope.';
export const HONEST_SCOPE =
  'Heads-up v1 RFI is a late-position vs the big blind opening range (heads-up subgame), not full-ring positional RFI. ' +
  'Solved with real CFR+ over an abstracted game; whether a heads-up file offers the open-limp, an open-jam and a post-draw betting round is read from the file (Library › About lists it per depth). ' +
  'Multiway (3/4/5-max 2-7 MTT and 6/7/8-max) is a full multi-size preflop MCCFR betting solve (every seat, two in-band open sizes per seat, capped raise ladder, ≤ 3 players to the draw) with an all-in draw-equity leaf. ' +
  'It is a strong approximation, not a certified equilibrium: its real-game best-response gap (mc_br_bb) is reported per spot and per seat, and the abstraction regret bound certifies only that the bucketed game converged. ' +
  'Files that offer the small-blind complete (cash only) continue every blind-vs-blind pot, limped or raised, into a draw and one heads-up post-draw betting round; every other multiway pot ends at the all-in draw-equity leaf. ' +
  'In those files mc_br_bb is not a valid certificate: ' + MW_POST_BR_CAVEAT.charAt(0).toLowerCase() + MW_POST_BR_CAVEAT.slice(1) + ' ' +
  'Real-card snow solves use MCCFR over real cards (card removal) with a blocker-tier abstraction; they are separate solves from the class-level heads-up files and do not agree with them on how often, or with which hands, the late position limps. ' +
  'Triple Draw is fixed-limit heads-up with one modeled draw (later draws pat-only); its street summaries are pooled across lines. ' +
  'Blinds 0.5/1 bb; MTT adds a 1.5bb big-blind ante (dead money).';
