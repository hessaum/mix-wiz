// Lab "Random from class" sampler (SPEC §2.6, WP1 R3) on the real hand tables through the base worker handlers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { GameSlug } from '../../contracts/ids.ts';
import { baseHandlers } from '../../data/workers/handlers/base/index.ts';
import type { HandlerCtx } from '../../data/workers/protocol.ts';
import { CLASS_CATALOG } from '../../domain/classes.ts';
import { cardId } from '../../domain/cards.ts';
import { sampleFromClass } from '../../ds/CardPicker/classSample.ts';
import { labClassSampler, type ClassSamplerDeps } from './classSampler.ts';

const RANGES = new URL('../../../public/ranges/', import.meta.url);
const ctx: HandlerCtx = { progress: () => {}, cancelled: () => false };
const loaded = new Set<string>();
let tableLoads = 0;
const deps: ClassSamplerDeps = {
  async ensureTable(game, kind) {
    if (loaded.has(`${game}:${kind}`)) return;
    const b = readFileSync(new URL(`${game}_humc_${kind}.bin`, RANGES));
    await baseHandlers.loadBin!({ t: 'loadBin', game, kind, buf: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer }, ctx);
    loaded.add(`${game}:${kind}`);
    tableLoads++;
  },
  sampleClassHands: (req) => Promise.resolve(baseHandlers.sampleClassHands!(req, ctx)) as Promise<Uint8Array>,
};

async function classOf(game: GameSlug, cards: string[]): Promise<string> {
  const r = await baseHandlers.classify!({ t: 'classify', game, hands: Uint8Array.from(cards.map(cardId)) }, ctx);
  return CLASS_CATALOG[game][r.pre[0]].slug;
}

test('options follow the caller classes; Badugi (no hand table) and empty lists get no sampler', () => {
  const classes = CLASS_CATALOG.deuce.slice(0, 3).map((c) => ({ slug: c.slug, label: c.label }));
  const s = labClassSampler('deuce', classes, deps);
  assert.deepEqual(s?.options.map((o) => o.key), classes.map((c) => c.slug));
  assert.equal(labClassSampler('badugi', [{ slug: 'x', label: 'x' }], deps), undefined);
  assert.equal(labClassSampler('deuce', [], deps), undefined);
  assert.equal(labClassSampler('deuce', [{ slug: 'not-a-class', label: '?' }], deps), undefined);
});

for (const game of ['deuce', 'a5'] as const) {
  test(`${game}: every class deals a hand of that class, avoiding dead cards, through the picker's checks`, async () => {
    const classes = CLASS_CATALOG[game].map((c) => ({ slug: c.slug, label: c.label }));
    let n = 0;
    const s = labClassSampler(game, classes, { ...deps, seed: () => 1234 + n++ })!;
    const dead = ['7s', '2c', 'Kd'];
    let dealt = 0;
    for (const c of classes) {
      const r = await sampleFromClass(s, c.slug, dead, 5);
      if (!r.ok) { assert.match(r.notice, /No hand of this class/); continue; }
      dealt++;
      assert.equal(r.cards.length, 5);
      assert.ok(!r.cards.some((x) => dead.includes(x)), r.cards.join(''));
      assert.equal(await classOf(game, r.cards), c.slug, `${c.slug}: ${r.cards.join('')}`);
    }
    assert.ok(dealt >= classes.length - 1, `dealt ${dealt} of ${classes.length}`);
  });
}

test('the table is loaded once per game, and an unknown key yields null', async () => {
  const before = tableLoads;
  const s = labClassSampler('deuce', CLASS_CATALOG.deuce.map((c) => ({ slug: c.slug, label: c.label })), deps)!;
  await s.sample(CLASS_CATALOG.deuce[0].slug, []);
  await s.sample(CLASS_CATALOG.deuce[1].slug, []);
  assert.equal(tableLoads - before, 0);
  assert.equal(await s.sample('nope', []), null);
});
