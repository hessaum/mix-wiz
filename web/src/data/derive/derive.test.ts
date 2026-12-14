// Derived computations (SPEC §7.1, §4.5): mixes, node EV, matchup, breakdown, off-path, snow/break, equity, preview guard.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import type { GameSlug, SolutionId } from '../../contracts/ids.ts';
import type { CardModel } from '../../contracts/data.ts';
import { makeHuFullAdapter } from '../adapters/huFull.ts';
import { makeTdWalkAdapter } from '../adapters/tdWalk.ts';
import { makeHuPreAdapter } from '../adapters/huPre.ts';
import { pathTo } from '../adapters/common.ts';
import type { FhTreeAdapter } from '../adapters/fhTree.ts';
import { createDerive } from './index.ts';
import { isUnweightedAggregate, mixAt, nodeEvAt } from './aggregate.ts';
import { breakdownAt } from './breakdown.ts';
import { evLossAt } from './evloss.ts';
import { offPathOf } from './offpath.ts';
import { snowBreakAt } from './snowBreak.ts';
import { equityAtNode, researchColumns } from './equityAtNode.ts';
import { previewAllowed } from './preview.ts';
import * as lazy from './previewLazy.ts';
import { reachAlongPath } from './reach.ts';

const RANGES = new URL('../../../public/ranges/', import.meta.url);
const raw = (f: string) => JSON.parse(readFileSync(new URL(f, RANGES), 'utf8'));
const PREFIX: Record<string, string> = { deuce: '', a5: 'a5_', high: 'high_', badeucy: 'badeucy_', badacey: 'badacey_', archie: 'archie_' };
const HU_FULL: SolutionId = { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' };

const spot = raw('cash_100bb.json');
const priorsOf = (s: { classes: { slug: string }[]; class_weights: Record<string, number> }) => s.classes.map((c) => s.class_weights[c.slug]);
const cm: CardModel = raw('card_model.json');
const full = makeHuFullAdapter(raw('fullhand_deuce_cash_100bb.json'), { sol: HU_FULL, priors: priorsOf(spot) }) as FhTreeAdapter;
const d = createDerive(full, cm);

const pct = (xs: number[]) => xs.map((x) => Math.round(x * 1000) / 10);
function mixOf(tokens: string[], seat: number) {
  const r = full.resolve(tokens);
  assert.equal(r.status, 'ok');
  const n = full.node(r.nodeId)!;
  const re = d.reachAlong(r.path, seat);
  return { n, mix: d.mix(r.nodeId, n.rows[0].space === 'post' ? re.post : re.pre) };
}
const byLabel = (n: { actions: { short: string }[] }, mix: number[]) => Object.fromEntries(n.actions.map((a, i) => [a.short, Math.round(mix[i] * 1000) / 10]));

test('root mix with priors: Open 49.7 / Limp 0 / Fold 50.3', () => {
  const { mix } = mixOf([], 0);
  assert.deepEqual(pct(mix), [49.7, 0, 50.3], 'ADR-0020: the limp is offered at deuce cash 100 and unused');
});

test('11352 Call 53.8 / 3-bet 20.2 / Fold 26.0; 2474 D2 54.7 / D3 45.3; 1854 (LP reach) Pat 22.6 / D1 31.0 / D2 46.4', () => {
  const a = mixOf(['r'], 1);
  assert.equal(a.n.id, '11352');
  assert.deepEqual(byLabel(a.n, a.mix), { AI: 0, '3B': 20.2, '3Bs': 0, C: 53.8, F: 26 });
  const b = mixOf(['r', 'c'], 1);
  assert.equal(b.n.id, '2474');
  assert.deepEqual(byLabel(b.n, b.mix), { Pat: 0, D1: 0, D2: 54.7, D3: 45.3 });
  const c = mixOf(['r', 'c', 'd2'], 0);
  assert.equal(c.n.id, '1854');
  assert.deepEqual(byLabel(c.n, c.mix), { Pat: 22.6, D1: 31, D2: 46.4, D3: 0 });
});

test('matchup grid (deuce cash 100 SRP): joint probabilities, first post-draw nodes, class B cells', () => {
  const g = d.matchup('2474');
  const cell = (k: number, m: number) => g.find((x) => x.k === k && x.m === m)!;
  const want: [number, number, number, string][] = [[2, 0, 12.4, '1390'], [2, 1, 17.0, '1544'], [2, 2, 25.4, '1698'], [3, 0, 13.4, '2008'], [3, 1, 14.0, '2162'], [3, 2, 17.8, '2316']];
  for (const [k, m, p, id] of want) {
    assert.equal(Math.round(cell(k, m).p * 1000) / 10, p, `${k}×${m}`);
    assert.equal(cell(k, m).nodeId, id);
    assert.equal(cell(k, m).offPath, 'on');
    assert.ok(cell(k, m).oopEv != null && cell(k, m).oopBet != null);
  }
  assert.equal(cell(2, 3).nodeId, '1852');
  assert.equal(cell(2, 3).offPath, 'B');
  assert.equal(cell(3, 3).nodeId, '2470');
  assert.equal(cell(3, 3).offPath, 'B');
  assert.equal(cell(0, 0).p, 0);
  const total = g.reduce((s, x) => s + x.p, 0);
  assert.ok(Math.abs(total - 1) < 1e-6);
});

test('root nodeEv ≈ opener_ev_bb (± 0.002) in all 42 full files', () => {
  const files = readdirSync(RANGES).filter((f) => /^fullhand_[a-z0-9]+_(cash|mtt)_\d+bb\.json$/.test(f));
  assert.equal(files.length, 42);
  for (const f of files) {
    const [, game, fmt, depth] = /^fullhand_([a-z0-9]+)_(cash|mtt)_(\d+)bb\.json$/.exec(f)!;
    const file = raw(f);
    const s = raw(`${PREFIX[game]}${fmt}_${depth}bb.json`);
    const ad = makeHuFullAdapter(file, { sol: { family: 'hu', game: game as GameSlug, fmt: fmt as 'cash' | 'mtt', depth: Number(depth), src: 'full' }, priors: priorsOf(s) });
    const root = ad.node(ad.rootId)!;
    const ev = nodeEvAt(root, Float64Array.from(ad.priors()!));
    assert.ok(ev != null && Math.abs(ev - file.opener_ev_bb) <= 0.002, `${f}: ${ev} vs ${file.opener_ev_bb}`);
  }
});

test('breakdown: represented sums to 1 per action; rangePct sums to 1', () => {
  const r = full.resolve(['r', 'c', 'd2']);
  const n = full.node(r.nodeId)!;
  const b = breakdownAt(n, d.reachAlong(r.path, 0).pre);
  assert.ok(Math.abs(b.rangePct.reduce((s, v) => s + v, 0) - 1) < 1e-9);
  for (const col of b.represented) {
    const s = col.reduce((x, v) => x + v, 0);
    assert.ok(s === 0 || Math.abs(s - 1) < 1e-9);
  }
  assert.deepEqual(b.performed, n.strategy);
});

test('off-path: examples and deuce cash 100 counts (7,867 decisions; A 4,424; B 3,128 excluding C; C = 7, first 6227)', () => {
  assert.equal(d.offPath(full.resolve(['r', 'c', 'p']).path), 'B');
  assert.equal(d.offPath(full.resolve(['r', 'c', 'p', 'p']).path), 'A');
  const b = full.resolve(['r', 'c', 'd2', 'd3']);
  assert.equal(b.nodeId, '1852');
  assert.equal(d.offPath(b.path), 'B');
  assert.equal(d.offPath(full.resolve(['r', 'c', 'd2', 'p']).path), 'on');
  const counts = { on: 0, A: 0, B: 0, C: 0 };
  const cNodes: string[] = [];
  let decisions = 0;
  for (const id of full.allIds()) {
    const n = full.node(id)!;
    if (n.kind === 'terminal') continue;
    decisions++;
    const c = offPathOf(full, pathTo(full, id)!, cm);
    counts[c]++;
    if (c === 'C') cNodes.push(id);
  }
  assert.equal(decisions, 7867);
  assert.equal(counts.A, 4424);
  assert.equal(counts.B, 3128, 'frozen value; B excludes C here');
  assert.deepEqual(cNodes, ['6307', '6227', '6296', '10794', '10827', '10833', '10857']);
  // verify-reach's reference rule (scripts/verify-reach.ts) counts C ⊂ B: its B is this B + C (3,128 + 7 = 3,135)
  const ref = (JSON.parse(readFileSync(new URL('../../../scripts/snapshots/offpath.json', import.meta.url), 'utf8')) as {
    files: Record<string, { decision: number; A: number; B: number; C: number; firstC: string | null }>;
  }).files['deuce:cash:100'];
  assert.equal(ref.decision, decisions, 'decision nodes agree with verify-reach');
  assert.equal(ref.A, counts.A, 'class A agrees with verify-reach');
  assert.equal(ref.C, counts.C, 'class C agrees with verify-reach');
  assert.equal(ref.B, counts.B + counts.C, 'verify-reach B (C ⊂ B) = derive B (C excluded) + C');
  for (const id of cNodes) assert.ok(full.node(id)!.ev!.every((row) => row.every((v) => Number.isNaN(v))), `class C ${id}: EV shown as — everywhere`);
});

test('EV loss: best action has 0 loss; lossPct uses the pot; 1854 row Pat 9 EVs', () => {
  const n = full.node('1854')!;
  const v = evLossAt(n)!;
  const i = n.rows.findIndex((r) => r.key === 'pat9');
  const ev = Object.fromEntries(n.actions.map((a, j) => [a.short, Math.round(n.ev![i][j] * 100) / 100]));
  assert.deepEqual(ev, { Pat: 3.8, D1: 1.59, D2: 0.32, D3: -0.4 });
  assert.equal(v.best[i], 0);
  assert.equal(v.loss[i][0], 0);
  assert.ok(Math.abs(v.lossPct![i][1] - (100 * v.loss[i][1]) / 6.5) < 1e-9, 'SRP pot: 2 × open 3 + 0.5');
});

test('snow / break at the BB draw node; null for games without a made/draw split', () => {
  const r = full.resolve(['r', 'c']);
  const n = full.node(r.nodeId)!;
  const sb = snowBreakAt(n, d.reachAlong(r.path, 1).pre, 'deuce')!;
  assert.ok(sb.snow >= 0 && sb.snow <= 1 && sb.brk >= 0 && sb.brk <= 1);
  assert.equal(sb.snow, 0, 'BB never pats a draw in the SRP');
  assert.equal(snowBreakAt(n, null, 'high'), null);
});

test('equity: research table pre-draw (opponent draw column), card model after the draw', () => {
  const research = raw('equity_research.json');
  const root = full.node(full.rootId)!;
  const e = equityAtNode(root, { research, oppDraw: 0 })!;
  assert.equal(e.tag, 'research');
  assert.equal(e.values[0], research.table.pat7['1'].pat);
  const r = full.resolve(['r', 'c', 'd2', 'p']);
  const post = full.node(r.nodeId)!;
  const opp = reachAlongPath(full, r.path, 0, cm).post;
  const m = equityAtNode(post, { cardModel: cm, oppPost: opp })!;
  assert.equal(m.tag, 'model');
  assert.ok(m.values.every((v) => v != null && v >= 0 && v <= 1));
  assert.ok((m.values[0] as number) > (m.values[9] as number), 'best tier has the highest equity');
});

test('info(): pot, to-call, draws, reach by seat', () => {
  const r = full.resolve(['r', 'c', 'd2', 'p']);
  const info = d.info(r.path);
  assert.equal(info.potBb, 6.5);
  assert.equal(info.position, 'OOP');
  assert.deepEqual(info.drawHistory.map((h) => [h.label, h.draws]), [['LP', [0]], ['BB', [2]]]);
  assert.ok(info.reachBySeat.every((s) => s.model));
  assert.equal(info.drawsRemaining, 0);
  assert.deepEqual(d.oppDrawProbs(r.path).map((o) => [o.seat, o.current]), [[0, 0]]);
});

test('info(): reach is tagged model only at post-space nodes (pre-space draw nodes are exact strategy products)', () => {
  const lpDraw = d.info(full.resolve(['r', 'c', 'd2']).path); // node 1854: LP to draw, pre space, BB already drew
  assert.equal(lpDraw.node.id, '1854');
  assert.ok(lpDraw.reachBySeat.every((s) => !s.model), 'pre-space draw node: no model tag');
  assert.ok(lpDraw.reachBySeat.every((s) => Number.isFinite(s.reach)));
  const td = makeTdWalkAdapter(raw('tdwalk_deuce_cash_100bb.json'), { sol: { family: 'td', game: 'deuce', fmt: 'cash', depth: 100 }, priors: priorsOf(spot), priorsSource: 'borrowed' });
  const tdD = createDerive(td, cm);
  const pre5465 = tdD.info(td.resolve(['c', 'x', 'p']).path);
  assert.equal(pre5465.node.id, '5465');
  assert.ok(pre5465.reachBySeat.every((s) => !s.model));
  const post = tdD.info(td.resolve(['c', 'x', 'd3', 'p']).path); // both drew: post space, borrowed HU card model
  assert.equal(post.node.rows[0]?.space, 'post');
  assert.ok(post.reachBySeat.every((s) => s.model));
  assert.ok(post.node.notes.includes('borrowed-post-model'), 'Infobox tags TD post reach `borrowed` from this note');
});

test('TD walk reach: borrowed priors and the HU card model for post space; badugi has no reach', () => {
  const td = makeTdWalkAdapter(raw('tdwalk_deuce_cash_100bb.json'), { sol: { family: 'td', game: 'deuce', fmt: 'cash', depth: 100 }, priors: priorsOf(spot), priorsSource: 'borrowed' });
  const dd = createDerive(td, cm);
  const r = td.resolve(['c', 'x', 'd3', 'd2']);
  assert.equal(r.status, 'ok');
  const re = dd.reachAlong(r.path, 0);
  assert.ok(re.post && re.model);
  const bad = makeTdWalkAdapter(raw('tdwalk_badugi_cash_100bb.json'), { sol: { family: 'td', game: 'badugi', fmt: 'cash', depth: 100 }, priors: null, priorsSource: 'none' }) as FhTreeAdapter;
  assert.deepEqual(createDerive(bad, null).reachAlong([], 0), { pre: null, post: null, model: false });
  assert.ok(bad.node(bad.rootId)!.notes.includes('no-priors'));
  const mix = mixAt(bad.node(bad.rootId)!, null);
  assert.ok(Math.abs(mix.reduce((s, v) => s + v, 0) - 1) < 1e-9);
  // the unweighted class average is not a node value: no node EV (it would read +0.71 vs the +0.044 SB EV certificate)
  assert.equal(nodeEvAt(bad.node(bad.rootId)!, null), null);
  assert.equal(createDerive(bad, null).nodeEv(bad.rootId, null), null);
  assert.ok(isUnweightedAggregate(bad.node(bad.rootId)!, null));
  const post = bad.allIds().map((id) => bad.node(id)!).find((n) => n.kind !== 'terminal' && n.rows[0]?.space === 'post')!;
  assert.ok(post.notes.includes('no-priors'), 'post-space Badugi nodes are unweighted too');
  assert.ok(!isUnweightedAggregate(td.node(td.rootId)!, null), 'deuce TD has borrowed priors');
  assert.notEqual(nodeEvAt(td.node(td.rootId)!, null), null);
});

test('preview guard: deuce cash 100 all; a5 cash 150 all but bb_3bet; a5 MTT 75 all but bb_3bet / bb_vs_limp; archie and a5 MTT 100 never', async () => {
  assert.equal(lazy.previewAllowed('deuce', 'cash', 100, 'rfi'), false, 'app-facing guard: no preview before it is loaded');
  await lazy.ensurePreviewGuard();
  assert.ok(lazy.previewGuardLoaded());
  assert.equal(lazy.previewAllowed('deuce', 'cash', 100, 'rfi'), true);
  const spots = ['rfi', 'bb_3bet', 'opener_vs_3bet', 'bb_vs_limp', 'opener_vs_iso'] as const;
  assert.deepEqual(spots.map((s) => previewAllowed('deuce', 'cash', 100, s)), [true, true, true, true, true]);
  assert.deepEqual(spots.map((s) => previewAllowed('a5', 'cash', 150, s)), [true, false, true, true, true]);
  assert.deepEqual(spots.map((s) => previewAllowed('a5', 'mtt', 75, s)), [true, false, true, false, true]);
  assert.equal(previewAllowed('deuce', 'mtt', 100, 'opener_vs_iso_big'), false, 'the second iso size can be denied alone');
  assert.equal(previewAllowed('deuce', 'mtt', 100, 'opener_vs_iso'), true);
  assert.ok(spots.every((s) => !previewAllowed('archie', 'cash', 100, s)));
  assert.ok(spots.every((s) => !previewAllowed('a5', 'mtt', 100, s)));
  assert.ok(spots.every((s) => previewAllowed('high', 'cash', 100, s)));
});

test('info(): effective stack behind = min over the seats of (depth − committed) for hu full, hu pre and td', () => {
  const eff = (toks: string[]) => d.info(full.resolve(toks).path).effStackBb;
  assert.equal(eff([]), 99);
  assert.equal(eff(['r', 'r10.2']), 89.8, 'LP facing a 3-bet to 10.2');
  assert.equal(eff(['r', 'r7.5']), 92.5, 'LP facing the small 3-bet to 7.5 (an unsized r takes the smallest raise)');
  assert.equal(eff(['r', 'r10.2', 'r']), 77.2, 'BB facing a 4-bet to 22.8');
  assert.equal(eff(['r', 'r10.2', 'r', 'a']), 0, 'facing a jam');
  assert.equal(eff(['r', 'a']), 0, 'LP facing the BB jam');
  const pre = makeHuPreAdapter(spot, { sol: { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'pre' }, fullExists: true });
  assert.equal(createDerive(pre, null).info(pre.resolve(['r', 'r10.2']).path).effStackBb, 89.8);
  const td = makeTdWalkAdapter(raw('tdwalk_deuce_cash_100bb.json'), { sol: { family: 'td', game: 'deuce', fmt: 'cash', depth: 100 }, priors: priorsOf(spot), priorsSource: 'borrowed' });
  assert.equal(createDerive(td, cm).info(td.resolve(['r', 'r', 'r']).path).effStackBb, 96);
});

test('mix sums to exactly 1; research equity needs a known opponent draw or its distribution', () => {
  const r = full.resolve(['r', 'c']);
  const m = d.mix(r.nodeId, d.reachAlong(r.path, 1).pre);
  assert.ok(Math.abs(m.reduce((s, v) => s + v, 0) - 1) < 1e-12);
  const research = raw('equity_research.json');
  const root = full.node(full.rootId)!;
  assert.equal(equityAtNode(root, { research }), null, 'no implicit uniform opponent draw');
  const w = equityAtNode(root, { research, oppDrawMix: [1, 0, 0, 3] })!;
  const cell = research.table.pat7['1'];
  assert.ok(Math.abs((w.values[0] as number) - (cell.pat + 3 * cell.draw3) / 4) < 1e-12);
  const cols = researchColumns(root, research)!;
  assert.deepEqual(cols[0], [cell.pat, cell.draw1, cell.draw2, cell.draw3]);
});
