// verify-reach (SPEC §7.2, §4.5.1–4.5.3, D10): all 42 full-hand trees.
// - Root reach × EV: Σ_c prior[c] Σ_a σ·EV / Σ prior ≈ `opener_ev_bb` (≤ 0.002) in every file.
// - Off-path classes per decision node (reference implementation of §4.5.2, independent of data/derive):
//   A own-off (every actor row max ≤ 0.005); B opponent-off (not A, the opponent's alive set along the path is empty;
//   alive starts at prior > 0, keeps rows with σ > 0.005 at each own step, and at the draw step becomes the post tiers
//   reachable through card_model.transition.t from any alive pre class); C ⊂ B with every EV cell of the actor's on rows
//   exactly 0. Counts per file are snapshotted in scripts/snapshots/offpath.json (fails on drift).
// - Acceptance for deuce cash 100 (ADR-0020 tree: open 3, BB 3-bet 10.2 / 7.5 / jam, iso 3.5 / 6): 7,867 decision nodes,
//   A = 4,424, B = 3,135 (frozen), C = 7 (first node 6227); r-c-p → B, r-c-p-p → A, r-c-d2-d3 → B (node 1852); the class-C
//   counts per file. These reference values are recorded in docs/ADR/0020 ("Final production: off-path counts"); SPEC §0.3
//   quotes the pre-ADR-0020 tree (4,849 / 2,459 / [1,860, 1,882] / C = 1 at 6056). B here counts C ⊂ B; the app's
//   data/derive excludes C from B (3,128 + 7 = 3,135, asserted in data/derive/derive.test.ts).
import { join } from 'node:path';
import { Checker, SCRIPTS, isMain, main, rangesJson, stableJson, syncGenerated, type RunOpts } from './lib/harness.ts';
import { fullHandFiles, type FullHand } from './verify-preflop.ts';

const PREFIX: Record<string, string> = { deuce: '', a5: 'a5_', high: 'high_', badeucy: 'badeucy_', badacey: 'badacey_', archie: 'archie_' };
const DEUCE_MAP = [0, 1, 1, 2, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const TH = 0.005;
const SNAP_PATH = join(SCRIPTS, 'snapshots', 'offpath.json');

/** Class-C counts per file (ADR-0020 trees: 3-bet lattice, two iso sizes, limp + post-draw at every depth; §0.3 had the pre-ADR counts). */
const C_COUNTS: Record<string, number> = {
  'a5:cash:100': 24, 'a5:cash:150': 43, 'a5:cash:200': 47, 'a5:cash:50': 59, 'a5:mtt:50': 78, 'a5:mtt:75': 67, 'a5:mtt:100': 19,
  'badacey:cash:100': 149, 'badacey:cash:50': 107, 'badacey:mtt:50': 41, 'badacey:mtt:100': 127, 'badacey:mtt:75': 108, 'badacey:cash:150': 109, 'badacey:cash:200': 79,
  'badeucy:cash:100': 239, 'badeucy:cash:50': 85, 'badeucy:cash:150': 137, 'badeucy:mtt:50': 76, 'badeucy:mtt:75': 106, 'badeucy:mtt:100': 108, 'badeucy:cash:200': 136,
  'deuce:cash:100': 7, 'deuce:cash:150': 3, 'deuce:cash:200': 1, 'deuce:cash:50': 37, 'deuce:mtt:50': 4, 'deuce:mtt:75': 22, 'deuce:mtt:100': 44,
  'high:cash:50': 5, 'high:cash:100': 6, 'high:cash:150': 2, 'high:cash:200': 0, 'high:mtt:50': 1, 'high:mtt:75': 0, 'high:mtt:100': 0,
  'archie:cash:50': 20, 'archie:cash:100': 8, 'archie:cash:150': 5, 'archie:cash:200': 3, 'archie:mtt:50': 14, 'archie:mtt:75': 12, 'archie:mtt:100': 125,
};
const FIRST_C: Record<string, string> = { 'a5:cash:100': '6308', 'deuce:cash:100': '6227', 'high:cash:100': '6608' };

export type OffClass = 'on' | 'A' | 'B' | 'C';
export interface OffpathResult { decision: number; A: number; B: number; C: number; firstC: string | null; byNode: Map<string, OffClass>; rootEv: number }

interface CardModel { pre_prior: number[]; transition: { t: number[][][] } }

/** Reference off-path classification of every decision node of a full-hand tree. */
export function classifyTree(f: FullHand, prior: number[], model: CardModel): OffpathResult {
  const nPre = f.pre_classes.length;
  const nPost = f.post_classes.length;
  // display class → refined buckets
  const buckets: number[][] = Array.from({ length: nPre }, () => []);
  if (f.game === 'deuce') DEUCE_MAP.forEach((c, b) => buckets[c].push(b));
  else for (let c = 0; c < nPre; c++) buckets[c].push(c);
  const T = model.transition.t;

  interface Seat { post: boolean; alive: Uint8Array }
  const byNode = new Map<string, OffClass>();
  let A = 0, B = 0, C = 0, decision = 0;
  let firstC: string | null = null;
  const init = (): Seat => ({ post: false, alive: Uint8Array.from(prior, (p) => (p > 0 ? 1 : 0)) });
  const stack: [string, Seat[]][] = [[String(f.root), [init(), init()]]];
  while (stack.length) {
    const [id, seats] = stack.pop()!;
    const n = f.nodes[id];
    if (!n || n.phase === 'terminal') continue;
    decision++;
    const p = n.player;
    const S = n.strategy;
    const on: number[] = [];
    S.forEach((row, i) => { if (Math.max(...row) > TH) on.push(i); });
    let cls: OffClass = 'on';
    if (on.length === 0) cls = 'A';
    else if (!seats[1 - p].alive.some((x) => x)) {
      cls = on.every((i) => n.ev[i].every((e) => e === 0)) ? 'C' : 'B';
    }
    if (cls === 'A') A++;
    if (cls === 'B' || cls === 'C') B++;
    if (cls === 'C') { C++; if (firstC === null || Number(id) < Number(firstC)) firstC = id; }
    byNode.set(id, cls);
    n.actions.forEach((a, j) => {
      if (a.to < 0 || !f.nodes[String(a.to)]) return;
      const me = seats[p];
      let next: Seat;
      if (a.kind === 'draw') {
        const k = Math.round(a.size_bb);
        const alive = new Uint8Array(nPost);
        for (let c = 0; c < me.alive.length; c++) {
          if (!me.alive[c] || !(S[c][j] > TH)) continue;
          if (me.post) continue; // later draws (none in single draw)
          for (const b of buckets[c]) for (let t = 0; t < nPost; t++) if (T[b][k][t] > 0) alive[t] = 1;
        }
        next = { post: true, alive };
      } else {
        next = { post: me.post, alive: me.alive.map((x, c) => (x && S[c][j] > TH ? 1 : 0)) };
      }
      const s2 = seats.slice();
      s2[p] = next;
      stack.push([String(a.to), s2]);
    });
  }
  const root = f.nodes[String(f.root)];
  let num = 0, den = 0;
  prior.forEach((w, c) => { den += w; num += w * root.strategy[c].reduce((s, x, a) => s + x * root.ev[c][a], 0); });
  return { decision, A, B, C, firstC, byNode, rootEv: num / den };
}

/** Walks a line of tokens (subset of §1.3.2 sufficient for the acceptance lines: f x c l r p d1–d3). */
export function walkLine(f: FullHand, line: string): string | null {
  let id = String(f.root);
  for (const tok of line.split('-')) {
    const n = f.nodes[id];
    const a = n?.actions.find((x) => {
      if (tok === 'p') return x.kind === 'draw' && x.size_bb === 0;
      if (/^d[123]$/.test(tok)) return x.kind === 'draw' && x.size_bb === Number(tok[1]);
      if (tok === 'r') return ['open', 'raise', '3bet', '4bet'].includes(x.kind);
      return x.kind === ({ f: 'fold', x: 'check', c: 'call', l: 'limp' } as Record<string, string>)[tok];
    });
    if (!a || a.to < 0) return null;
    id = String(a.to);
  }
  return id;
}

export function loadTree(file: string): { f: FullHand; prior: number[]; model: CardModel } {
  const f = rangesJson<FullHand>(file);
  const rf = rangesJson<{ class_weights: Record<string, number>; classes: { slug: string }[] }>(`${PREFIX[f.game]}${f.format}_${f.depth_bb}bb.json`);
  const prior = f.pre_classes.map((c) => rf.class_weights[c.slug] ?? 0);
  const model = rangesJson<CardModel>(`${PREFIX[f.game]}card_model.json`);
  return { f, prior, model };
}

export function run(opts: RunOpts): Checker {
  const ck = new Checker('verify-reach');
  const snap: Record<string, { decision: number; A: number; B: number; C: number; firstC: string | null }> = {};
  let maxDev = 0;
  let worst = '';
  for (const { file, game, fmt, depth } of fullHandFiles()) {
    const key = `${game}:${fmt}:${depth}`;
    const { f, prior, model } = loadTree(file);
    const r = classifyTree(f, prior, model);
    const dev = Math.abs(r.rootEv - f.opener_ev_bb);
    if (dev > maxDev) { maxDev = dev; worst = `${key} ${r.rootEv.toFixed(5)} vs ${f.opener_ev_bb}`; }
    ck.ok(dev <= 0.002, `${key}: root reach × EV ≈ opener_ev_bb`, `${r.rootEv.toFixed(5)} vs ${f.opener_ev_bb}`);
    snap[key] = { decision: r.decision, A: r.A, B: r.B, C: r.C, firstC: r.firstC };
    if (key in C_COUNTS) ck.eq(r.C, C_COUNTS[key], `${key}: class C count ${C_COUNTS[key]} (ADR-0020)`);
    if (key in FIRST_C) ck.eq(r.firstC, FIRST_C[key], `${key}: first class C node ${FIRST_C[key]}`);
    if (key === 'deuce:cash:100') {
      ck.eq(r.decision, 7867, 'deuce cash 100: 7,867 decision nodes');
      ck.eq(r.A, 4424, 'deuce cash 100: class A = 4,424');
      ck.eq(r.B, 3135, 'deuce cash 100: class B = 3,135 (frozen)');
      const cls = (line: string) => { const id = walkLine(f, line); return id ? `${id} ${r.byNode.get(id)}` : 'unresolved'; };
      ck.eq(cls('r-c-p'), '618 B', 'r-c-p → node 618, class B');
      ck.eq(cls('r-c-p-p'), '154 A', 'r-c-p-p → node 154, class A');
      ck.eq(cls('r-c-d2-d3'), '1852 B', 'r-c-d2-d3 → node 1852, class B');
      ck.eq(cls('r-c-d2'), '1854 on', 'r-c-d2 → node 1854, on path');
    }
  }
  ck.info('root EV max deviation', `${maxDev.toFixed(5)} (${worst})`);
  // Structural invariants (the per-file counts themselves are the snapshot below; the documented reference values for
  // deuce cash 100 are in ADR-0020 "Final production"): C ⊂ B, and A, B are disjoint subsets of the decision nodes.
  const bad = Object.entries(snap).filter(([, s]) => !(s.C <= s.B && s.A + s.B <= s.decision && s.A > 0)).map(([k]) => k);
  ck.eq(bad, [], 'every file: C ⊆ B, A + B ≤ decision nodes, A > 0');
  const A = Object.values(snap).map((s) => s.A);
  ck.info('class A per file', `${Math.min(...A)}–${Math.max(...A)}`);
  syncGenerated(ck, SNAP_PATH, stableJson({ note: 'Off-path class counts per full-hand tree (scripts/verify-reach.ts, SPEC §4.5.2).', files: snap }), opts);
  return ck;
}

if (isMain(import.meta.url)) await main('verify-reach', run);
