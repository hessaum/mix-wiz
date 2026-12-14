// verify-mw (SPEC §7.2, §4.4.3, D26): all multiway (sixmax_*) files.
// Simulates the deuce-sixmax betting `State` (SB 0.5 / BB 1 live, `bet_to`, seats still to act, all-in at depth; the
// MTT ante is dead money outside the live commit) over every tree:
// - the simulated `bet_to` equals the stored `bet_to` at every node;
// - every missing action child is classified terminal (a fold leaves one seat), closed (the action closes preflop
//   betting) or pruned (betting still open); the split per file is snapshotted in scripts/snapshots/mwChildren.json.
// Acceptance (ADR-0021 files): deuce 6-max cash 100 → 1228 / 116 / 573 (SB complete + blind-vs-blind post-draw subtree:
// fold / showdown terminals; every pruned child carries the exporter flag); deuce 4-max MTT 20 → 69 / 121 / 126 (in-band
// opens 2.2 / 2 + open-jam, no limp). The pre-ADR-0021 files gave 78 / 134 / 319 and 61 / 98 / 104. Cross-checks the app's
// multiway adapter (`data/adapters/mw.ts` over `mwBetting.ts`) on every file.
// Contract C: a `limp` (SB complete) is a passive action; blind-vs-blind post-draw subtrees (`limp.post_draw_bvb`) carry
// draw-decision nodes (bet_to 0, not checked) and post-draw betting nodes (`post: true`; `bet` is a raise); their missing
// children are terminal (fold / showdown) or pruned, and a closed blind-vs-blind pot without a child is pruned (the
// subtree was not exported), not the equity leaf. The synthetic fixture test/fixtures/limp/sixmax_deuce_3max_cash_100bb.json
// is walked as well (expected split below).
// Exporter flag: an action carrying `pruned: true` (serialized only when true) is a low-reach continuation whose child was
// not exported (e.g. a blind-vs-blind closing call that goes on to the draw): it is pruned whatever the inference says,
// never terminal / closed. In a file that carries flags an unflagged missing child is a hand end (terminal, or closed
// when two or more seats go on to the draw), whatever the inference says. Files from before the flag carry none. Fixture: test/fixtures/pruned/ (the 3-max fixture with
// the flags, gen_pruned.py).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Checker, RANGES, SCRIPTS, WEB, isMain, main, rangesJson, stableJson, syncGenerated, type RunOpts } from './lib/harness.ts';
import { makeMwAdapter } from '../src/data/adapters/mw.ts';
import type { SixMaxFile } from '../src/data/loaders.ts';
import type { Fmt, GameSlug } from '../src/contracts/ids.ts';

const SNAP_PATH = join(SCRIPTS, 'snapshots', 'mwChildren.json');
const EPS = 1e-9;

interface MwAction { kind: string; size_bb: number; to: string | number; pruned?: boolean }
interface MwNode { seat: number; bet_to: number; actions: MwAction[]; strategy: number[][]; unvisited?: number[]; post?: boolean }
interface MwFile {
  game: string; format: string; depth_bb: number; seats: number; positions: string[]; tree: Record<string, MwNode>; tree_root: string | number; mc_br_bb: number; mc_br_by_seat: number[]; nash_gap_bb: number;
  post_draw?: boolean; limp?: { sb_complete?: boolean; post_draw_bvb?: boolean };
}
const DRAW_KINDS = new Set(['pat', 'draw1', 'draw2', 'draw3']);
const isDrawNode = (n: MwNode) => n.actions.length > 0 && n.actions.every((a) => DRAW_KINDS.has(a.kind));

interface State { inv: number[]; folded: boolean[]; allin: boolean[]; betTo: number; na: number; nta: number }

function apply(s: State, p: number, a: MwAction, eff: number, n: number): State {
  const c: State = { inv: s.inv.slice(), folded: s.folded.slice(), allin: s.allin.slice(), betTo: s.betTo, na: s.na, nta: s.nta };
  if (a.kind === 'fold') { c.folded[p] = true; c.na--; c.nta--; }
  else if (a.kind === 'call' || a.kind === 'check' || a.kind === 'limp') {
    c.inv[p] = Math.min(s.betTo, eff);
    if (c.inv[p] >= eff - EPS) c.allin[p] = true;
    c.nta--;
  } else {
    const to = a.size_bb;
    c.inv[p] = to;
    c.betTo = to;
    if (to >= eff - EPS) c.allin[p] = true;
    c.nta = 0;
    for (let q = 0; q < n; q++) if (q !== p && !c.folded[q] && !c.allin[q]) c.nta++;
  }
  return c;
}

export interface MwSplit {
  nodes: number; present: number; terminal: number; closed: number; pruned: number; betToMismatch: number; byKind: Record<string, number>;
  /** `pruned: true` actions with a missing child, of which `overridden` the inference alone calls terminal / closed. */
  flagged: number; overridden: number;
  /** Files that carry flags: unflagged missing children the inference alone calls pruned, made hand ends (contract). */
  unflaggedEnds: number;
}

export function walkMw(d: MwFile): MwSplit {
  const n = d.seats;
  const eff = Number(d.depth_bb);
  const s0: State = { inv: new Array(n).fill(0), folded: new Array(n).fill(false), allin: new Array(n).fill(false), betTo: 1, na: n, nta: n };
  s0.inv[n - 2] = 0.5;
  s0.inv[n - 1] = 1;
  const out: MwSplit = { nodes: 0, present: 0, terminal: 0, closed: 0, pruned: 0, betToMismatch: 0, byKind: {}, flagged: 0, overridden: 0, unflaggedEnds: 0 };
  const bvbPost = !!(d.limp?.post_draw_bvb || d.post_draw);
  // a file that carries the exporter's flags marks every continuation: an unflagged missing child ends the hand
  const flagFile = Object.values(d.tree).some((nd) => nd.actions.some((a) => a.pruned === true));
  const stack: [string, State][] = [[String(d.tree_root), s0]];
  while (stack.length) {
    const [id, s] = stack.pop()!;
    const node = d.tree[id];
    const draw = isDrawNode(node);
    const post = node.post === true;
    out.nodes++;
    if (!draw && Math.abs(node.bet_to - s.betTo) > 1e-6) out.betToMismatch++;
    for (const a of node.actions) {
      const to = String(a.to);
      let c: State;
      if (draw) {
        c = { inv: s.inv.slice(), folded: s.folded.slice(), allin: s.allin.slice(), betTo: s.betTo, na: s.na, nta: s.nta };
        if (d.tree[to]?.post) c.nta = c.na; // the last draw opens the post-draw betting round
      } else c = apply(s, node.seat, a, eff, n);
      if (to in d.tree) { out.present++; stack.push([to, c]); continue; }
      let kind: 'terminal' | 'closed' | 'pruned';
      if (draw) kind = 'pruned';
      else if (post) kind = c.na <= 1 || c.nta <= 0 ? 'terminal' : 'pruned';
      else {
        kind = c.na <= 1 ? 'terminal' : c.nta <= 0 ? 'closed' : 'pruned';
        const live = c.folded.map((f, i) => (f ? -1 : i)).filter((i) => i >= 0);
        if (kind === 'closed' && bvbPost && live.length === 2 && live.every((i) => i >= n - 2) && !c.allin.some(Boolean)) kind = 'pruned';
      }
      if (a.pruned === true) {
        out.flagged++;
        if (kind !== 'pruned') out.overridden++;
        kind = 'pruned';
      } else if (kind === 'pruned' && flagFile) {
        out.unflaggedEnds++;
        kind = draw || post || c.na <= 1 ? 'terminal' : 'closed';
      }
      out[kind]++;
      const k = `${kind}:${a.kind}`;
      out.byKind[k] = (out.byKind[k] ?? 0) + 1;
    }
  }
  return out;
}

/** Missing-child split and bet_to mismatches from the app's multiway adapter. */
function appSplit(d: MwFile, file: string): { t: number; c: number; p: number; mism: number; flagged: number; err?: string } {
  try {
    const m = /^sixmax_([a-z0-9]+)_(\d+)max_(cash|mtt)_(\d+)bb\.json$/.exec(file);
    const sol = { family: 'mw' as const, game: (m?.[1] ?? d.game) as GameSlug, seats: Number(m?.[2] ?? d.seats), fmt: (m?.[3] ?? d.format) as Fmt, depth: Number(m?.[4] ?? d.depth_bb) };
    const ad = makeMwAdapter(d as unknown as SixMaxFile, { sol });
    const mc = ad.missingCounts();
    return { t: mc.terminal, c: mc.closed, p: mc.pruned, mism: ad.betToMismatches().length, flagged: ad.prunedFlags().flagged };
  } catch (err) {
    return { t: 0, c: 0, p: 0, mism: 0, flagged: 0, err: String(err) };
  }
}

export function mwFiles(): string[] {
  return readdirSync(RANGES).filter((f) => /^sixmax_[a-z0-9]+_\dmax_(cash|mtt)_\d+bb\.json$/.test(f)).sort();
}

export function run(opts: RunOpts): Checker {
  const ck = new Checker('verify-mw');
  const files = mwFiles();
  const manifest = rangesJson<{ spots: string[] }>('sixmax_manifest.json');
  ck.eq(files.length, 223, '223 multiway files');
  ck.eq(manifest.spots.length, 223, 'sixmax_manifest lists 223 spots');
  const snap: Record<string, { terminal: number; closed: number; pruned: number; present: number }> = {};
  let mismatches = 0;
  let maxOk = 0;
  let appBad = 0;
  let appEx = '';
  let flagged = 0;
  let overridden = 0;
  let flaggedFiles = 0;
  for (const f of files) {
    const d = rangesJson<MwFile>(f);
    const r = walkMw(d);
    mismatches += r.betToMismatch;
    if (r.betToMismatch) ck.fail(`${f}: simulated bet_to equals the stored bet_to`, `${r.betToMismatch} nodes differ`);
    const key = f.replace(/^sixmax_/, '').replace(/\.json$/, '');
    snap[key] = { terminal: r.terminal, closed: r.closed, pruned: r.pruned, present: r.present };
    const mc = Math.max(0, ...d.mc_br_by_seat);
    if (Math.abs(mc - d.mc_br_bb) <= 1e-3) maxOk++;
    // the app's adapter (mwBetting state machine + BvB post-draw handling) must give the same classification
    const app = appSplit(d, f);
    if (app.err) { appBad++; appEx ||= `${key}: ${app.err}`; }
    else if (app.mism || app.t !== r.terminal || app.c !== r.closed || app.p !== r.pruned || app.flagged !== r.flagged) { appBad++; appEx ||= `${key}: app ${app.t}/${app.c}/${app.p} (bet_to mismatches ${app.mism}, flags ${app.flagged}) vs ${r.terminal}/${r.closed}/${r.pruned} (flags ${r.flagged})`; }
    flagged += r.flagged;
    overridden += r.overridden;
    if (r.flagged) flaggedFiles++;
  }
  ck.info('exporter pruned flags', flagged ? `${flagged} \`pruned: true\` actions in ${flaggedFiles} of ${files.length} files (${overridden} where the inference alone says terminal / closed)` : 'no file carries `pruned: true` (pre-flag exports: missing children are classified by inference)');
  ck.eq(mismatches, 0, 'simulated bet_to equals the stored bet_to at every node of every file');
  ck.eq(maxOk, files.length, 'mc_br_bb = max over seats of mc_br_by_seat in every file');
  const d6 = snap['deuce_6max_cash_100bb'];
  ck.eq([d6?.terminal, d6?.closed, d6?.pruned], [1228, 116, 573], 'deuce 6-max cash 100: missing children 1228 terminal / 116 closed / 573 pruned');
  const d4 = snap['deuce_4max_mtt_20bb'];
  ck.eq([d4?.terminal, d4?.closed, d4?.pruned], [69, 121, 126], 'deuce 4-max MTT 20: 69 / 121 / 126');
  ck.ok(appBad === 0, 'data/adapters/mw.ts (mwBetting.ts) agrees on bet_to and the missing-child split (all files)', appBad ? `${appBad} disagreements, e.g. ${appEx}` : undefined);
  // contract C fixture (SB complete, per-seat opens, BvB post-draw subtree)
  {
    const fx = JSON.parse(readFileSync(join(WEB, 'test', 'fixtures', 'limp', 'sixmax_deuce_3max_cash_100bb.json'), 'utf8')) as MwFile;
    const r = walkMw(fx);
    const app = appSplit(fx, 'sixmax_deuce_3max_cash_100bb.json');
    ck.eq([r.betToMismatch, r.terminal, r.closed, r.pruned, r.byKind['terminal:check'] ?? 0], [0, 6, 1, 17, 1], 'fixture 3-max (limp + BvB post-draw, no open-jam at 100bb): 6 terminal / 1 closed / 17 pruned, post-draw showdown on a check');
    ck.ok(!app.err && app.mism === 0 && app.t === r.terminal && app.c === r.closed && app.p === r.pruned, 'fixture 3-max: the app adapter agrees', app.err ?? `${app.t}/${app.c}/${app.p}`);
    // the same tree with the exporter's `pruned: true` flags: every inferred-pruned child is flagged, nothing else
    const fp = JSON.parse(readFileSync(join(WEB, 'test', 'fixtures', 'pruned', 'sixmax_deuce_3max_cash_100bb.json'), 'utf8')) as MwFile;
    const rp = walkMw(fp);
    const ap = appSplit(fp, 'sixmax_deuce_3max_cash_100bb.json');
    ck.eq([rp.terminal, rp.closed, rp.pruned, rp.flagged, rp.overridden], [6, 1, 17, 17, 0], 'fixture 3-max with pruned flags: 6 / 1 / 17, all 17 pruned children flagged');
    ck.ok(!ap.err && ap.t === rp.terminal && ap.c === rp.closed && ap.p === rp.pruned && ap.flagged === rp.flagged, 'fixture 3-max with pruned flags: the app adapter agrees', ap.err ?? `${ap.t}/${ap.c}/${ap.p} flags ${ap.flagged}`);
  }
  syncGenerated(ck, SNAP_PATH, stableJson({ note: 'Missing multiway children per file: terminal / closed / pruned (scripts/verify-mw.ts, D26).', files: snap }), opts);
  return ck;
}

if (isMain(import.meta.url)) await main('verify-mw', run);
