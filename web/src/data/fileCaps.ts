// Data-driven solution capabilities (limp lines, post-draw betting, open-jam) per solution file. Pure module (relative `.ts`
// imports). `scripts/verify-catalog.ts` reads every file under public/ranges and writes `generated/caps.json` with
// `capsFlagsOf`; the catalog loads that index lazily (`catalog.ensureCapsIndex`) so the picker glyphs, Omnibox limp spots,
// the Depth badge and the Quality notes describe what the files contain instead of a depth rule. A file missing from the
// index (index not loaded, or a file added without regenerating it) falls back to the legacy rule in `catalog.ts`.
import { huSizesOf, type RawHuSizes } from '../domain/units.ts';

type Table = Record<string, Record<string, number>>;

/** Capabilities of one solution file. */
export interface FileCaps {
  /** The tree offers an open-limp / SB complete. */
  limp: boolean;
  /** A post-draw betting round is modeled in every pot (HU / rc / full / mw global). */
  postDraw: boolean;
  /** Multiway: post-draw betting in blind-vs-blind pots (limped or raised) only. */
  postDrawBvb: boolean;
  /** The opener may open-jam at the root. */
  openJam: boolean;
  /** HU nominal pre-draw sizes when the file carries them (contract A/B `sizes`); absent = legacy lattice. */
  sizes?: RawHuSizes;
  /** Multiway in-band open sizes per seat (contract C `open_sizes_by_seat`); absent = the legacy 2 / 3 lattice. */
  openSizesBySeat?: Record<string, number[]>;
}

const nonEmpty = (t: unknown): boolean => !!t && typeof t === 'object' && Object.keys(t as object).length > 0;
const hasKey = (t: Table | undefined, k: string) => !!t && Object.values(t).some((row) => row && k in row);
const hasMass = (t: Table | undefined, k: string) => !!t && Object.values(t).some((row) => (row?.[k] ?? 0) > 0);

/**
 * Flags string of a caps record: `l` limp, `p` post-draw, `b` BvB post-draw, `j` open-jam (stable order), then, for files
 * with sizes, `@open/3bet/4bet/iso[,iso_big]/iso3bet[,iso_big_3bet]` (e.g. `lpj@2/6.5/14/3,4.5/10,15`) and, for files with
 * the engine's second 3-bet size, `/3bet_small,4bet_small[,J]` (`J`: the BB may jam over the open; e.g.
 * `lp@2.75/9.3/20.8/3.5,6/10,17.5/6.9,15.4,J`), or for multiway files with per-seat open sizes `@SEAT=a,b;SEAT=a,b` (e.g.
 * `lb@UTG2=2.5,3;SB=2,2.3`).
 */
export function capsToFlags(c: FileCaps): string {
  const f = `${c.limp ? 'l' : ''}${c.postDraw ? 'p' : ''}${c.postDrawBvb ? 'b' : ''}${c.openJam ? 'j' : ''}`;
  if (c.openSizesBySeat) return `${f}@${Object.entries(c.openSizesBySeat).map(([seat, xs]) => `${seat}=${xs.join(',')}`).join(';')}`;
  if (!c.sizes) return f;
  const s = huSizesOf(c.sizes);
  const second = s.threeBetSmall != null ? `/${s.threeBetSmall},${s.fourBetSmall ?? ''}${s.threeBetJam ? ',J' : ''}` : s.threeBetJam ? '/,,J' : '';
  return `${f}@${s.open}/${s.threeBet}/${s.fourBet}/${s.iso.join(',')}/${s.limpThreeBet}${s.isoBig3Bet != null ? `,${s.isoBig3Bet}` : ''}${second}`;
}
export function flagsToCaps(flags: string): FileCaps {
  const [f, sz] = flags.split('@');
  const out: FileCaps = { limp: f.includes('l'), postDraw: f.includes('p'), postDrawBvb: f.includes('b'), openJam: f.includes('j') };
  if (sz && sz.includes('=')) {
    out.openSizesBySeat = Object.fromEntries(sz.split(';').filter(Boolean).map((kv) => { const [seat, xs] = kv.split('='); return [seat, (xs ?? '').split(',').filter(Boolean).map(Number)]; }));
  } else if (sz) {
    const [open, tb, fb, iso, i3, second] = sz.split('/');
    const [i3s, i3b] = (i3 ?? '').split(',');
    const [tbs, fbs, jam] = (second ?? '').split(',');
    out.sizes = {
      open_to: Number(open), three_bet_to: Number(tb), four_bet_to: Number(fb), iso_to: (iso ?? '').split(',').map(Number), iso_3bet_to: Number(i3s),
      ...(i3b ? { iso_big_3bet_to: Number(i3b) } : {}), open_jam: out.openJam,
      ...(tbs ? { three_bet_small_to: Number(tbs) } : {}), ...(fbs ? { four_bet_small_to: Number(fbs) } : {}), ...(jam === 'J' ? { three_bet_jam: true } : {}),
    };
  }
  return out;
}

interface HuLike { post_draw_betting?: boolean; sizes?: RawHuSizes; open_to_bb?: number | null; ranges?: Record<string, Table | undefined> }
interface FullLike { root: number | string; nodes: Record<string, { actions: { kind: string }[] }>; sizes?: RawHuSizes }
interface MwLike {
  post_draw?: boolean; limp?: { sb_complete?: boolean; post_draw_bvb?: boolean }; open_sizes_by_seat?: Record<string, number[]>;
  rfi?: Record<string, Table>; tree?: Record<string, { actions: { kind: string }[] }>; tree_root?: string | number;
}

/** Capabilities of a parsed solution file, by file name family; null for files that are not a solution. */
export function capsOf(file: string, data: unknown): FileCaps | null {
  if (/^(td|tdwalk)_/.test(file) || /manifest/.test(file)) return null;
  if (/^fullhand_/.test(file)) {
    const f = data as FullLike;
    const root = f.nodes?.[String(f.root)];
    const kinds = new Set(root?.actions.map((a) => a.kind) ?? []);
    return { limp: kinds.has('limp'), postDraw: true, postDrawBvb: false, openJam: kinds.has('jam') || kinds.has('allin'), ...(f.sizes ? { sizes: f.sizes } : {}) };
  }
  if (/^sixmax_/.test(file)) {
    const f = data as MwLike;
    const treeLimp = Object.values(f.tree ?? {}).some((n) => n.actions?.some((a) => a.kind === 'limp'));
    const rfiLimp = Object.values(f.rfi ?? {}).some((t) => hasMass(t, 'limp') || hasMass(t, 'call'));
    // open-jam (staged notes: "plus an open-jam at ≤30bb"): the first seat to act may go all-in unopened
    const root = f.tree_root != null ? f.tree?.[String(f.tree_root)] : undefined;
    const treeJam = !!root?.actions?.some((a) => a.kind === 'allin' || a.kind === 'jam');
    const opens = f.open_sizes_by_seat && Object.keys(f.open_sizes_by_seat).length
      ? Object.fromEntries(Object.entries(f.open_sizes_by_seat).map(([k, xs]) => [k, [...xs].sort((a, b) => a - b)]))
      : null;
    return {
      // the engine's `post_draw` is set by any post-draw subgame; with `limp.post_draw_bvb` it is the blind-vs-blind one only
      limp: !!f.limp?.sb_complete || treeLimp || rfiLimp, postDraw: !!f.post_draw && !f.limp?.post_draw_bvb, postDrawBvb: !!f.limp?.post_draw_bvb,
      openJam: treeJam,
      ...(opens ? { openSizesBySeat: opens } : {}),
    };
  }
  const f = data as HuLike;
  if (!f?.ranges) return null;
  const r = f.ranges;
  const sizes = f.sizes ?? (f.open_to_bb != null ? { open_to: f.open_to_bb } : null);
  return {
    limp: nonEmpty(r.bb_vs_limp) || hasMass(r.rfi, 'limp'),
    postDraw: !!f.post_draw_betting,
    postDrawBvb: false,
    openJam: hasKey(r.rfi, 'jam') || hasKey(r.rfi, 'allin') || huSizesOf(f.sizes).openJam,
    ...(sizes ? { sizes } : {}),
  };
}
