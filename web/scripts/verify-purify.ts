// verify-purify (SPEC §7.2, §5.2, D9): purification gating.
// - Multiway tree rows are never purified, which is a no-op today: no visited tree cell lies in (0, 0.001) in any of the
//   223 sixmax files (rows of `unvisited` fallback classes are excluded).
// - Certified files (HU RangeFiles and full trees carry `purified_exploitability_mbb`) are rendered as stored:
//   `data/purify.ts#isLegacy` is false for every one of them and true for every legacy file (td / tdwalk / sixmax).
// - Purifying a legacy tree (tdwalk) with the app's `purifyArr` zeroes every cell below the threshold and every on-row
//   sums to 1 (every surviving cell was ≥ the threshold before renormalizing); certified rows are unchanged by construction (never passed through).
import { readdirSync } from 'node:fs';
import { Checker, RANGES, isMain, main, rangesJson, type RunOpts } from './lib/harness.ts';
import * as purify from '../src/data/purify.ts';

interface Certified { purified_exploitability_mbb?: number | null }

export function run(_opts: RunOpts): Checker {
  void _opts;
  const ck = new Checker('verify-purify');
  const files = readdirSync(RANGES).sort();
  // 1. multiway trees
  let cells = 0;
  let tiny = 0;
  let ex = '';
  for (const f of files.filter((x) => /^sixmax_.*bb\.json$/.test(x))) {
    const d = rangesJson<{ tree: Record<string, { strategy: number[][]; unvisited?: number[] }> }>(f);
    for (const [id, n] of Object.entries(d.tree)) {
      const skip = new Set(n.unvisited ?? []);
      n.strategy.forEach((row, ci) => {
        if (skip.has(ci)) return;
        for (const v of row) { cells++; if (v > 0 && v < 0.001) { tiny++; ex ||= `${f} node ${id} class ${ci}: ${v}`; } }
      });
    }
  }
  ck.eq(tiny, 0, `multiway trees: no visited cell in (0, 0.001) (${cells.toLocaleString('en-US')} cells)`);
  if (tiny) ck.info('first offending cell', ex);

  // 2. certificate presence decides the gate
  const certifiedRe = /^((a5_|high_|badeucy_|badacey_|archie_)?(cash|mtt)_\d+bb|fullhand_(?!manifest).*)\.json$/;
  const legacyRe = /^(td_(?!manifest).*|tdwalk_.*|sixmax_(?!manifest).*)\.json$/;
  let certified = 0;
  let missingCert: string[] = [];
  let legacy = 0;
  let certInLegacy: string[] = [];
  for (const f of files) {
    if (certifiedRe.test(f)) {
      certified++;
      const d = rangesJson<Certified>(f);
      if (d.purified_exploitability_mbb == null) missingCert.push(f);
    } else if (legacyRe.test(f)) {
      legacy++;
      const d = rangesJson<Certified>(f);
      if (d.purified_exploitability_mbb != null) certInLegacy.push(f);
    }
  }
  missingCert = missingCert.slice(0, 5);
  certInLegacy = certInLegacy.slice(0, 5);
  ck.eq(missingCert, [], `every HU RangeFile and full tree is certified (${certified} files)`);
  ck.eq(certInLegacy, [], `td / tdwalk / sixmax files carry no purified certificate (${legacy} legacy files, purified client-side)`);
  ck.guard('data/purify.ts gating', () => {
    ck.eq(purify.PURIFY_THRESHOLD, 0.001, 'PURIFY_THRESHOLD = 0.001 (crates/deuce-cli export.rs)');
    const sample = files.filter((f) => certifiedRe.test(f) || legacyRe.test(f));
    const wrong = sample.filter((f) => purify.isLegacy(rangesJson<Certified>(f)) !== legacyRe.test(f));
    ck.eq(wrong.slice(0, 5), [], 'isLegacy is false for certified files and true for legacy files');
    const tw = rangesJson<{ nodes: Record<string, { strategy?: number[][] }> }>('tdwalk_deuce_cash_100bb.json');
    let touched = 0;
    let bad = 0;
    for (const n of Object.values(tw.nodes)) for (const row of n.strategy ?? []) {
      if (!row.some((v) => v >= purify.PURIFY_THRESHOLD)) continue; // an off row (every cell below the threshold) is left as is
      const p = purify.purifyArr(row);
      if (p.some((v, i) => v !== row[i])) touched++;
      const sum = p.reduce((s, v) => s + v, 0);
      if (p.some((v, i) => v > 0 && row[i] < purify.PURIFY_THRESHOLD) || Math.abs(sum - 1) > 1e-9) bad++;
    }
    ck.eq(bad, 0, `tdwalk deuce cash 100: purified on-rows are clean and normalized (${touched} rows changed)`);
  });
  return ck;
}

if (isMain(import.meta.url)) await main('verify-purify', run);
