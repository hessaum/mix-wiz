// Base worker handlers (SPEC §4.6): loadBin, classify, sampleClassHands, classIndex. `cancel` is handled by the dispatcher
// (compute.worker.ts). WP9's handlers live in sibling folders and read tables through `./tables.ts`. Owner: WP0b.
import type { GameSlug } from '../../../../contracts/ids.ts';
import { colex5, unrank5 } from '../../../../domain/colex.ts';
import { sfc32 } from '../../../../domain/rng.ts';
import { BIN_BYTES_W } from './constants.ts';
import type { HandlerTable } from '../../protocol.ts';
import { classLists, classOf, getTable, setTable } from './tables.ts';

export type { Handler, HandlerCtx, HandlerTable } from '../../protocol.ts';
export { classLists, classOf, getTable } from './tables.ts';

function classify(game: GameSlug, hands: Uint8Array): { pre: Uint8Array; post: Uint8Array } {
  const n = Math.floor(hands.length / 5);
  const pre = new Uint8Array(n);
  const post = new Uint8Array(n);
  const hasPre = !!getTable(game, 'pre');
  const hasPost = !!getTable(game, 'post');
  if (!hasPre && !hasPost) throw new Error(`Hand tables for ${game} are not loaded`);
  for (let i = 0; i < n; i++) {
    const idx = colex5([hands[5 * i], hands[5 * i + 1], hands[5 * i + 2], hands[5 * i + 3], hands[5 * i + 4]]);
    pre[i] = hasPre ? classOf(game, 'pre', idx) : 255;
    post[i] = hasPost ? classOf(game, 'post', idx) : 255;
  }
  return { pre, post };
}

function sample(game: GameSlug, kind: 'pre' | 'post', row: number, n: number, seed: number, dead: readonly number[]): Uint8Array {
  const list = classLists(game, kind)[row];
  if (!list || !list.length || n <= 0) return new Uint8Array(0);
  const deadSet = new Set(dead);
  const rand = sfc32(seed >>> 0);
  const out: number[] = [];
  const seen = new Set<number>();
  const maxTries = Math.max(64, n * 64);
  for (let tries = 0; out.length < n * 5 && tries < maxTries && seen.size < list.length; tries++) {
    const idx = list[Math.floor(rand() * list.length)];
    if (seen.has(idx)) continue;
    seen.add(idx);
    const cards = unrank5(idx);
    if (cards.some((c) => deadSet.has(c))) continue;
    out.push(...cards);
  }
  return Uint8Array.from(out);
}

export const baseHandlers: HandlerTable = {
  loadBin: (req) => {
    const t = new Uint8Array(req.buf);
    if (t.byteLength !== BIN_BYTES_W) throw new Error(`Bad table length ${t.byteLength}`);
    setTable(req.game, req.kind, t);
    return { ok: true };
  },
  classify: (req) => classify(req.game, req.hands),
  sampleClassHands: (req) => sample(req.game, req.kind, req.row, req.n, req.seed, req.dead),
  classIndex: (req) => {
    if (getTable(req.game, 'pre')) classLists(req.game, 'pre');
    if (getTable(req.game, 'post')) classLists(req.game, 'post');
    return { done: true };
  },
};
