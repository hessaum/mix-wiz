// verify-preflop (SPEC §7.2, §4.5.8, D4): the RangeFile / full-tree preflop consistency guard.
// For each of the 42 (game, format, depth) pairs that have both a RangeFile and a full-hand tree, and each preflop spot
// (rfi = root; bb_3bet = root→open; opener_vs_3bet = →3bet; opener_vs_3bet_small = →3bet_small; opener_vs_3bet_jam =
// →open→jam; bb_vs_limp = root→limp; opener_vs_iso = →smallest iso raise; opener_vs_iso_big = →second iso raise;
// bb_vs_openjam = root→jam), it records the max over on-rows (full-tree row max >
// 0.005) of |σ_full − σ_pre|; a spot is allowed when that gap ≤ 0.005 and the pair is not hard-denied (every archie depth,
// a5 MTT 100) and both files use the same open size (the RangeFile's `sizes.open_to`, legacy 2.5, vs the full root open).
// Full-tree actions map to RangeFile columns by kind, except the open-jam (`jam` → `jam`/`allin`), the BB's jam over the
// open (`jam` → `3bet_jam`) and the BB iso raises (by size: smallest → `iso` / legacy `raise`, second → `iso_big`).
// Pairs whose RangeFile has two 3-bet sizes record them (`three_bet_to`, `three_bet_jam`) so the app tells the sized
// 3-bet spots apart (like `iso_to`). Output: src/data/generated/preflopGuard.json, which
// `data/derive/preview.ts#previewAllowed` reads. Fails when the committed file differs from the regenerated one.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Checker, RANGES, SRC, isMain, main, rangesJson, stableJson, syncGenerated, type RunOpts } from './lib/harness.ts';
import * as previewMod from '../src/data/derive/preview.ts';
import type { Fmt, GameSlug } from '../src/contracts/ids.ts';
import { huSizesOf, type RawHuSizes } from '../src/domain/units.ts';

export const GUARD_PATH = join(SRC, 'data', 'generated', 'preflopGuard.json');
export const GUARD_THRESHOLD = 0.005;
const ROW_ON = 0.005;
const PREFIX: Record<string, string> = { deuce: '', a5: 'a5_', high: 'high_', badeucy: 'badeucy_', badacey: 'badacey_', archie: 'archie_' };
export const SPOTS = ['rfi', 'bb_3bet', 'opener_vs_3bet', 'opener_vs_3bet_small', 'opener_vs_3bet_jam', 'bb_vs_limp', 'opener_vs_iso', 'opener_vs_iso_big', 'bb_vs_openjam'] as const;
type Spot = (typeof SPOTS)[number];

interface FhAction { kind: string; label: string; size_bb: number; to: number }
interface FhNode { phase: string; player: number; space: string; pot_bb: number; actions: FhAction[]; strategy: number[][]; ev: number[][] }
export interface FullHand { game: string; format: string; depth_bb: number; root: number; pre_classes: { slug: string }[]; post_classes: { slug: string }[]; nodes: Record<string, FhNode>; opener_ev_bb: number; iterations: number }
interface RangeFile { classes: { slug: string }[]; class_weights: Record<string, number>; ranges: Partial<Record<Spot, Record<string, Record<string, number>>>>; sizes?: RawHuSizes; open_to_bb?: number | null }

export function hardDenied(game: string, fmt: string, depth: number): string | null {
  if (game === 'archie') return 'archie (every depth)';
  if (game === 'a5' && fmt === 'mtt' && depth === 100) return 'a5 MTT 100';
  return null;
}

export function fullHandFiles(): { file: string; game: string; fmt: Fmt; depth: number }[] {
  return readdirSync(RANGES)
    .map((f) => /^fullhand_([a-z0-9]+)_(cash|mtt)_(\d+)bb\.json$/.exec(f))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ file: m[0], game: m[1], fmt: m[2] as Fmt, depth: Number(m[3]) }))
    .sort((a, b) => a.game.localeCompare(b.game) || a.fmt.localeCompare(b.fmt) || a.depth - b.depth);
}

function child(f: FullHand, n: FhNode | null, kind: string): FhNode | null {
  if (!n) return null;
  const a = n.actions.find((x) => x.kind === kind);
  return a && a.to >= 0 ? (f.nodes[String(a.to)] ?? null) : null;
}

export interface SpotGap { gap: number; allowed: boolean; rows: number }
export interface PairGuard { allowed: boolean; partial: boolean; maxGap: number; denied?: string; spots: Partial<Record<Spot, SpotGap>>; iso_to?: number[]; three_bet_to?: number[]; three_bet_jam?: boolean }

const RAISE_KINDS = new Set(['raise', 'allin', 'jam']);
/** RangeFile columns (first present wins) of a full-tree action at a spot node. */
function columnsOf(sp: Spot, n: FhNode, a: FhAction): string[] {
  if (sp === 'rfi' && (a.kind === 'jam' || a.kind === 'allin')) return ['jam', 'allin'];
  // the BB's jam over the open (engine files: bb_3bet column `3bet_jam`); `3bet_small` maps by kind
  if (sp === 'bb_3bet' && (a.kind === 'jam' || a.kind === 'allin')) return ['3bet_jam'];
  if (sp === 'bb_vs_limp' && RAISE_KINDS.has(a.kind)) {
    const sizes = n.actions.filter((x) => RAISE_KINDS.has(x.kind)).map((x) => x.size_bb).sort((x, y) => x - y);
    return sizes.indexOf(a.size_bb) === 0 ? ['iso', 'raise'] : ['iso_big'];
  }
  return [a.kind];
}
const hasCol = (t: Record<string, Record<string, number>> | undefined, k: string) => !!t && Object.values(t).some((row) => k in row);

/** The child of the i-th smallest iso raise at the BB-vs-limp node. */
function isoChild(f: FullHand, n: FhNode | null, i: number): FhNode | null {
  if (!n) return null;
  const isos = n.actions.filter((x) => RAISE_KINDS.has(x.kind)).sort((x, y) => x.size_bb - y.size_bb);
  const a = isos[i];
  return a && a.to >= 0 ? (f.nodes[String(a.to)] ?? null) : null;
}

/**
 * The guard over the shipped files (public/ranges). `src` reads another file set (scratch checks of staged exports): the
 * full-hand file list and a reader by file name.
 */
export function computeGuard(src?: { files: ReturnType<typeof fullHandFiles>; read: <T>(file: string) => T }): Record<string, PairGuard> {
  const out: Record<string, PairGuard> = {};
  const read = src?.read ?? rangesJson;
  for (const { file, game, fmt, depth } of src?.files ?? fullHandFiles()) {
    const f = read<FullHand>(file);
    const rf = read<RangeFile>(`${PREFIX[game]}${fmt}_${depth}bb.json`);
    const root = f.nodes[String(f.root)];
    const nodes: Record<Spot, FhNode | null> = {
      rfi: root, bb_3bet: null, opener_vs_3bet: null, opener_vs_3bet_small: null, opener_vs_3bet_jam: null, bb_vs_limp: null, opener_vs_iso: null,
      opener_vs_iso_big: null, bb_vs_openjam: null,
    };
    nodes.bb_3bet = child(f, root, 'open');
    nodes.opener_vs_3bet = child(f, nodes.bb_3bet, '3bet');
    nodes.opener_vs_3bet_small = child(f, nodes.bb_3bet, '3bet_small');
    nodes.opener_vs_3bet_jam = child(f, nodes.bb_3bet, 'jam') ?? child(f, nodes.bb_3bet, 'allin');
    nodes.bb_vs_limp = child(f, root, 'limp');
    nodes.opener_vs_iso = isoChild(f, nodes.bb_vs_limp, 0);
    nodes.opener_vs_iso_big = isoChild(f, nodes.bb_vs_limp, 1);
    nodes.bb_vs_openjam = child(f, root, 'jam') ?? child(f, root, 'allin');
    // both files must open to the same size, or the preview would print another tree's open
    const sizes = huSizesOf(rf.sizes, rf.open_to_bb);
    const fullOpen = root?.actions.find((a) => a.kind === 'open')?.size_bb ?? null;
    const sizeDenied = fullOpen != null && Math.abs(Math.min(sizes.open, depth) - fullOpen) > 0.051 ? `open size differs (RangeFile ${Math.min(sizes.open, depth)}, full tree ${fullOpen})` : null;
    const denied = hardDenied(game, fmt, depth) ?? sizeDenied;
    const spots: Partial<Record<Spot, SpotGap>> = {};
    for (const sp of SPOTS) {
      const n = nodes[sp];
      const table = rf.ranges[sp];
      if (!n || !table || Object.keys(table).length === 0) continue;
      let gap = 0;
      let rows = 0;
      f.pre_classes.forEach((c, ci) => {
        const row = n.strategy[ci];
        if (Math.max(...row) <= ROW_ON) return;
        rows++;
        const pre = table[c.slug] ?? {};
        n.actions.forEach((a, j) => {
          const col = columnsOf(sp, n, a).find((k) => k in pre);
          gap = Math.max(gap, Math.abs(row[j] - (col ? pre[col] ?? 0 : 0)));
        });
      });
      gap = Math.round(gap * 1e4) / 1e4;
      spots[sp] = { gap, allowed: !denied && gap <= GUARD_THRESHOLD, rows };
    }
    const vals = Object.values(spots);
    const maxGap = Math.max(0, ...vals.map((s) => s.gap));
    const allowedCount = vals.filter((s) => s.allowed).length;
    out[`${game}:${fmt}:${depth}`] = {
      allowed: allowedCount === vals.length && vals.length > 0,
      partial: allowedCount > 0 && allowedCount < vals.length,
      maxGap,
      ...(denied ? { denied } : {}),
      spots,
      ...(sizes.fromFile && sizes.iso.length > 1 ? { iso_to: sizes.iso.map((x) => Math.min(x, depth)) } : {}),
      ...(sizes.threeBetSmall != null && hasCol(rf.ranges.bb_3bet, '3bet_small') ? { three_bet_to: [sizes.threeBet, sizes.threeBetSmall].map((x) => Math.min(x, depth)) } : {}),
      ...(sizes.threeBetJam && hasCol(rf.ranges.bb_3bet, '3bet_jam') ? { three_bet_jam: true } : {}),
    };
  }
  return out;
}

/**
 * Pairs with some spots over the guard (pp gap per denied spot), from the ADR-0020 re-solve. The pre-ADR files had two:
 * deuce cash 100 bb_vs_limp 4.6 pp and a5 cash 200 bb_3bet 0.6 pp; both are fully allowed now.
 */
const PARTIAL: Record<string, Partial<Record<Spot, number>>> = {
  'a5:cash:150': { bb_3bet: 0.57 },
  'a5:mtt:50': { opener_vs_iso: 2.36 },
  'a5:mtt:75': { bb_3bet: 0.64, bb_vs_limp: 1.93 },
  'badacey:cash:50': { bb_3bet: 6.22 },
  'badacey:mtt:100': { bb_vs_limp: 2.86 },
  'badeucy:mtt:50': { opener_vs_3bet_small: 1.06 },
  'deuce:mtt:100': { opener_vs_iso_big: 0.52 },
};

export function run(opts: RunOpts): Checker {
  const ck = new Checker('verify-preflop');
  const pairs = computeGuard();
  const keys = Object.keys(pairs);
  ck.eq(keys.length, 42, '42 RangeFile / full-tree pairs');
  const full = keys.filter((k) => pairs[k].allowed);
  ck.eq(full.length, 27, '27 pairs fully allowed');
  const d100 = pairs['deuce:cash:100'];
  ck.ok(!!d100 && d100.allowed && SPOTS.every((s) => !d100.spots[s] || d100.spots[s]!.allowed), 'deuce cash 100: every spot allowed', `max gap ${((d100?.maxGap ?? 0) * 100).toFixed(2)} pp`);
  // ADR-0020 re-solve: the RangeFile and the full tree are separate solves; these spots differ by more than the guard
  for (const [k, want] of Object.entries(PARTIAL)) {
    const pg = pairs[k];
    const denied = SPOTS.filter((s) => pg?.spots[s] && !pg.spots[s]!.allowed);
    ck.ok(!!pg && pg.partial && !pg.denied && JSON.stringify(denied) === JSON.stringify(Object.keys(want)), `${k}: every spot allowed except ${Object.keys(want).join(' / ')}`, `denied ${denied.join(' / ') || 'none'}`);
    for (const [sp, gap] of Object.entries(want)) ck.near((pg?.spots[sp as Spot]?.gap ?? 0) * 100, gap, 0.05, `${k} ${sp} gap ${gap} pp`);
  }
  const archie = keys.filter((k) => k.startsWith('archie:'));
  ck.ok(archie.length === 7 && archie.every((k) => pairs[k].denied && !Object.values(pairs[k].spots).some((s) => s.allowed)), 'archie: all 7 depths hard-denied');
  ck.ok(!!pairs['a5:mtt:100']?.denied && !Object.values(pairs['a5:mtt:100'].spots).some((s) => s.allowed), 'a5 MTT 100 hard-denied');
  const others = keys.filter((k) => !pairs[k].allowed && !(k in PARTIAL) && !pairs[k].denied);
  ck.eq(others, [], 'no other pair denied');
  const sizeDenied = keys.filter((k) => pairs[k].denied?.startsWith('open size differs'));
  if (sizeDenied.length) ck.info('open size differs (preview denied)', sizeDenied.map((k) => `${k}: ${pairs[k].denied}`).join(' · '));
  ck.info('over the guard', keys.filter((k) => pairs[k].maxGap > GUARD_THRESHOLD).map((k) => `${k} ${(pairs[k].maxGap * 100).toFixed(1)}`).join(' · '));

  const doc = {
    note: 'Generated by scripts/verify-preflop.ts (SPEC §4.5.8). gap = max over full-tree on-rows of |σ_full − σ_RangeFile| per preflop spot; allowed = gap ≤ threshold and not hard-denied.',
    threshold: GUARD_THRESHOLD,
    hardDeny: ['archie:*', 'a5:mtt:100'],
    pairs,
  };
  syncGenerated(ck, GUARD_PATH, stableJson(doc), opts);

  // cross-check the app's reader (data/derive/preview.ts) when implemented
  ck.guard('data/derive/preview.ts previewAllowed agrees with the guard', () => {
    let bad = 0;
    let ex = '';
    for (const k of keys) {
      const [g, fmt, d] = k.split(':');
      for (const sp of SPOTS) {
        const s = pairs[k].spots[sp];
        if (!s) continue;
        const got = previewMod.previewAllowed(g as GameSlug, fmt as Fmt, Number(d), sp);
        if (got !== s.allowed) { bad++; ex ||= `${k} ${sp}: ${got} vs ${s.allowed}`; }
      }
    }
    ck.ok(bad === 0, 'data/derive/preview.ts previewAllowed agrees with the guard', bad ? `${bad} disagreements, e.g. ${ex}` : undefined);
  });
  return ck;
}

if (isMain(import.meta.url)) await main('verify-preflop', run);
