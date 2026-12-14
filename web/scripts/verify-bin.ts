// verify-bin (SPEC §7.2, §0.3, D24): the `.bin` hand tables.
// - §0.3 golden vectors (colex index, pre byte, post byte, display class) with this script's colex and the app's
//   `domain/colex.ts`;
// - the app's instant JS classifier (`domain/lookup.ts#classifyFirstGuess`, deuce / a5) equals the `.bin` class for 20k
//   random hands (the reference port in scripts/lib/classify.ts is checked on a sample too);
// - bucket counts (deuce's 13 refined buckets, every game's class histogram snapshot), Archie bucket 1 empty;
// - `.bin` pre/post bytes equal the Rust `Game::pre_bucket` / `post_bucket` on the 5,000 vector hands per game (known
//   drift is recorded in scripts/snapshots/binDrift.json and reported, any other drift fails);
// - `domain/cards.ts#blockerTier` equals Rust `BlkKind::tier` on the vector hands, and `blockerRegion` (the UI copy)
//   names exactly the ranks the Rust tiering counts.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Checker, RANGES, SCRIPTS, existsSync, isMain, main, readJson, stableJson, syncGenerated, type RunOpts } from './lib/harness.ts';
import { BIN_BYTES, colex, handText, parseHandText, prng, randomHand, rankChar, unrank } from './lib/cards.ts';
import { classifyA5Ref, classifyDeuceRef } from './lib/classify.ts';
import { loadVectors } from './lib/vectors.ts';
import * as colexMod from '../src/domain/colex.ts';
import * as cardsMod from '../src/domain/cards.ts';
import * as lookupMod from '../src/domain/lookup.ts';
import type { GameSlug } from '../src/contracts/ids.ts';

export const BIN_GAMES = ['deuce', 'a5', 'high', 'badeucy', 'badacey', 'archie'] as const;
type BinGame = (typeof BIN_GAMES)[number];
const DEUCE_MAP = [0, 1, 1, 2, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const DEUCE_COUNTS = [4080, 5100, 9180, 15300, 19380, 70380, 82100, 119464, 198280, 315392, 451920, 632688, 675696];
const PREFIX: Record<BinGame, string> = { deuce: '', a5: 'a5_', high: 'high_', badeucy: 'badeucy_', badacey: 'badacey_', archie: 'archie_' };

/** §0.3 vectors: [game, hand, colex, pre byte, post byte | null, class slug | null]. */
const VECTORS: [BinGame, string, number, number, number | null, string | null][] = [
  ['deuce', '7c5d4h3s2c', 16360, 0, 0, 'pat7'],
  ['deuce', '8c7d4h3s2c', 48630, 2, 3, 'pat8'],
  ['deuce', '8s5d4c3h2s', 81519, 1, null, 'pat8'],
  ['deuce', '8s5d4c3hKs', 1551809, 7, null, 'draw1_8'],
  ['deuce', '7s5d4c3h9s', 179086, 3, null, 'pat9'],
  ['deuce', 'Kc7d4h3s2c', 1092134, 6, 7, null],
  ['high', 'AcAdAhAsKc', 2598956, 0, 1, null],
  ['a5', 'Kc4d3h2sAc', 1848157, 5, 7, null],
  ['archie', '6c4d3h2sAc', 1714226, 2, 9, null],
];

const tables = new Map<string, Uint8Array>();
export function binTable(game: BinGame, kind: 'pre' | 'post'): Uint8Array {
  const key = `${game}_${kind}`;
  let t = tables.get(key);
  if (!t) { t = new Uint8Array(readFileSync(join(RANGES, `${game}_humc_${kind}.bin`))); tables.set(key, t); }
  return t;
}

export function classSlugs(game: BinGame): string[] {
  const rf = readJson<{ classes: { slug: string }[] }>(join(RANGES, `${PREFIX[game]}cash_100bb.json`));
  return rf.classes.map((c) => c.slug);
}

export function preClassOf(game: BinGame, byte: number): number { return game === 'deuce' ? DEUCE_MAP[byte] : byte; }

const DRIFT_PATH = join(SCRIPTS, 'snapshots', 'binDrift.json');
const HIST_PATH = join(SCRIPTS, 'snapshots', 'binClassCounts.json');

export function run(opts: RunOpts): Checker {
  const ck = new Checker('verify-bin');
  for (const g of BIN_GAMES) {
    for (const k of ['pre', 'post'] as const) {
      const f = `${g}_humc_${k}.bin`;
      if (!existsSync(join(RANGES, f))) { ck.fail(`${f} present`); continue; }
      ck.eq(binTable(g, k).length, BIN_BYTES, `${f} holds ${BIN_BYTES} bytes`);
    }
  }
  if (ck.failed) return ck;

  // 1. §0.3 vectors
  for (const [g, hand, idx, pre, post, slug] of VECTORS) {
    const ids = parseHandText(hand);
    ck.eq(colex(ids), idx, `${g} ${hand} colex ${idx}`);
    ck.guard(`${g} ${hand} domain/colex.ts`, () => {
      const sorted = [...ids].sort((a, b) => a - b);
      ck.eq(colexMod.colex5(sorted), idx, `${g} ${hand} domain colex5`);
      ck.eq(colexMod.unrank5(idx), sorted, `${g} ${hand} domain unrank5`);
    });
    ck.eq(binTable(g, 'pre')[idx], pre, `${g} ${hand} pre byte ${pre}`);
    if (post !== null) ck.eq(binTable(g, 'post')[idx], post, `${g} ${hand} post byte ${post}`);
    if (slug) ck.eq(classSlugs(g)[preClassOf(g, pre)], slug, `${g} ${hand} → ${slug}`);
  }

  // 2. class histograms
  const hist: Record<string, Record<string, number>> = {};
  for (const g of BIN_GAMES) {
    const pre = binTable(g, 'pre');
    const counts = new Array<number>(32).fill(0);
    for (let i = 0; i < BIN_BYTES; i++) counts[pre[i]]++;
    const used = counts.findLastIndex((c) => c > 0) + 1;
    if (g === 'deuce') ck.eq(counts.slice(0, used), DEUCE_COUNTS, 'deuce: 13 refined bucket counts (§0.3)');
    const slugs = classSlugs(g);
    const byClass: Record<string, number> = {};
    for (let b = 0; b < used; b++) { const s = slugs[preClassOf(g, b)] ?? `#${b}`; byClass[s] = (byClass[s] ?? 0) + counts[b]; }
    for (const s of slugs) byClass[s] ??= 0;
    ck.ok(used <= (g === 'deuce' ? 13 : slugs.length), `${g}: every pre byte maps to a class (${used} buckets, ${slugs.length} classes)`);
    hist[g] = byClass;
    const post = binTable(g, 'post');
    let maxPost = 0;
    for (let i = 0; i < BIN_BYTES; i++) if (post[i] > maxPost) maxPost = post[i];
    hist[`${g}:post`] = { tiers: maxPost + 1 };
  }
  ck.eq(hist.archie.pre1, 0, 'archie bucket 1 (pre1) is empty');
  syncGenerated(ck, HIST_PATH, stableJson(hist), opts);

  // 3. reference classifier (sample) and the app's first guess (20k) vs .bin
  const rand = prng(20261206);
  for (const g of ['deuce', 'a5'] as const) {
    const slugs = classSlugs(g);
    const ref = g === 'deuce' ? classifyDeuceRef : classifyA5Ref;
    let bad = 0;
    let ex = '';
    for (let i = 0; i < 1500; i++) {
      const h = randomHand(rand);
      const want = slugs[preClassOf(g, binTable(g, 'pre')[colex(h)])];
      const got = ref(h);
      if (got !== want) { bad++; ex ||= `${handText(h)} ${got} vs .bin ${want}`; }
    }
    ck.ok(bad === 0, `${g}: reference classifier equals .bin on 1,500 random hands`, bad ? `${bad} mismatches, e.g. ${ex}` : undefined);
    ck.guard(`${g}: domain/lookup.ts classifyFirstGuess equals .bin on 20,000 random hands`, () => {
      let wrong = 0;
      let example = '';
      const r2 = prng(g === 'deuce' ? 7 : 5);
      for (let i = 0; i < 20000; i++) {
        const h = randomHand(r2);
        const want = slugs[preClassOf(g, binTable(g, 'pre')[colex(h)])];
        const got = lookupMod.classifyFirstGuess(g, h.map((c) => handText([c])));
        if (got !== want) { wrong++; example ||= `${handText(h)} ${got} vs .bin ${want}`; }
      }
      ck.ok(wrong === 0, `${g}: domain/lookup.ts classifyFirstGuess equals .bin on 20,000 random hands`, wrong ? `${wrong} mismatches, e.g. ${example}` : undefined);
    });
  }

  // 4. Rust vectors: .bin bytes, blocker tiers and blocker regions
  const v = loadVectors();
  if (!v) { ck.info('rust_vectors.json missing', 'blocker-tier and bucket checks against Rust skipped'); return ck; }
  const drift: Record<string, { pre: number; post: number }> = {};
  const known = existsSync(DRIFT_PATH) ? readJson<{ games: Record<string, { pre: number; post: number }> }>(DRIFT_PATH).games : {};
  for (const g of BIN_GAMES) {
    const gv = v.games[g];
    let pre = 0;
    let post = 0;
    let ex = '';
    gv.colex.forEach((cx, i) => {
      if (binTable(g, 'pre')[cx] !== gv.pre_bucket[i]) { pre++; ex ||= `${handText(unrank(cx))} .bin ${binTable(g, 'pre')[cx]} vs Rust ${gv.pre_bucket[i]}`; }
      if (binTable(g, 'post')[cx] !== gv.post_bucket[i]) post++;
    });
    if (pre || post) drift[g] = { pre, post };
    const k = known[g] ?? { pre: 0, post: 0 };
    const same = opts.write || (k.pre === pre && k.post === post);
    if (pre || post) {
      ck.ok(same, `${g}: .bin vs Rust Game buckets drift ${pre} pre / ${post} post of 5,000 (recorded in binDrift.json)`, ex);
      if (same) ck.info(`${g}: KNOWN DATA DRIFT — the shipped ${g}_humc_pre.bin predates the current Rust classifier`, `${pre} of 5,000 sampled hands bucket differently (${(pre / 50).toFixed(2)}%), e.g. ${ex}`);
    } else ck.ok(same, `${g}: .bin pre/post bytes equal Rust Game::pre_bucket / post_bucket on 5,000 hands`);

    const ranksIn = new Set<number>();
    const notIn = new Set<number>();
    gv.colex.forEach((cx, i) => {
      // a hand whose tier is 0 has no card in the region; a single-card-in-region inference is ambiguous, so derive the
      // region from tier-0 hands (ranks outside) and the complement
      if (gv.blk_tier[i] === 0) for (const c of unrank(cx)) notIn.add(c >> 2);
    });
    for (let r = 0; r < 13; r++) if (!notIn.has(r)) ranksIn.add(r);
    const rustRegion = [...ranksIn].sort((a, b) => a - b).map((r) => rankChar(r * 4)).join('');
    ck.guard(`${g}: domain/cards.ts blockerTier equals Rust BlkKind::tier on 5,000 hands`, () => {
      let wrong = 0;
      let e = '';
      gv.colex.forEach((cx, i) => {
        const hand = unrank(cx).map((c) => handText([c]));
        const t = cardsMod.blockerTier(g as GameSlug, hand);
        if (t !== gv.blk_tier[i]) { wrong++; e ||= `${hand.join('')} ${t} vs Rust ${gv.blk_tier[i]}`; }
      });
      ck.ok(wrong === 0, `${g}: domain/cards.ts blockerTier equals Rust BlkKind::tier on 5,000 hands`, wrong ? `${wrong} mismatches, e.g. ${e}` : undefined);
    });
    ck.guard(`${g}: blocker-region copy`, () => {
      const reg = (cardsMod as unknown as { blockerRegion?: (g: GameSlug) => { ranks: number[]; label: string } }).blockerRegion;
      if (!reg) { ck.pending(`${g}: blocker-region copy`, 'domain/cards.ts exports no blockerRegion'); return; }
      const appRanks = reg(g as GameSlug).ranks.map((r) => (r === 1 ? 14 : r)).sort((a, b) => a - b).map((r) => rankChar((r - 2) * 4)).join('');
      ck.eq(appRanks, rustRegion, `${g}: blocker region ${rustRegion} (UI "${reg(g as GameSlug).label}")`);
    });
  }
  const driftDoc = { note: 'Known differences between the shipped .bin bytes and the current Rust Game buckets on the 5,000 vector hands per game (verify-bin). None since high_humc_pre.bin was rebuilt with the post-b1f9955 classifier (low pair + 4-flush / open-ended draw → flush_draw / oesd).', games: drift };
  syncGenerated(ck, DRIFT_PATH, stableJson(driftDoc), opts);
  return ck;
}

if (isMain(import.meta.url)) await main('verify-bin', run);
