// Class Matrix: unreached synthetic rows render as the same "not in range" state as full-tree all-zero rows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TileModel } from '../read/lib/tiles.ts';
import { unreachedAsOff } from './unreached.ts';

const tile = (idx: number, status: TileModel['status'], over: Partial<TileModel> = {}): TileModel => ({
  key: `k${idx}`, idx, status, h: 0, reachText: '0%', metric: '0%', heat: null, all: null, indifferent: false, pass: null, ...over,
});

test('unreachedAsOff: on rows with no reach become off; reached, impossible and unknown-reach rows are untouched', () => {
  const tiles = [tile(0, 'on', { h: 1, reachText: '12%' }), tile(1, 'on'), tile(2, 'impossible'), tile(3, 'on'), tile(4, 'off')];
  const out = unreachedAsOff(tiles, [0.12, 0, 0, NaN, 0], 5);
  assert.equal(out[0], tiles[0]);
  assert.deepEqual({ status: out[1].status, h: out[1].h, reachText: out[1].reachText, metric: out[1].metric }, { status: 'off', h: 1, reachText: null, metric: null });
  assert.equal(out[2], tiles[2]);
  assert.equal(out[3], tiles[3], 'NaN reach is unknown, not zero');
  assert.equal(out[4], tiles[4]);
  // below one dealt combo counts as unreached; one combo does not
  assert.equal(unreachedAsOff([tile(0, 'on')], [0.5 / 2_598_960], 1)[0].status, 'off');
  assert.equal(unreachedAsOff([tile(0, 'on')], [1 / 2_598_960], 1)[0].status, 'on');
  // no reach (or a reach vector of another row space): nothing changes
  assert.equal(unreachedAsOff(tiles, null, 5), tiles);
  assert.equal(unreachedAsOff(tiles, [0, 0], 5), tiles);
});
