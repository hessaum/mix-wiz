// WP6: "Copy as text" → Paste → analysis reproduces the same decisions and grades (§2.10.3), through the real tree
// adapters and derive (public/ranges, as data/adapters/adapters.test.ts loads them), not a mock built from the records.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { SolutionId } from '../../contracts/ids.ts';
import type { TreeAdapter } from '../../contracts/node.ts';
import type { HandRecord } from '../../contracts/practice.ts';
import { makeHuFullAdapter } from '../../data/adapters/huFull.ts';
import { makeMwAdapter } from '../../data/adapters/mw.ts';
import { createDerive } from '../../data/derive/index.ts';
import { dealtCards, formatHandText, heroSteps, parseHandHistory } from '../../domain/hhParse.ts';
import { handLine } from '../../domain/lineFilter.ts';
import { gradeDecision } from '../../domain/grading.ts';
import { solutionKey } from '../../domain/games.ts';
import { analyzeHand, inputFromParsed, locate, potTypeText, type AnalyzeDeps } from './analyze.ts';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/history.json', import.meta.url), 'utf8')) as { hands: HandRecord[] };
const RANGES = new URL('../../../public/ranges/', import.meta.url);
const raw = (f: string) => JSON.parse(readFileSync(new URL(f, RANGES), 'utf8'));

const HU: SolutionId = { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' };
const MW: SolutionId = { family: 'mw', game: 'deuce', fmt: 'cash', depth: 100, seats: 6 };
const spot = raw('cash_100bb.json');
const priors = spot.classes.map((c: { slug: string }) => spot.class_weights[c.slug]);
const hu = makeHuFullAdapter(raw('fullhand_deuce_cash_100bb.json'), { sol: HU, priors });
const mw = makeMwAdapter(raw('sixmax_deuce_6max_cash_100bb.json'), { sol: MW });
const cardModel = raw('card_model.json');

/** The review engine's deps (routes/review/data.ts) over a real adapter. */
function depsOf(adapter: TreeAdapter): AnalyzeDeps {
  const d = createDerive(adapter, cardModel);
  return {
    adapter,
    offPath: (path) => d.offPath(path),
    oppMix: (id, path, seat) => {
      const node = adapter.node(id);
      if (!node) return null;
      const r = d.reachAlong(path, seat);
      return d.mix(id, node.rows[0]?.space === 'post' ? r.post : r.pre);
    },
  };
}
const DEPS = new Map<string, AnalyzeDeps>([[solutionKey(HU), depsOf(hu)], [solutionKey(MW), depsOf(mw)]]);

test('Copy as text → Paste → analysis: same decisions and grades for every fixture hand (real adapters)', () => {
  // The fixture's decisions are ground truth recorded on the shipped trees (regenerated once with analyzeHand when the
  // ADR-0020 / ADR-0021 re-solve shipped; its fileHash "stale-demo" only drives the stale-file banner). Re-analysis of the
  // copied text must reproduce every recorded node, choice, grade, score and EV: a grading or tree-walk regression fails here.
  let n = 0;
  for (const h of fixture.hands) {
    const deps = DEPS.get(solutionKey(h.sol));
    assert.ok(deps, `${h.id}: fixture solution ${solutionKey(h.sol)} has no test adapter`);
    const [p] = parseHandHistory(formatHandText(h));
    assert.ok(p.ok, `${h.id}: ${p.reason}`);
    const input = inputFromParsed(p)!;
    assert.ok(input, h.id);
    const res = analyzeHand(input, deps);
    assert.equal(res.hand.decisions.length, h.decisions.length, `${h.id}: ${res.status} ${res.reasons.join('; ')}`);
    assert.ok(!res.steps.some((st) => st.outside), `${h.id}: ${res.reasons.join('; ')}`);
    res.hand.decisions.forEach((d, i) => {
      const o = h.decisions[i];
      const at = `${h.id} #${i}`;
      assert.equal(d.nodeId, o.nodeId, `${at} node`);
      assert.equal(d.chosen, o.chosen, `${at} chosen`);
      assert.deepEqual(d.tokens, o.tokens, `${at} tokens`);
      assert.equal(d.rowKey, o.rowKey, `${at} row`);
      assert.equal(d.offPath, o.offPath, `${at} offPath`);
      assert.equal(d.grade, o.grade, `${at} grade (${o.rowKey} ${o.chosen})`);
      assert.ok(d.score === o.score || Math.abs((d.score ?? NaN) - (o.score ?? NaN)) < 1e-3, `${at} score ${d.score} vs ${o.score}`);
      if (o.lossBb != null) assert.ok(Math.abs((d.lossBb ?? NaN) - o.lossBb) < 0.002, `${at} loss`);
      assert.deepEqual(d.options.map((x) => x.ev == null), o.options.map((x) => x.ev == null), `${at} EV shown`);
      d.options.forEach((x, k) => {
        const y = o.options[k];
        assert.equal(x.label, y.label, `${at} option ${k} label`);
        assert.ok(Math.abs(x.freq - y.freq) < 1e-3, `${at} option ${y.label} freq ${x.freq} vs ${y.freq}`);
        if (y.ev != null) assert.ok(Math.abs((x.ev ?? NaN) - y.ev) < 1e-3, `${at} option ${y.label} EV ${x.ev} vs ${y.ev}`);
      });
      n++;
    });
    const expectPartial = h.decisions.some((d) => d.offPath !== 'on' || d.unscored === 'offpath');
    assert.equal(res.status === 'partial', expectPartial, `${h.id}: ${res.status} ${res.reasons.join('; ')}`);
  }
  assert.ok(n > 100);
});

test('hero-seat rows the text does not mark "(hero)" are played by the drill, not graded', () => {
  const h = fixture.hands.find((x) => x.id === 'h_s_20261205_srp_016')!;
  const [p] = parseHandHistory(formatHandText(h));
  const res = analyzeHand(inputFromParsed(p)!, DEPS.get(solutionKey(h.sol))!);
  assert.equal(res.heroSteps, h.decisions.length);
  assert.ok(res.steps.some((st) => st.isHero && st.preset && !st.graded));
});

test('off-path nodes are tree nodes: the line continues through them (class A after r-c-p-p)', () => {
  const deps = DEPS.get(solutionKey(HU))!;
  const loc = locate(hu, ['r', 'c', 'p', 'p', 'b150', 'c']);
  assert.equal(loc.consumed, 6);
  assert.equal(loc.nodes[4].id, '154');
  // LP opens, BB calls, both pat, BB (first to act) bets: BB's bet sits on the class-A node 154 → recorded, ungraded, no EV
  const res = analyzeHand({ id: 't', source: 'manual', sol: HU, heroSeat: 1, heroCards: null, heroClass: 'pat9', heroTiers: ['m6'], line: ['r', 'c', 'p', 'p', 'b150', 'c'], draws: [], at: 0 }, deps);
  assert.ok(!res.steps.some((st) => st.outside), res.reasons.join('; '));
  const d = res.hand.decisions.find((x) => x.nodeId === '154');
  assert.ok(d, 'the decision at node 154 is recorded');
  assert.equal(d.grade, null);
  assert.equal(d.offPath, 'A');
  assert.ok(d.options.every((o) => o.ev == null), 'no EV on a class-A node');
  assert.equal(res.status, 'partial');
  assert.ok(res.reasons.some((r) => r.startsWith('off-path')), res.reasons.join('; '));
  // the Wizard line of the report: r-c-p-p-x-b75 places every step (LP's b75 is the hero's)
  const r2 = analyzeHand({ id: 't2', source: 'manual', sol: HU, heroSeat: 0, heroCards: null, heroClass: 'pat9', heroTiers: ['m6'], line: ['r', 'c', 'p', 'p', 'x', 'b75'], draws: [], at: 0 }, deps);
  assert.ok(!r2.steps.some((st) => st.outside), r2.reasons.join('; '));
  assert.ok(r2.steps[5].isHero);
  assert.equal(r2.hand.decisions.length, 3, 'LP open, LP pat and LP b75 are all recorded');
  assert.ok(r2.hand.decisions.length >= 2 && r2.hand.decisions[r2.hand.decisions.length - 1].grade == null);
});

test('multiway @POS expands to the folds it stands for', () => {
  // CO opens 2.3 / 2 and the BTN 3-bets to 8.05 / 5.75 (ADR-0021 in-band sizes)
  const loc = locate(mw, ['@CO', 'r2.3', 'r8.05']);
  assert.equal(loc.consumed, loc.line.length);
  assert.equal(loc.nodes[loc.nodes.length - 1].id, '588');
  assert.deepEqual(loc.line.slice(-2), ['r2.3', 'r8.05']);
  assert.ok(loc.line.slice(0, -2).every((t) => t === 'f'));
  const h = fixture.hands.find((x) => x.id === 'h_s_20261206_mwrfi_004')!;
  const [p] = parseHandHistory(formatHandText(h));
  const res = analyzeHand(inputFromParsed(p)!, DEPS.get(solutionKey(h.sol))!);
  assert.equal(res.hand.decisions[0]?.nodeId, '588');
});

test('off-path reason names the size the opponent never plays', () => {
  const deps = DEPS.get(solutionKey(HU))!;
  // BB bets 25% pot sometimes at node 1390 (r-c-d2-p) but never 75%
  const res = analyzeHand({ id: 't', source: 'manual', sol: HU, heroSeat: 0, heroCards: null, heroClass: 'pat9', heroTiers: ['m6'], line: ['r', 'c', 'd2', 'p', 'b75', 'c'], draws: [], at: 0 }, deps);
  assert.ok(res.reasons.includes('off-path (BB never bets 75% pot in a single-raised pot)'), res.reasons.join('; '));
});

test('graded steps use domain/grading.ts#gradeDecision (§2.9.5) on the recorded mix and EVs', () => {
  let n = 0;
  for (const h of fixture.hands) {
    const deps = DEPS.get(solutionKey(h.sol))!;
    const [p] = parseHandHistory(formatHandText(h));
    const res = analyzeHand(inputFromParsed(p)!, deps);
    for (const d of res.hand.decisions) {
      if (!d.grade) continue;
      const chosen = d.options.findIndex((o) => o.key === d.chosen);
      const g = gradeDecision({ basis: d.basis === 'ev' ? 'ev' : 'freq', mix: d.options.map((o) => o.freq), ev: d.basis === 'ev' ? d.options.map((o) => o.ev) : null, chosen, potBb: d.potBb });
      assert.equal(d.grade, g.grade, `${h.id} ${d.tokens.join('-')}`);
      assert.equal(d.score, g.score);
      assert.equal(d.lossBb, g.lossBb);
      n++;
    }
  }
  assert.ok(n > 50, `${n} graded decisions`);
});

test('off-path reasons and pot types', () => {
  assert.equal(potTypeText(['r', 'c', 'p']), 'in a single-raised pot');
  assert.equal(potTypeText(['l', 'x', 'd2']), 'in a limped pot');
  assert.equal(potTypeText(['r', 'r', 'c', 'p']), 'in a 3-bet pot');
  // the manual fixture hand on r-c-p (BB pats in a single-raised pot): partial with the B reason
  const h = fixture.hands.find((x) => x.id === 'h_manual_002')!;
  const res = analyzeHand({
    id: h.id, source: 'manual', sol: h.sol, heroSeat: h.heroSeat, heroCards: h.heroCards ? dealtCards(h.heroCards, h.draws) : null, heroClass: h.heroClassStart, heroTiers: [],
    line: handLine(h), draws: h.draws, at: h.at,
  }, DEPS.get(solutionKey(h.sol))!);
  assert.equal(res.status, 'partial');
  assert.ok(res.reasons.includes('off-path (BB never stands pat in a single-raised pot)'), res.reasons.join('; '));
  assert.equal(heroSteps(parseHandHistory(formatHandText(h))[0]).length, 1);
});
