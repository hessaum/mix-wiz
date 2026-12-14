import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { NodeInfo } from '../../contracts/node.ts';
import { actingVerb, bb1, effStackText, facingAllIn, pctText, reachUnknown } from './format.ts';

const info = (o: Partial<NodeInfo> & { kind?: string }): NodeInfo => ({
  node: { kind: o.kind ?? 'decision', actor: { seat: 0, label: 'LP' } },
  offPath: 'on', actorLabel: 'LP', position: 'IP', potBb: 107.125, toCallBb: null, potOdds: null, effStackBb: 100,
  drawHistory: [], reachBySeat: [], anteNote: false, ...o,
} as unknown as NodeInfo);

test('bb amounts use one decimal', () => {
  assert.equal(bb1(93.375), '93.4');
  assert.equal(bb1(2.5), '2.5');
  assert.equal(bb1(100), '100');
  assert.equal(actingVerb(info({ toCallBb: 93.375 })), 'facing 93.4');
});

test('effective stack: behind after the call, "all-in" when facing a jam (never "0 bb")', () => {
  assert.equal(effStackText(info({ toCallBb: 6, effStackBb: 91.5 })), '91.5 bb');
  const jam = info({ toCallBb: 93.375, effStackBb: 0 });
  assert.ok(facingAllIn(jam));
  assert.equal(effStackText(jam), 'all-in');
  assert.equal(effStackText(info({ effStackBb: null })), null);
});

test('reach without class priors reads "—", never NaN%', () => {
  const noPriors = info({ reachBySeat: [{ seat: 0, label: 'SB', reach: NaN, model: false }, { seat: 1, label: 'BB', reach: NaN, model: false }] });
  assert.ok(reachUnknown(noPriors));
  assert.equal(pctText(NaN), '—');
  assert.equal(pctText(null), '—');
  assert.equal(pctText(0.4567), '45.7%');
  assert.ok(!reachUnknown(info({ reachBySeat: [{ seat: 0, label: 'SB', reach: 0.5, model: false }] })));
});
