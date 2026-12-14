// verify-td (SPEC §7.2, D11): Triple Draw.
// - Equivalence hashes over each `td_<game>_<fmt>_<D>bb.json` `streets` array: cash 25–200 identical, MTT 20–100
//   identical, MTT 10 differs (all three games).
// - Bucketing equality (the D11 gate): the Rust TD pre/post bucket of every vector hand (`td_pre_display`,
//   `td_post_bucket` from the `Game` impls `deuce solve-td` uses) equals the HU `.bin` lookup (pre byte mapped to the
//   display class, post byte). A matching class count is not proof; only per-hand equality opens the gate.
//   Writes `src/domain/generated/tdRealCard.json` ({deuce, a5}); Badugi stays class-level (no `.bin`, no classifier).
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { Checker, SRC, isMain, main, rangesExists, rangesJson, stableJson, syncGenerated, type RunOpts } from './lib/harness.ts';
import { handText, unrank } from './lib/cards.ts';
import { loadVectors } from './lib/vectors.ts';
import { binTable, preClassOf } from './verify-bin.ts';

export const TD_GATE_PATH = join(SRC, 'domain', 'generated', 'tdRealCard.json');
const TD_GAMES = ['deuce', 'a5', 'badugi'] as const;
const CASH = [25, 50, 100, 150, 200];
const MTT = [10, 20, 30, 40, 50, 75, 100];

export function streetsHash(game: string, fmt: string, depth: number): string | null {
  const f = `td_${game}_${fmt}_${depth}bb.json`;
  if (!rangesExists(f)) return null;
  const d = rangesJson<{ streets: unknown }>(f);
  if (!Array.isArray(d.streets)) throw new Error(`${f}: streets is not an array`);
  return createHash('sha256').update(JSON.stringify(d.streets)).digest('hex').slice(0, 16);
}

export function run(opts: RunOpts): Checker {
  const ck = new Checker('verify-td');
  for (const g of TD_GAMES) {
    const cash = CASH.map((d) => streetsHash(g, 'cash', d));
    const mtt = MTT.map((d) => streetsHash(g, 'mtt', d));
    ck.ok(cash.every((h) => h !== null) && mtt.every((h) => h !== null), `${g}: all 12 TD summaries present`);
    ck.ok(new Set(cash).size === 1, `${g}: cash 25–200 strategies identical`, cash.join(' '));
    ck.ok(new Set(mtt.slice(1)).size === 1, `${g}: MTT 20–100 strategies identical`, mtt.slice(1).join(' '));
    ck.ok(mtt[0] !== mtt[1], `${g}: MTT 10 differs from MTT 20`, `${mtt[0]} vs ${mtt[1]}`);
  }

  const gate = { deuce: false, a5: false };
  const v = loadVectors();
  if (!v) {
    ck.info('rust_vectors.json missing', 'TD real-card gate stays closed (class-level dealing)');
  } else {
    for (const g of ['deuce', 'a5'] as const) {
      const gv = v.games[g];
      if (!gv.td_pre_display || !gv.td_post_bucket) { ck.fail(`${g}: vectors carry TD buckets`); continue; }
      let pre = 0;
      let post = 0;
      let ex = '';
      gv.colex.forEach((cx, i) => {
        const p = preClassOf(g, binTable(g, 'pre')[cx]);
        const q = binTable(g, 'post')[cx];
        if (p !== gv.td_pre_display![i]) { pre++; ex ||= `${handText(unrank(cx))} pre .bin ${p} vs TD ${gv.td_pre_display![i]}`; }
        if (q !== gv.td_post_bucket![i]) { post++; ex ||= `${handText(unrank(cx))} post .bin ${q} vs TD ${gv.td_post_bucket![i]}`; }
      });
      gate[g] = ck.ok(pre === 0 && post === 0, `${g}: TD pre/post bucket == HU .bin on ${gv.colex.length} hands`, pre || post ? `${pre} pre / ${post} post mismatches, e.g. ${ex}` : undefined);
      // class counts agree too (necessary, not sufficient)
      const td = rangesJson<{ pre_classes: unknown[]; post_classes: unknown[] }>(`tdwalk_${g}_cash_100bb.json`);
      ck.eq([td.pre_classes.length, td.post_classes.length], [gv.display_classes.length, gv.num_post], `${g}: tdwalk class counts match the Rust game (${gv.display_classes.length} pre / ${gv.num_post} post)`);
    }
  }
  ck.info('TD real-card gate', `deuce ${gate.deuce ? 'open' : 'closed'} · a5 ${gate.a5 ? 'open' : 'closed'} · badugi class-level (permanent)`);
  syncGenerated(ck, TD_GATE_PATH, stableJson(gate), opts);
  return ck;
}

if (isMain(import.meta.url)) await main('verify-td', run);
