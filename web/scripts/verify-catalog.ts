// verify-catalog (SPEC §7.2, §0.3): manifests vs files on disk.
// - every manifest entry has its file (HU RangeFiles per game manifest, fullhand / humc / td + tdwalk / sixmax spots);
// - no orphan solution file (every solution file on disk is listed by a manifest), and every companion file exists
//   (card models, equity research, class examples, `.bin` tables, open sizing);
// - coverage counts: 72 HU RangeFiles, 42 full trees, 72 rc, 36 td (+ 36 tdwalk), 223 mw;
// - cross-checks the app catalog builders (`data/catalog.ts`) when implemented: entry counts per family, every entry's
//   file present;
// - writes `src/data/generated/sizes.json` (uncompressed bytes per file under public/ranges; loaders use it for progress)
//   and `src/data/generated/certs.json` (certificate fields per solution file; the Solution Picker's Certificate column)
//   and `src/data/generated/caps.json` (limp / post-draw / BvB post-draw / open-jam flags per solution file, from the files
//   themselves via data/fileCaps.ts; the catalog caps: picker glyphs, Omnibox limp spots, Depth badge, Quality notes).
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Checker, RANGES, SRC, existsSync, isMain, main, rangesJson, syncGenerated, type RunOpts } from './lib/harness.ts';
import * as catalog from '../src/data/catalog.ts';
import { capsOf, capsToFlags } from '../src/data/fileCaps.ts';

export const SIZES_PATH = join(SRC, 'data', 'generated', 'sizes.json');
export const CERTS_PATH = join(SRC, 'data', 'generated', 'certs.json');
export const CAPS_PATH = join(SRC, 'data', 'generated', 'caps.json');
/** Top-level certificate inputs of a solution file (data/certificates.ts reads only these for the headline numbers). */
const CERT_FIELDS = ['exploitability_mbb', 'purified_exploitability_mbb', 'iterations', 'opener_ev_bb', 'mc_br_bb', 'nash_gap_bb', 'abstract_exploit_mbb', 'cap', 'late_draws'] as const;
const CERT_FILE_RE = /^((a5_|high_|badeucy_|badacey_|archie_)?(cash|mtt)_\d+bb|fullhand_.*|humc_(?!manifest).*|td_(?!manifest).*|sixmax_(?!manifest).*)\.json$/;
const HU_GAMES: [string, string][] = [['deuce', ''], ['a5', 'a5_'], ['high', 'high_'], ['badeucy', 'badeucy_'], ['badacey', 'badacey_'], ['archie', 'archie_']];

interface HuManifest { cash_depths: number[]; mtt_depths: number[]; iterations: number; slug?: string; name?: string }

/** Same layout as the initial WP0b file: one `"file":bytes` per line, keys sorted. */
export function sizesJson(): string {
  const files = readdirSync(RANGES).filter((f) => statSync(join(RANGES, f)).isFile()).sort();
  return '{\n' + files.map((f) => `${JSON.stringify(f)}:${statSync(join(RANGES, f)).size}`).join(',\n') + '\n}\n';
}

/**
 * `"file":{certificate fields}` per primary solution file (td: the summary; tdwalk carries the same numbers), one per line,
 * keys sorted. The Solution Picker fills its Certificate column from it before a file has loaded (§2.2.1).
 */
export function certsJson(): string {
  const files = readdirSync(RANGES).filter((f) => CERT_FILE_RE.test(f)).sort();
  const lines = files.map((f) => {
    const d = rangesJson<Record<string, unknown>>(f);
    const o: Record<string, unknown> = {};
    for (const k of CERT_FIELDS) if (typeof d[k] === 'number' && Number.isFinite(d[k])) o[k] = d[k];
    return `${JSON.stringify(f)}:${JSON.stringify(o)}`;
  });
  return '{\n' + lines.join(',\n') + '\n}\n';
}

/** `"file":"flags"` per HU RangeFile / humc / fullhand / sixmax file (data/fileCaps.ts), one per line, keys sorted. */
export function capsJson(): string {
  const files = readdirSync(RANGES).filter((f) => CERT_FILE_RE.test(f) && !/^td_/.test(f)).sort();
  const lines: string[] = [];
  for (const f of files) {
    const c = capsOf(f, rangesJson<unknown>(f));
    if (c) lines.push(`${JSON.stringify(f)}:${JSON.stringify(capsToFlags(c))}`);
  }
  return '{\n' + lines.join(',\n') + '\n}\n';
}

export function run(opts: RunOpts): Checker {
  const ck = new Checker('verify-catalog');
  const onDisk = new Set(readdirSync(RANGES));
  const listed = new Set<string>();
  const need = (file: string, why: string) => {
    listed.add(file);
    if (!onDisk.has(file)) ck.fail(`${file} present`, why);
  };

  // HU RangeFiles
  const huManifests: Record<string, HuManifest> = {};
  let huCount = 0;
  for (const [game, prefix] of HU_GAMES) {
    const mf = game === 'deuce' ? 'manifest.json' : `${prefix}manifest.json`;
    need(mf, 'HU manifest');
    if (!onDisk.has(mf)) continue;
    const m = rangesJson<HuManifest>(mf);
    huManifests[game] = m;
    for (const d of m.cash_depths) { need(`${prefix}cash_${d}bb.json`, `${mf} cash ${d}`); huCount++; }
    for (const d of m.mtt_depths) { need(`${prefix}mtt_${d}bb.json`, `${mf} mtt ${d}`); huCount++; }
    for (const c of ['card_model.json', 'equity_research.json']) need(`${prefix}${c}`, `${game} companion`);
    need(`${game}_humc_pre.bin`, `${game} hand table`);
    need(`${game}_humc_post.bin`, `${game} hand table`);
  }
  ck.eq(huCount, 72, '72 HU RangeFiles (6 games × 12 depths)');
  for (const f of ['class_examples.json', 'class_examples_draws.json', 'open_sizing.json']) need(f, 'shared companion');

  const spots = (mf: string): string[] => { need(mf, 'manifest'); return onDisk.has(mf) ? rangesJson<{ spots: string[] }>(mf).spots : []; };
  const full = spots('fullhand_manifest.json');
  full.forEach((s) => need(`${s}.json`, 'fullhand_manifest'));
  ck.eq(full.length, 42, '42 full-hand trees');
  const rc = spots('humc_manifest.json');
  rc.forEach((s) => need(`${s}.json`, 'humc_manifest'));
  ck.eq(rc.length, 72, '72 real-card (rc) spots');
  const td = spots('td_manifest.json');
  td.forEach((s) => { need(`${s}.json`, 'td_manifest'); need(`${s.replace(/^td_/, 'tdwalk_')}.json`, 'td_manifest (walk)'); });
  ck.eq(td.length, 36, '36 TD spots (deuce / a5 / badugi × 12 depths), each with a summary and a walk');
  const mw = spots('sixmax_manifest.json');
  mw.forEach((s) => need(`sixmax_${s}.json`, 'sixmax_manifest'));
  ck.eq(mw.length, 223, '223 multiway spots');

  const solutionRe = /^((a5_|high_|badeucy_|badacey_|archie_)?(cash|mtt)_\d+bb|fullhand_.*|humc_(?!manifest).*|td_(?!manifest).*|tdwalk_.*|sixmax_(?!manifest).*)\.json$/;
  const orphans = [...onDisk].filter((f) => solutionRe.test(f) && !listed.has(f));
  ck.eq(orphans, [], 'no orphan solution files');
  const unknown = [...onDisk].filter((f) => !listed.has(f) && !solutionRe.test(f));
  ck.eq(unknown, [], 'every other file is a known companion');
  ck.info('files', `${onDisk.size} files under public/ranges`);

  ck.guard('data/catalog.ts builders agree with the manifests', () => {
    const hu = catalog.buildHuEntries(huManifests as never, full);
    const fullN = hu.filter((e) => e.sol.src === 'full').length;
    const preN = hu.filter((e) => e.sol.src === 'pre').length;
    ck.eq([preN, fullN], [72, 42], 'data/catalog.ts buildHuEntries: 72 pre + 42 full');
    ck.eq(catalog.buildRcEntries(rc).length, 72, 'data/catalog.ts buildRcEntries: 72');
    ck.eq(catalog.buildTdEntries(td).length, 36, 'data/catalog.ts buildTdEntries: 36');
    ck.eq(catalog.buildMwEntries(mw).length, 223, 'data/catalog.ts buildMwEntries: 223');
    const all = [...hu, ...catalog.buildRcEntries(rc), ...catalog.buildTdEntries(td), ...catalog.buildMwEntries(mw)];
    const missing = all.filter((e) => !existsSync(join(RANGES, e.file))).map((e) => e.file);
    ck.eq(missing.slice(0, 5), [], 'every catalog entry file exists');
    const comp = all.flatMap((e) => e.companions).filter((c) => !existsSync(join(RANGES, c)));
    ck.eq([...new Set(comp)].slice(0, 5), [], 'every catalog companion exists');
  });

  syncGenerated(ck, SIZES_PATH, sizesJson(), opts);
  syncGenerated(ck, CERTS_PATH, certsJson(), opts);
  const caps = capsJson();
  syncGenerated(ck, CAPS_PATH, caps, opts);
  {
    // what the files offer (info): HU limp / post-draw depths per format, rc limp, mw limp / BvB post-draw
    const idx = JSON.parse(caps) as Record<string, string>;
    const count = (re: RegExp, flag: string) => Object.entries(idx).filter(([f, v]) => re.test(f) && v.includes(flag)).length;
    const HU_RE = /^((a5|high|badeucy|badacey|archie)_)?(cash|mtt)_\d+bb\.json$/;
    ck.info('capabilities (from the files)', `HU limp ${count(HU_RE, 'l')}/72 · HU post-draw ${count(HU_RE, 'p')}/72 · HU open-jam ${count(HU_RE, 'j')} · rc limp ${count(/^humc_/, 'l')} · mw limp ${count(/^sixmax_/, 'l')} · mw BvB post-draw ${count(/^sixmax_/, 'b')}`);
  }
  return ck;
}

if (isMain(import.meta.url)) await main('verify-catalog', run);
