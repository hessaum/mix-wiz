// verify-layouts (SPEC §7.2, §2.3.2, D14): every per-game class layout (`domain/classLayout.ts`) fits every shipped
// file's rows — HU RangeFile `classes[]`, full-hand `pre_classes[]` / `post_classes[]`, rc `classes[]`, TD walk
// `pre_classes[]` / `post_classes[]`, multiway `classes[]` — so no game that declares a layout falls back to the ladder.
// Games without a layout in a space (no 2-D structure, e.g. Badugi pre) must get the ladder.
import { readdirSync } from 'node:fs';
import { Checker, RANGES, isMain, main, rangesJson, type RunOpts } from './lib/harness.ts';
import * as layouts from '../src/domain/classLayout.ts';
import type { GameSlug } from '../src/contracts/ids.ts';

type Slugs = { slug: string }[] | string[];
const keysOf = (c: Slugs): string[] => (c as (string | { slug: string })[]).map((x) => (typeof x === 'string' ? x : x.slug));
const PREFIX_GAME: Record<string, GameSlug> = { '': 'deuce', a5_: 'a5', high_: 'high', badeucy_: 'badeucy', badacey_: 'badacey', archie_: 'archie' };

interface Rows { file: string; game: GameSlug; space: 'pre' | 'post'; keys: string[] }

export function collectRows(): Rows[] {
  const out: Rows[] = [];
  for (const f of readdirSync(RANGES).sort()) {
    let m: RegExpExecArray | null;
    if ((m = /^(a5_|high_|badeucy_|badacey_|archie_)?(cash|mtt)_\d+bb\.json$/.exec(f))) {
      out.push({ file: f, game: PREFIX_GAME[m[1] ?? ''], space: 'pre', keys: keysOf(rangesJson<{ classes: Slugs }>(f).classes) });
    } else if ((m = /^(fullhand|tdwalk)_([a-z0-9]+)_/.exec(f))) {
      const d = rangesJson<{ pre_classes: Slugs; post_classes: Slugs }>(f);
      out.push({ file: f, game: m[2] as GameSlug, space: 'pre', keys: keysOf(d.pre_classes) });
      out.push({ file: f, game: m[2] as GameSlug, space: 'post', keys: keysOf(d.post_classes) });
    } else if ((m = /^humc_([a-z0-9]+)_(cash|mtt)/.exec(f))) {
      out.push({ file: f, game: m[1] as GameSlug, space: 'pre', keys: keysOf(rangesJson<{ classes: Slugs }>(f).classes) });
    } else if ((m = /^sixmax_([a-z0-9]+)_\dmax/.exec(f))) {
      out.push({ file: f, game: m[1] as GameSlug, space: 'pre', keys: keysOf(rangesJson<{ classes: Slugs }>(f).classes) });
    }
  }
  return out;
}

export function run(_opts: RunOpts): Checker {
  void _opts;
  const ck = new Checker('verify-layouts');
  const rows = collectRows();
  ck.info('row sets', `${rows.length} (files × spaces)`);
  ck.guard('domain/classLayout.ts fits every file', () => {
    const fails: string[] = [];
    const seen = new Map<string, number>();
    for (const r of rows) {
      const want = layouts.hasGridLayout(r.game, r.space) ? 'grid' : 'ladder';
      const got = layouts.classLayoutFor(r.game, r.space, r.keys, { warn: false });
      const k = `${r.game} ${r.space} → ${want}`;
      seen.set(k, (seen.get(k) ?? 0) + 1);
      if (got.kind !== want) fails.push(`${r.file} ${r.space}: ${got.kind} (expected ${want})`);
      else if (want === 'grid') {
        const cells = got.cells.filter((c): c is string => c !== null).sort();
        if (JSON.stringify(cells) !== JSON.stringify([...r.keys].sort())) fails.push(`${r.file} ${r.space}: cells ≠ rows`);
        if (got.cells.length !== got.rows * got.cols) fails.push(`${r.file} ${r.space}: ${got.cells.length} cells for ${got.rows}×${got.cols}`);
      } else if (got.cells.length !== r.keys.length) fails.push(`${r.file} ${r.space}: ladder drops rows`);
    }
    ck.eq(fails.slice(0, 8), [], `every layout fits its rows (${rows.length} row sets)`);
    ck.info('coverage', [...seen].map(([k, n]) => `${k} ×${n}`).join(' · '));
    // the games with a 2-D structure must have one (D14)
    for (const g of ['deuce', 'a5', 'high', 'badeucy', 'badacey', 'archie'] as GameSlug[]) ck.ok(layouts.hasGridLayout(g, 'pre'), `${g}: pre classes have a 2-D layout`);
    for (const g of ['deuce', 'a5', 'high', 'badeucy', 'badacey', 'archie'] as GameSlug[]) ck.ok(layouts.hasGridLayout(g, 'post'), `${g}: post tiers have a 2-D layout`);
  });
  return ck;
}

if (isMain(import.meta.url)) await main('verify-layouts', run);
