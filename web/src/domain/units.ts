// Action ordering, colour levels, bet sizes, street labels and line-token helpers (SPEC §1.3.2, §3.1.4, §4.4).
// Pure module: relative `.ts` imports, `import type` only from contracts (SPEC §4.1 rule 2). Owner: WP0a.
import type { Family, HuSrc } from '../contracts/ids.ts';
import type { ActionFamily, Street } from '../contracts/node.ts';

/**
 * LEGACY fallback of the HU RangeFile synthetic-tree sizes (§4.4.1): the v1 lattice (`BetSizes::for_spot`,
 * crates/deuce-game/src/config.rs). Files that carry a top-level `sizes` object use those instead (`huSizesOf`); only files
 * exported before per-depth sizes existed fall back to this.
 */
export const HU_PRE_SIZES = { open: 2.5, threeBet: 8.5, fourBet: 19, iso: 4.5, limpThreeBet: 13 } as const;

/** The engine's 4-bet multiplier over the 3-bet it faces (fallback when a file names a small 3-bet without its 4-bet). */
export const HU_FOUR_BET_MULT = 2.235;

/** Raw `sizes` object of a HU RangeFile / humc / full-hand file (data contract A; uncapped nominal "to" amounts in bb). */
export interface RawHuSizes {
  open_to?: number; three_bet_to?: number; four_bet_to?: number; iso_to?: number | number[]; iso_3bet_to?: number; iso_big_3bet_to?: number; open_jam?: boolean;
  /** Engine addition: the BB's small 3-bet over the open (2.5× open) and the opener's 4-bet facing it. */
  three_bet_small_to?: number; four_bet_small_to?: number;
  /** Engine addition: the BB may jam over the open (present wherever the primary 3-bet is below the stack). */
  three_bet_jam?: boolean;
}

/** Resolved HU pre-draw sizes ("to" amounts in bb, uncapped; the adapters cap at the effective stack). */
export interface HuSizes {
  open: number; threeBet: number; fourBet: number;
  /** BB iso-raise sizes over a limp, ascending (1 or 2 entries). */
  iso: number[];
  /** Limper's re-raise "to" facing the small iso (`iso[0]`; file `iso_3bet_to`). */
  limpThreeBet: number;
  /**
   * Limper's re-raise "to" facing the big iso (`iso[1]`; file `iso_big_3bet_to`, an engine addition to contract A). Null
   * with one iso size, or for files that predate the field (the adapters then fall back to `limpThreeBet`).
   */
  isoBig3Bet: number | null;
  /** The file's tree offers an open-jam at the root. */
  openJam: boolean;
  /**
   * BB's small 3-bet over the open (file `three_bet_small_to`, an engine addition) and the opener's 4-bet facing it
   * (`four_bet_small_to`, else 2.235× the small 3-bet); null for files without the second 3-bet size.
   */
  threeBetSmall: number | null; fourBetSmall: number | null;
  /** The BB may jam over the open (file `three_bet_jam`). */
  threeBetJam: boolean;
  /** True when the sizes come from the file (false: the legacy fallback). */
  fromFile: boolean;
}

const finitePos = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0;

/**
 * Sizes of a HU file: the file's `sizes` (data contract A) when present, else the legacy `open_to_bb` field (probe exports),
 * else `HU_PRE_SIZES`. Missing fields fall back one by one.
 */
export function huSizesOf(raw: RawHuSizes | null | undefined, legacyOpenTo?: number | null): HuSizes {
  const L = HU_PRE_SIZES;
  const isoRaw = raw?.iso_to;
  const iso = (Array.isArray(isoRaw) ? isoRaw : isoRaw != null ? [isoRaw] : []).filter(finitePos).sort((a, b) => a - b).slice(0, 2);
  const open = finitePos(raw?.open_to) ? raw.open_to : finitePos(legacyOpenTo) ? legacyOpenTo : L.open;
  const small = finitePos(raw?.three_bet_small_to) ? raw.three_bet_small_to : null;
  return {
    open,
    threeBet: finitePos(raw?.three_bet_to) ? raw.three_bet_to : L.threeBet,
    fourBet: finitePos(raw?.four_bet_to) ? raw.four_bet_to : L.fourBet,
    iso: iso.length ? iso : [L.iso],
    limpThreeBet: finitePos(raw?.iso_3bet_to) ? raw.iso_3bet_to : L.limpThreeBet,
    isoBig3Bet: iso.length > 1 && finitePos(raw?.iso_big_3bet_to) ? raw.iso_big_3bet_to : null,
    openJam: raw?.open_jam === true,
    threeBetSmall: small,
    fourBetSmall: small == null ? null : finitePos(raw?.four_bet_small_to) ? raw.four_bet_small_to : Number((small * HU_FOUR_BET_MULT).toFixed(1)),
    threeBetJam: raw?.three_bet_jam === true,
    fromFile: raw != null || finitePos(legacyOpenTo),
  };
}

/** Limper's re-raise "to" facing iso `i` (0 small, 1 big), uncapped: the big-iso size when the file has it, else `limpThreeBet`. */
export function huLimpReraiseTo(s: HuSizes, i: number): number {
  return i === 1 && s.isoBig3Bet != null ? s.isoBig3Bet : s.limpThreeBet;
}

/**
 * One-line size legend ("open 2.2 · 3-bet 8.5 · 4-bet 19 · iso 3 / 4.5 · limp-3-bet 10 / 17.5 · open-jam"), capped at the
 * stack. The limp-3-bet entries pair with the iso entries; a big iso that is all-in has no re-raise (shown as "—").
 * Files with a second 3-bet size list it after the primary one, and the 4-bets pair with them ("3-bet 9.3 / 6.9 · 4-bet
 * 20.8 / 15.4"); "3-bet-jam" marks a BB jam over the open. A 4-bet facing an all-in 3-bet does not exist ("—").
 */
export function huSizesLegend(s: HuSizes, depthBb: number | null = null): string {
  const allin = (x: number) => depthBb != null && x >= depthBb - 1e-9;
  const f = (x: number) => (allin(x) ? 'all-in' : fmtBb(x));
  const re = s.isoBig3Bet != null && s.iso.length > 1
    ? `${f(s.limpThreeBet)} / ${allin(s.iso[1]) ? '—' : f(s.isoBig3Bet)}`
    : f(s.limpThreeBet);
  const small = s.threeBetSmall;
  const four = (tb: number, fb: number) => (allin(tb) ? '—' : f(fb));
  const tb = small != null ? `${f(s.threeBet)} / ${f(small)}` : f(s.threeBet);
  const fb = small != null ? `${four(s.threeBet, s.fourBet)} / ${four(small, s.fourBetSmall ?? small * HU_FOUR_BET_MULT)}` : f(s.fourBet);
  const parts = [`open ${f(s.open)}`, `3-bet ${tb}`, `4-bet ${fb}`, `iso ${s.iso.map(f).join(' / ')}`, `limp-3-bet ${re}`];
  if (s.threeBetJam) parts.push('3-bet-jam');
  if (s.openJam) parts.push('open-jam');
  return parts.join(' · ');
}

/** MTT big-blind ante, dead money (D22). */
export const MTT_ANTE_BB = 1.5;

/**
 * Sum of both players' node EVs (net bb from hand start) in a two-player EV tree, i.e. the money in the pot that
 * neither player posted. HU full-hand trees (LP vs BB subgame) carry the 0.5 bb small blind as dead money, cash and MTT
 * (root pot 1.5 / 3.0; LP fold 0, BB fold −1.0 / −2.5; the MTT ante is the BB's own money), so LP EV + BB EV = +0.5
 * at every node. TD walk trees are genuinely zero-sum (SB fold −0.5, BB fold −1.0 / −2.5). Verified against every
 * shipped fullhand_* / tdwalk_* file. Null for families without a two-player EV tree.
 */
export function huEvSum(family: Family, src?: HuSrc): number | null {
  if (family === 'td') return 0;
  if (family === 'hu' && src === 'full') return 0.5;
  return null;
}

/** The other player's node EV from the actor's (see `huEvSum`); null when it cannot be derived. */
export function opponentNodeEv(family: Family, src: HuSrc | undefined, actorEv: number | null): number | null {
  const sum = huEvSum(family, src);
  return sum == null || actorEv == null || !Number.isFinite(actorEv) ? null : sum - actorEv;
}

/** How the opponent's node EV was derived, for captions next to it. */
export function opponentEvNote(family: Family, src?: HuSrc): string {
  return huEvSum(family, src) === 0.5 ? '0.5 dead SB − actor EV' : 'zero-sum: −actor EV';
}

const HU_STREETS: Record<Street, string> = { pre: 'Pre-draw', draw1: 'Draw', bet1: 'Post-draw', draw2: '—', bet2: '—', draw3: '—', bet3: '—' };
const TD_STREETS: Record<Street, string> = { pre: 'Pre-draw', draw1: 'Draw 1', bet1: 'Bet 2', draw2: 'Draw 2', bet2: 'Bet 3', draw3: 'Draw 3', bet3: 'Bet 4' };

/** Street display labels per family (§4.4.2 table). */
export const STREET_LABEL: Record<Family, Record<Street, string>> = { hu: HU_STREETS, rc: HU_STREETS, mw: HU_STREETS, td: TD_STREETS };

export const STREETS: readonly Street[] = ['pre', 'draw1', 'bet1', 'draw2', 'bet2', 'draw3', 'bet3'];
export function isDrawStreet(s: Street): boolean { return s === 'draw1' || s === 'draw2' || s === 'draw3'; }

// ───────────────────────── ordering ─────────────────────────

export interface OrderableAction { key: string; family: ActionFamily; level: number; sizeBb: number | null; potPct: number | null }

const PASSIVE_RANK: Record<string, number> = { call: 0, check: 1, limp: 2 };

function orderRank(a: OrderableAction): number {
  switch (a.family) {
    case 'allin': return 0;
    case 'aggressive': return 1;
    case 'passive': return 2 + (PASSIVE_RANK[a.key] ?? 0) / 10;
    case 'fold': return 3;
    case 'draw': return 4 + a.level / 10;
  }
}

/**
 * Display order (§4.4): aggressive by size desc (all-in first), then call, check, limp, then fold.
 * Draws: Pat, D1, D2, D3. Stable for ties. Never hard-code action order elsewhere (D25).
 */
export function orderActions<T extends OrderableAction>(actions: readonly T[]): T[] {
  return actions
    .map((a, i) => ({ a, i }))
    .sort((x, y) => {
      const r = orderRank(x.a) - orderRank(y.a);
      if (r !== 0) return r;
      if (x.a.family === 'aggressive') {
        const s = (y.a.sizeBb ?? -1) - (x.a.sizeBb ?? -1);
        if (s !== 0) return s;
        const p = (y.a.potPct ?? -1) - (x.a.potPct ?? -1);
        if (p !== 0) return p;
        const l = y.a.level - x.a.level;
        if (l !== 0) return l;
      }
      return x.i - y.i;
    })
    .map((x) => x.a);
}

// ───────────────────────── colour levels ─────────────────────────

/** Level 7 = all-in. Aggressive 1..6; draw 0..3; passive and fold 0. */
export const LEVEL_ALLIN = 7;

export interface LevelAction { kind: string; sizeBb: number | null; potPct: number | null }
export interface LevelNodeCtx {
  street: Street;
  /** mw: size_bb of every aggressive (non-all-in) action of the node. */
  aggSizes?: number[];
  /** Raises already made on this street along the path (TD: the blind counts as the first bet pre-draw, so it is not a raise). */
  raisesOnStreet?: number;
  /** NL post-draw: the actor faces a bet. */
  facingBet?: boolean;
}

const DRAW_LEVEL: Record<string, number> = { pat: 0, d0: 0, draw0: 0, d1: 1, draw1: 1, d2: 2, draw2: 2, d3: 3, draw3: 3 };

/** Classifies a data `kind` into an action family. */
export function familyOfKind(kind: string): ActionFamily {
  const k = kind.toLowerCase();
  if (k === 'fold') return 'fold';
  if (k === 'check' || k === 'call' || k === 'limp' || k === 'complete') return 'passive';
  if (k === 'allin' || k === 'jam' || k === 'all-in') return 'allin';
  if (k === 'draw' || k === 'pat' || k in DRAW_LEVEL) return 'draw';
  return 'aggressive';
}

function nearestPotLevel(pct: number): number {
  const table: [number, number][] = [[25, 1], [50, 2], [75, 3], [100, 4], [150, 5]];
  let best = table[0];
  for (const t of table) if (Math.abs(t[0] - pct) < Math.abs(best[0] - pct)) best = t;
  return best[1];
}

/**
 * Colour level of an action (§3.1.4); `ds/actionColors.ts` maps the level to a token.
 * - HU / RC preflop: open / iso → 3, 3-bet → 4, 4-bet → 5, jam → all-in.
 * - Post-draw NL bets by pot %: 25 → 1 … 150 → 5; a raise facing a bet → 5, or 6 after an earlier raise on the street.
 * - Multiway: the node's aggressive sizes spread over levels 2…5 (two sizes → 2 and 4; four → 2, 3, 4, 5).
 * - TD: bet → 2, first raise → 3, second raise → 5, cap → 6.
 * Draw actions: the draw count (`size_bb` for kind `draw`).
 */
export function levelOf(action: LevelAction, node: LevelNodeCtx, family: Family): number {
  const kind = action.kind.toLowerCase();
  const fam = familyOfKind(kind);
  if (fam === 'fold' || fam === 'passive') return 0;
  if (fam === 'allin') return LEVEL_ALLIN;
  if (fam === 'draw') {
    if (kind === 'draw') return Math.max(0, Math.min(3, Math.round(action.sizeBb ?? 0)));
    return DRAW_LEVEL[kind] ?? 0;
  }
  if (family === 'td') {
    if (kind === 'bet') return 2;
    const r = node.raisesOnStreet ?? 0;
    return r <= 0 ? 3 : r === 1 ? 5 : 6;
  }
  if (family === 'mw') {
    const sizes = [...new Set(node.aggSizes ?? [])].sort((a, b) => a - b);
    const n = sizes.length;
    if (n <= 1) return 3;
    const i = Math.max(0, sizes.findIndex((s) => Math.abs(s - (action.sizeBb ?? NaN)) < 1e-9));
    return 2 + Math.min(3, Math.floor((i * 4) / n));
  }
  // hu / rc
  if (node.street === 'pre') {
    if (kind === '3bet') return 4;
    if (kind === '3bet_small') return 3; // the BB's small 3-bet beside the primary one: a step below it
    if (kind === '4bet_small') return 5;
    if (kind === '4bet' || kind === '5bet') return 5;
    return 3; // open, iso, raise
  }
  if (kind === 'raise' || node.facingBet) return (node.raisesOnStreet ?? 0) > 0 ? 6 : 5;
  if (action.potPct != null) return nearestPotLevel(action.potPct);
  return 3;
}

// ───────────────────────── sizes ─────────────────────────

/** Trims trailing zeros: 2.5 → "2.5", 3 → "3", 8.50 → "8.5". */
export function fmtBb(x: number, dp = 2): string {
  if (!Number.isFinite(x)) return '—';
  return String(Number(x.toFixed(dp)));
}

/**
 * A number with the typographic minus U+2212 for negatives (no plus sign): scores and other plain signed figures, so
 * they align with the "−1.14 bb" losses beside them. Rounds first, so −0.04 at 1 dp prints "0.0", never "−0.0".
 */
export function fmtMinus(x: number | null | undefined, dp = 0, empty = '–'): string {
  if (x == null || !Number.isFinite(x)) return empty;
  const t = Math.abs(x).toFixed(dp);
  return x < 0 && Number(t) !== 0 ? `\u2212${t}` : t;
}

/**
 * Whole percent without the sign, shared by every heat / tier table (Snow tab, Card-removal report, draw heat cells):
 * 0.4315 → "43"; a positive value under 0.5 % reads "<1" (never "0" for something that happens). Null / NaN → "—".
 */
export function fmtPct0(x: number | null | undefined): string {
  if (x == null || !Number.isFinite(x)) return '—';
  if (x > 0 && x < 0.005) return '<1';
  return String(Math.round(x * 100));
}

/**
 * A signed figure that always carries a sign: "+1.20" / "−0.35" (U+2212), for EV and net results. Rounds first, so
 * a value that rounds to zero prints "+0.00", never "−0.00".
 */
export function fmtPlusMinus(x: number | null | undefined, dp = 2, empty = '–'): string {
  if (x == null || !Number.isFinite(x)) return empty;
  const t = Math.abs(x).toFixed(dp);
  return `${x < 0 && Number(t) !== 0 ? '\u2212' : '+'}${t}`;
}

/** "3bb", or "all-in" when the size reaches the stack depth (§4.4.1, §4.4.3). */
export function bbLabel(sizeBb: number, depthBb: number | null = null): string {
  if (depthBb != null && sizeBb >= depthBb - 1e-9) return 'all-in';
  return `${fmtBb(sizeBb)}bb`;
}

/** Parses "(75% pot)" out of a NL label; null when absent. */
export function potPctFromLabel(label: string): number | null {
  const m = /\((\d+(?:\.\d+)?)% pot\)/.exec(label);
  return m ? Number(m[1]) : null;
}

/** Strips the meaningless FL "(x% pot)" suffix (D27). */
export function stripPotSuffix(label: string): string { return label.replace(/\s*\(\d+(?:\.\d+)?% pot\)/g, '').trim(); }

// ───────────────────────── line tokens (§1.3.2) ─────────────────────────

export type LineToken =
  | { t: 'f' } | { t: 'x' } | { t: 'c' } | { t: 'l' } | { t: 'a' } | { t: 'p' }
  | { t: 'r'; size: number | null } | { t: 'b'; pct: number | null } | { t: 'd'; n: 1 | 2 | 3 }
  | { t: '@'; pos: string } | { t: '~'; id: string };

export function parseLineToken(tok: string): LineToken | null {
  if (tok === 'f' || tok === 'x' || tok === 'c' || tok === 'l' || tok === 'a' || tok === 'p') return { t: tok };
  let m = /^r(\d+(?:\.\d+)?)?$/.exec(tok);
  if (m) return { t: 'r', size: m[1] != null ? Number(m[1]) : null };
  m = /^b(\d+(?:\.\d+)?)?$/.exec(tok);
  if (m) return { t: 'b', pct: m[1] != null ? Number(m[1]) : null };
  m = /^d([123])$/.exec(tok);
  if (m) return { t: 'd', n: Number(m[1]) as 1 | 2 | 3 };
  m = /^@([A-Z][A-Z0-9]*)$/.exec(tok);
  if (m) return { t: '@', pos: m[1] };
  m = /^~(\d+)$/.exec(tok);
  if (m) return { t: '~', id: m[1] };
  return null;
}

/**
 * A line token for display: raise sizes rounded to one decimal ("r6.625" → "r6.6", "r10.75" → "r10.8", "r3" → "r3").
 * Raw tokens stay in URLs and stored records; this is for text only.
 */
export function displayLineToken(tok: string): string {
  const m = /^r(\d+\.\d+)$/.exec(tok);
  return m ? `r${fmtBb(Number(m[1]), 1)}` : tok;
}

/** "r-c-d2" → ['r','c','d2']; '' → []. */
export function splitLine(s: string | null | undefined): string[] { return s ? s.split('-').filter((t) => t.length > 0) : []; }
export function joinLine(tokens: readonly string[]): string { return tokens.join('-'); }

/**
 * Canonical multiway writer (§1.3.2): a run of ≥ 1 folds that ends at a non-fold action is written `@<POS of the actor>`.
 * `actorAt(prefix)` returns the position label of the seat to act after the explicit tokens `prefix`.
 * `f-f-r3` → `@CO-r3` (6-max: UTG2, HJ fold, CO raises). A trailing fold run stays explicit.
 */
export function compressFoldRuns(tokens: readonly string[], actorAt: (prefix: readonly string[]) => string | null): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < tokens.length) {
    if (tokens[i] !== 'f') { out.push(tokens[i]); i++; continue; }
    let j = i;
    while (j < tokens.length && tokens[j] === 'f') j++;
    if (j >= tokens.length) { for (let k = i; k < j; k++) out.push('f'); break; }
    const pos = actorAt(tokens.slice(0, j));
    if (pos == null) { for (let k = i; k < j; k++) out.push('f'); } else out.push(`@${pos}`);
    i = j;
  }
  return out;
}

/**
 * Expands `@POS` tokens into explicit folds: take `fold` until the actor is POS.
 * Returns null when POS is never reached within `maxFolds` folds (the caller reports a partial line).
 */
export function expandAtTokens(tokens: readonly string[], actorAt: (prefix: readonly string[]) => string | null, maxFolds = 16): string[] | null {
  const out: string[] = [];
  for (const tok of tokens) {
    if (!tok.startsWith('@')) { out.push(tok); continue; }
    const pos = tok.slice(1);
    let n = 0;
    while (actorAt(out) !== pos) {
      if (n++ >= maxFolds || actorAt(out) == null) return null;
      out.push('f');
    }
  }
  return out;
}
