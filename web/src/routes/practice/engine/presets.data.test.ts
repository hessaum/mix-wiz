// WP5 preset smoke test over the shipped solutions (public/ranges): every preset deals hand 0 (and hand 1, the other
// seat when it alternates) for seeds 1 and 42. A seat whose start condition is never reached (e.g. LP in "Post-draw vs a
// pat hand") is skipped at deal time instead of failing the hand. Skips a preset when its files are not present.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { CardModel } from '../../../contracts/data.ts';
import type { GameSlug } from '../../../contracts/ids.ts';
import { loadAdapter } from '../../../data/adapters/index.ts';
import { createDerive } from '../../../data/derive/index.ts';
import { solutionKey } from '../../../domain/games.ts';
import { PRESETS, presetDrill } from '../presets.ts';
import { beginHand } from './hand.ts';
import { scanEligible } from './sim.ts';
import type { EngineEnv } from './types.ts';

const RANGES = fileURLToPath(new URL('../../../../public/ranges/', import.meta.url));
const realFetch = globalThis.fetch;

function stubFetch(): void {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const file = String(input).replace(/^.*\/ranges\//, '');
    const path = RANGES + file;
    if (!existsSync(path)) return new Response('missing', { status: 404 });
    return new Response(readFileSync(path), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
}

function cardModel(game: GameSlug): CardModel | null {
  const f = `${RANGES}${game === 'deuce' ? '' : `${game}_`}card_model.json`;
  return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as CardModel) : null;
}

test('every preset deals hand 0 for seeds 1 and 42 (shipped data)', { timeout: 240_000 }, async (t) => {
  if (!existsSync(RANGES)) { t.skip('public/ranges not present'); return; }
  stubFetch();
  try {
    for (const p of PRESETS) for (const want of (p.fixedGame ? [p.fixedGame] : p.games ?? ['deuce', 'a5', 'badugi']) as GameSlug[]) {
      const d = presetDrill(p.id, want);
      if (!d || d.sol.game !== want) continue;
      const game = d.sol.game;
      const sol = { ...d.sol, depth: d.sol.depths[0] ?? 100 } as Parameters<typeof loadAdapter>[0];
      delete (sol as { depths?: unknown }).depths;
      let adapter;
      try { adapter = await loadAdapter(sol); } catch (e) { t.diagnostic(`${p.id}: files not present (${(e as Error).message})`); continue; }
      const own = cardModel(game);
      const cm = own ?? (sol.family === 'td' ? cardModel('deuce') : null);
      const env: EngineEnv = {
        solKey: solutionKey(sol), family: sol.family, game, adapter, derive: createDerive(adapter, cm), cardModel: cm,
        cardModelBorrowed: !own && cm != null, realCards: false, deal: null, examples: null,
      };
      const scan = scanEligible(env, d);
      for (const seed of [1, 42]) {
        for (const idx of [0, 1]) {
          const r = await beginHand(env, d, { idx, sessionSeed: seed, depth: sol.depth });
          assert.ok(r.ok, `${p.id}@${game} seed ${seed} hand ${idx}: ${r.ok ? '' : r.reason} (eligible by seat ${JSON.stringify(scan.bySeat)})`);
          if (r.ok && scan.bySeat && Object.keys(scan.bySeat).length) {
            const seat = adapter.seats[r.hand.heroSeat]?.label ?? '';
            if (seat in scan.bySeat) assert.ok(scan.bySeat[seat] > 0, `${p.id}: dealt to ${seat}, which has no eligible start`);
          }
        }
      }
      t.diagnostic(`${p.id}@${game}: ok · eligible by seat ${JSON.stringify(scan.bySeat)}`);
    }
  } finally {
    globalThis.fetch = realFetch;
  }
});
