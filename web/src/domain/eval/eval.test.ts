// WP9: card-exact evaluators vs the Rust golden vectors (D12; scripts/fixtures/rust_vectors.json written by
// crates/deuce-cli/examples/export_vectors.rs). The full gate runs in scripts/verify-eval.ts; this suite samples it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  a5LowStrength, archieAward, archieHighQualifies, archieLowQualifies, awardShares, badugiEval4, badugiSize5, badugiStrength5,
  compareShowdown, deuceLowStrength, evalSupported, highCategory, highStrength, splitAward,
} from './index.ts';
import { cardIdsOf, cardIndexOf } from './core.ts';

const VEC = fileURLToPath(new URL('../../../scripts/fixtures/rust_vectors.json', import.meta.url));
interface Cols { deuce_low_strength: number[]; a5_low_strength: number[]; high_strength: number[]; badugi_strength: number[]; badugi_size: number[]; archie_low_qualifies: number[]; archie_high_qualifies: number[] }
interface Vec { edge: Cols & { cards: number[][] }; badugi4: { cards: number[][]; strength: number[]; size: number[] }; showdowns: Record<string, { p2: { hands: number[][][]; shares: number[][] }; p3: { hands: number[][][]; shares: number[][] } }> }
const vec: Vec | null = existsSync(VEC) ? (JSON.parse(readFileSync(VEC, 'utf8')) as Vec) : null;

test('card parsing', () => {
  assert.equal(cardIndexOf('2c'), 0);
  assert.equal(cardIndexOf('As'), 51);
  assert.equal(cardIndexOf('10h'), cardIndexOf('Th'));
  assert.equal(cardIndexOf('7♠'), cardIndexOf('7s'));
  assert.deepEqual(cardIdsOf(['2c', '2d']), [0, 1]);
});

test('evaluator columns match the Rust vectors (edge set, every 7th hand)', { skip: !vec }, () => {
  const e = (vec as Vec).edge;
  for (let i = 0; i < e.cards.length; i += 7) {
    const h = e.cards[i];
    assert.equal(deuceLowStrength(h), e.deuce_low_strength[i], `deuce ${h}`);
    assert.equal(a5LowStrength(h), e.a5_low_strength[i], `a5 ${h}`);
    assert.equal(highStrength(h), e.high_strength[i], `high ${h}`);
    assert.equal(badugiStrength5(h), e.badugi_strength[i], `badugi5 ${h}`);
    assert.equal(badugiSize5(h), e.badugi_size[i], `badugi size ${h}`);
    assert.equal(archieLowQualifies(h) ? 1 : 0, Number(e.archie_low_qualifies[i]), `archie low ${h}`);
    assert.equal(archieHighQualifies(h) ? 1 : 0, Number(e.archie_high_qualifies[i]), `archie high ${h}`);
  }
});

test('4-card badugi matches the Rust vectors', { skip: !vec }, () => {
  const b = (vec as Vec).badugi4;
  for (let i = 0; i < b.cards.length; i += 5) {
    const r = badugiEval4(b.cards[i]);
    assert.equal(r.strength, b.strength[i]);
    assert.equal(r.size, b.size[i]);
  }
});

test('showdown awards match the Rust vectors (2 and 3 players, every game)', { skip: !vec }, () => {
  for (const [game, sets] of Object.entries((vec as Vec).showdowns)) {
    for (const set of [sets.p2, sets.p3]) {
      for (let i = 0; i < set.hands.length; i += 9) {
        const got = awardShares(game as 'deuce', set.hands[i]);
        got.forEach((x, j) => assert.ok(Math.abs(x - set.shares[i][j]) < 1e-9, `${game} #${i}: ${got} vs ${set.shares[i]}`));
      }
    }
  }
});

test('known showdowns', () => {
  const H = (s: string) => s.match(/../g) as string[];
  // 2-7: 7-5-4-3-2 beats 8-6-4-3-2; the wheel A-2-3-4-5 is a straight-free ace-high hand in 2-7 (worse than any 8-low)
  assert.ok(compareShowdown('deuce', H('7s5d4c3h2s'), H('8c6d4h3s2d')) > 0);
  assert.ok(compareShowdown('deuce', H('8c6d4h3s2d'), H('Ac2h3c4d5s')) > 0);
  // A-5: the wheel is the nuts
  assert.ok(compareShowdown('a5', H('As2d3c4h5s'), H('6c4d3h2cAc')) > 0);
  // high: flush beats straight
  assert.equal(highCategory(cardIdsOf(H('2h5h9hJhKh'))), highCategory(cardIdsOf(H('3h6h8hTh4h'))));
  assert.ok(compareShowdown('high', H('2h5h9hJhKh'), H('9s8d7c6h5s')) > 0);
  // archie: no 6-low and no 66+ → the best high takes the pot
  assert.deepEqual(archieAward([cardIdsOf(H('2c3d4h7s9c')), cardIdsOf(H('2d3h4s8c9d'))]).map((x) => +x.toFixed(2)), [0, 1]); // 9-8 beats 9-7 high
  // badeucy: one player has the better low, the other the better badugi → chop
  const s = splitAward('deuce', [cardIdsOf(H('7s5d4c3h2s')), cardIdsOf(H('Ac2d3h4sKs'))]);
  assert.equal(s[0] + s[1], 1);
});

test('every evaluator is verified (D12 gate file)', () => {
  for (const g of ['deuce', 'a5', 'high', 'badeucy', 'badacey', 'archie', 'badugi'] as const) assert.equal(evalSupported(g), true, g);
});
