// WP9: domain/discard.ts — natural keep rules (ports of Game::keep_given_draw), exact draw outcomes, Discard check ranking.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { cardFromId, cardId } from './cards.ts';
import { builtinTierFn, drawOutcomeTiers, keepForDraw, keepMasks, naturalDrawOfClass, rankDiscardOptions, tierEquityVs, unseenCards, NATURAL_DRAW_BY_CLASS } from './discard.ts';
import { CLASS_CATALOG, nominalDraw } from './classes.ts';

const ids = (s: string) => (s.match(/../g) as string[]).map(cardId);
const txt = (a: number[]) => a.map(cardFromId).sort().join('');
const RANGES = fileURLToPath(new URL('../../public/ranges/', import.meta.url));
const hasBin = existsSync(`${RANGES}deuce_humc_post.bin`);

test('2-7 pitches the ace first; A-5 keeps it', () => {
  assert.equal(txt(keepForDraw('deuce', ids('As7d5c3h2s'), 1)), txt(ids('7d5c3h2s')));
  assert.equal(txt(keepForDraw('a5', ids('As7d5c3h2s'), 1)), txt(ids('As5c3h2s')));
  // pairs: the duplicate rank goes
  assert.equal(txt(keepForDraw('deuce', ids('7s7d5c3h2s'), 1)), txt(ids('7s5c3h2s')));
});

test('High keeps a 4-flush, then a 4-straight, then pairs and high cards', () => {
  assert.equal(txt(keepForDraw('high', ids('2h5h9hJhKs'), 1)), txt(ids('2h5h9hJh')));
  assert.equal(txt(keepForDraw('high', ids('9s8d7c6h2s'), 1)), txt(ids('9s8d7c6h')));
  assert.equal(txt(keepForDraw('high', ids('KsKd7c4h2s'), 3)), txt(ids('KsKd')));
});

test('Archie protects a made qualifying high when the low is hopeless', () => {
  assert.equal(txt(keepForDraw('archie', ids('KsKdQcJh2s'), 3)), txt(ids('KsKd')));
  assert.equal(txt(keepForDraw('archie', ids('As2d3c9h9s'), 1)), txt(ids('As2d3c9h')));
});

test('Badugi keeps its best badugi', () => {
  assert.equal(txt(keepForDraw('badugi', ids('As2d3hKh'), 1)), txt(ids('As2d3h')));
  assert.equal(txt(keepForDraw('badugi', ids('As2s3h4d'), 1)), txt(ids('As3h4d')));
});

test('natural draws match the slug convention for deuce / a5 / badugi', () => {
  for (const g of ['deuce', 'a5', 'badugi'] as const) {
    CLASS_CATALOG[g].forEach((c, i) => assert.equal(naturalDrawOfClass(g, i), nominalDraw(g, c.slug), `${g} ${c.slug}`));
  }
  for (const g of Object.keys(NATURAL_DRAW_BY_CLASS) as (keyof typeof NATURAL_DRAW_BY_CLASS)[]) assert.equal(NATURAL_DRAW_BY_CLASS[g].length, CLASS_CATALOG[g].length, g);
});

test('keep masks: 32 sets for 5 cards, 26 with k ≤ 3', () => {
  assert.equal(keepMasks(5).length, 32);
  assert.equal(keepMasks(5, 3).length, 26);
  assert.equal(keepMasks(4).length, 16);
});

test('Badugi draw outcomes are exact distributions (C(48−dead, k))', () => {
  const tierOf = builtinTierFn('badugi');
  assert.ok(tierOf);
  const out = drawOutcomeTiers(ids('As2d3hKh'), [], tierOf, 9, 3);
  assert.equal(out.length, 1 + 4 + 6 + 4);
  for (const o of out) assert.ok(Math.abs(o.tiers.reduce((s, x) => s + x, 0) - 1) < 1e-9);
  const k1 = out.find((o) => o.k === 1 && txt(o.keep) === txt(ids('As2d3h')));
  // draws to A-2-3: any club 4..K makes a badugi (10 cards of 48)
  assert.ok(k1 && Math.abs(k1.tiers.slice(0, 6).reduce((s, x) => s + x, 0) - 10 / 48) < 1e-9, String(k1?.tiers));
});

test('2-7 draw outcomes and Discard check on the shipped post table', { skip: !hasBin }, () => {
  const post = new Uint8Array(readFileSync(`${RANGES}deuce_humc_post.bin`));
  const B: number[][] = Array.from({ length: 53 }, (_, n) => Array.from({ length: 6 }, (_, k) => { let r = 1; for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i; return k > n ? 0 : Math.round(r); }));
  const tierOf = (h: ArrayLike<number>) => { const s = Array.from(h).sort((a, b) => a - b); return post[s.reduce((t, x, i) => t + B[x][i + 1], 0)]; };
  const hand = ids('7s5d4c3h9s');
  const out = drawOutcomeTiers(hand, [], tierOf, 10, 1);
  const keep7543 = out.find((o) => o.k === 1 && txt(o.keep) === txt(ids('7s5d4c3h')));
  assert.ok(keep7543);
  // 4 deuces of 47 make the 7-5-4-3-2 wheel (tier 0)
  assert.ok(Math.abs(keep7543.tiers[0] - 4 / 47) < 1e-9);
  // vs a made 8 (tier 2–3) the draw to the wheel/7 beats every other one-card discard and pat 9
  const share = Array.from({ length: 10 }, (_, t) => Array.from({ length: 10 }, (_, u) => (t < u ? 1 : t === u ? 0.5 : 0)));
  const opp = new Float64Array(10); opp[3] = 1;
  const rank = rankDiscardOptions('deuce', ['7s', '5d', '4c', '3h', '9s'], [], opp, share, { tierOf, nTiers: 10, maxK: 1 });
  assert.equal(rank.length, 6);
  assert.deepEqual(rank[0].discard, ['9s']);
  assert.ok(rank.every((r, i) => i === 0 || r.equity <= rank[i - 1].equity));
  assert.ok(Math.abs(rank[0].equity - tierEquityVs(keep7543.tiers, opp, share)) < 1e-12);
  assert.equal(unseenCards(hand, [cardId('Kd')]).length, 46);
});
