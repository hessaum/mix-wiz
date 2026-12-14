// verify-eval (SPEC §7.2, D12): compares the `src/domain/eval` evaluators with the Rust golden vectors
// (scripts/fixtures/rust_vectors.json) — strength values (hence ordering), badugi sizes, Archie qualifiers, the
// 4-card Badugi evaluator and TD buckets, and the award shares of 2,000 two-player and 2,000 three-player showdowns
// per game — then writes `src/domain/generated/evalVerified.json` ({game: true} only for games whose every check passed).
import { join } from 'node:path';
import { Checker, SRC, isMain, main, stableJson, syncGenerated, type RunOpts } from './lib/harness.ts';
import { unrank } from './lib/cards.ts';
import { loadVectors, type EvalColumns } from './lib/vectors.ts';
import {
  a5LowStrength, archieHighQualifies, archieLowQualifies, awardShares, badugiEval4, badugiPostBucket4, badugiPreBucket4,
  badugiSize5, badugiStrength5, deuceLowStrength, highStrength,
} from '../src/domain/eval/index.ts';

export const EVAL_GAMES = ['deuce', 'a5', 'high', 'badeucy', 'badacey', 'archie', 'badugi'] as const;
type G = (typeof EVAL_GAMES)[number];
type Col = keyof EvalColumns;

const EVALS: Record<Col, (h: number[]) => number> = {
  deuce_low_strength: (h) => deuceLowStrength(h),
  a5_low_strength: (h) => a5LowStrength(h),
  high_strength: (h) => highStrength(h),
  badugi_strength: (h) => badugiStrength5(h),
  badugi_size: (h) => badugiSize5(h),
  archie_low_qualifies: (h) => (archieLowQualifies(h) ? 1 : 0),
  archie_high_qualifies: (h) => (archieHighQualifies(h) ? 1 : 0),
};
/** Evaluator columns each game's showdown depends on. */
const NEEDS: Record<Exclude<G, 'badugi'>, Col[]> = {
  deuce: ['deuce_low_strength'],
  a5: ['a5_low_strength'],
  high: ['high_strength'],
  badeucy: ['deuce_low_strength', 'badugi_strength', 'badugi_size'],
  badacey: ['a5_low_strength', 'badugi_strength', 'badugi_size'],
  archie: ['high_strength', 'a5_low_strength', 'archie_low_qualifies', 'archie_high_qualifies'],
};

export const GATE_PATH = join(SRC, 'domain', 'generated', 'evalVerified.json');

export function run(opts: RunOpts): Checker {
  const ck = new Checker('verify-eval');
  const v = loadVectors();
  const gate: Record<G, boolean> = { deuce: false, a5: false, high: false, badeucy: false, badacey: false, archie: false, badugi: false };
  if (!v) {
    ck.info('rust_vectors.json missing', 'cargo unavailable: every evaluator gate stays closed (tier-model fallback)');
    syncGenerated(ck, GATE_PATH, stableJson(gate), opts);
    return ck;
  }

  // 1. evaluator columns: per-game random hands + the edge set (all straights / wheels / flushes / paired hands)
  const colOk = {} as Record<Col, boolean>;
  for (const col of Object.keys(EVALS) as Col[]) {
    let bad = 0;
    let n = 0;
    let example = '';
    const check = (hand: number[], want: number) => {
      n++;
      const got = EVALS[col](hand);
      if (got !== want) { bad++; if (!example) example = `${hand.join(',')} → ${got} (Rust ${want})`; }
    };
    for (const g of Object.keys(v.games) as (keyof typeof v.games)[]) {
      const gv = v.games[g];
      gv.colex.forEach((cx, i) => check(unrank(cx), gv[col][i]));
    }
    v.edge.cards.forEach((h, i) => check(h, v.edge[col][i]));
    colOk[col] = ck.ok(bad === 0, `${col}: ${n} hands equal the Rust values`, bad ? `${bad} mismatches, e.g. ${example}` : undefined);
  }

  // 2. showdown awards
  const showOk = {} as Record<Exclude<G, 'badugi'>, boolean>;
  for (const g of Object.keys(NEEDS) as Exclude<G, 'badugi'>[]) {
    const sd = v.showdowns[g];
    let bad = 0;
    let n = 0;
    let example = '';
    for (const set of [sd.p2, sd.p3]) {
      set.hands.forEach((hands, i) => {
        n++;
        const got = awardShares(g, hands);
        const want = set.shares[i];
        if (got.some((x, j) => Math.abs(x - want[j]) > 1e-12)) { bad++; if (!example) example = `${JSON.stringify(hands)} → ${got} (Rust ${want})`; }
      });
    }
    showOk[g] = ck.ok(bad === 0, `${g}: ${n} showdown awards equal Game::award`, bad ? `${bad} mismatches, e.g. ${example}` : undefined);
  }

  // 3. 4-card badugi
  const b4 = v.badugi4;
  let b4bad = 0;
  let b4ex = '';
  b4.cards.forEach((h, i) => {
    const e = badugiEval4(h);
    const pre = badugiPreBucket4(h);
    const post = badugiPostBucket4(h);
    if (e.strength !== b4.strength[i] || e.size !== b4.size[i] || e.high !== b4.high[i] || pre !== b4.td_pre_display[i] || post !== b4.td_post_bucket[i]) {
      b4bad++;
      if (!b4ex) b4ex = `${h} → ${JSON.stringify(e)} pre ${pre} post ${post}`;
    }
  });
  const b4Ok = ck.ok(b4bad === 0, `badugi (4-card): ${b4.cards.length} hands equal badugi4 + TD buckets`, b4bad ? `${b4bad} mismatches, e.g. ${b4ex}` : undefined);

  for (const g of Object.keys(NEEDS) as Exclude<G, 'badugi'>[]) gate[g] = showOk[g] && NEEDS[g].every((c) => colOk[c]);
  gate.badugi = b4Ok;
  ck.info('gates', Object.entries(gate).map(([g, ok]) => `${g} ${ok ? 'verified' : 'unsupported'}`).join(' · '));
  syncGenerated(ck, GATE_PATH, stableJson(gate), opts);
  return ck;
}

if (isMain(import.meta.url)) await main('verify-eval', run);
