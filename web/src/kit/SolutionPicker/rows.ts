// Pure row model of the Solution Picker (SPEC §2.2.1). Relative imports only (node --test). Owner: WP2.
import type { CatalogApi, CatalogEntry } from '../../contracts/data.ts';
import type { Family, Fmt, GameSlug, HuSrc, SolutionId } from '../../contracts/ids.ts';
import type { Certificate } from '../../contracts/cert.ts';
import { solutionKey } from '../../domain/games.ts';

export interface PickerFacets { family: Family; game: GameSlug; fmt: Fmt; seats: number; src: HuSrc }

export interface PickerRow {
  key: string; sol: SolutionId; depth: number; source: string; caps: { glyph: string; title: string }[];
  iterations: number | null; cert: Certificate | null; bytes: number | null; note?: string;
  /** The catalog entry's data-driven capabilities (limp / post-draw / open-jam / sizes), for the preview copy. */
  entryCaps?: CatalogEntry['caps'];
}

/** Static size hints by family (§2.2.1): hu/pre 9 KB, rc 10 KB, td 8 KB, full 3.1–5.5 MB (entry hints win). */
const SIZE_HINT: Record<string, number> = { 'hu:pre': 9_000, rc: 10_000, td: 8_000, 'hu:full': 3_900_000 };
const ITER: Record<string, number> = { 'hu:pre': 60_000, 'hu:full': 200_000, mw: 20_000_000, rc: 30_000_000 };

export const SOURCE_LABEL: Record<HuSrc, string> = { full: 'Full hand', pre: 'Preflop + draw' };

export function capsOf(e: CatalogEntry): PickerRow['caps'] {
  const out: PickerRow['caps'] = [];
  const f = e.sol.family;
  if (f === 'hu' && e.sol.src === 'full') out.push({ glyph: 'F', title: 'Full-hand tree (pre-draw → draw → post-draw)' });
  if (e.caps.limp) out.push({ glyph: 'L', title: f === 'mw' ? 'Limp lines (SB complete)' : 'Limp lines' });
  if (e.caps.openJam) out.push({ glyph: 'J', title: 'Open-jam offered' });
  if (e.caps.postDraw) out.push({ glyph: 'PD', title: 'Post-draw betting modeled' });
  else if (e.caps.postDrawBvb) out.push({ glyph: 'PD', title: 'Post-draw betting in blind-vs-blind pots' });
  if (f === 'td') out.push({ glyph: '≡', title: 'Triple draw, fixed limit' });
  if (f === 'rc') out.push({ glyph: 'RC', title: 'Real cards (card removal, blocker tiers)' });
  if (f === 'mw') out.push({ glyph: 'ε', title: 'Per-seat best-response (real-game exploitability)' });
  return out;
}

/** First solution-scope certificate (the headline number), if a file of this key loaded in this session. */
export function headlineCert(certs: Certificate[] | undefined): Certificate | null {
  if (!certs?.length) return null;
  return certs.find((c) => c.scope === 'solution') ?? certs[0];
}

/**
 * Rows for the current facets: one per depth (hu: the chosen source when it exists at that depth, else the other). The
 * Certificate column prefers the certificates of a file loaded in this session (`seen`), else the generated index
 * (`indexed`, `data/generated/certs.json`), so solutions can be compared before opening them.
 */
export function pickerRows(cat: CatalogApi, f: PickerFacets, seen: Record<string, Certificate[] | undefined>, indexed?: (sol: SolutionId) => Certificate[] | null): PickerRow[] {
  const filter: Partial<SolutionId> = { game: f.game, fmt: f.fmt };
  if (f.family === 'mw') filter.seats = f.seats;
  const entries = cat.list(f.family, filter).filter((e) => e.sol.game === f.game && e.sol.fmt === f.fmt && (f.family !== 'mw' || e.sol.seats === f.seats));
  const byDepth = new Map<number, CatalogEntry[]>();
  for (const e of entries) { const l = byDepth.get(e.sol.depth) ?? []; l.push(e); byDepth.set(e.sol.depth, l); }
  const rows: PickerRow[] = [];
  for (const [depth, list] of byDepth) {
    let e = list[0];
    if (f.family === 'hu') {
      const want = list.find((x) => (x.sol.src ?? 'pre') === f.src);
      const pre = list.find((x) => (x.sol.src ?? 'pre') === 'pre');
      e = want ?? pre ?? list[0];
    }
    const sol: SolutionId = { ...e.sol };
    if (f.family === 'hu' && !sol.src) sol.src = 'pre';
    const key = solutionKey(sol);
    const famKey = f.family === 'hu' ? `hu:${sol.src}` : f.family;
    const row: PickerRow = {
      key, sol, depth,
      source: f.family === 'hu' ? SOURCE_LABEL[sol.src ?? 'pre'] : f.family === 'mw' ? `${sol.seats}-max tree` : f.family === 'rc' ? 'Real-card' : 'Summary + tree',
      caps: capsOf({ ...e, sol }),
      iterations: ITER[famKey] ?? null,
      cert: headlineCert(seen[key]) ?? headlineCert(indexed?.(sol) ?? undefined),
      bytes: e.bytesHint ?? SIZE_HINT[famKey] ?? null,
      entryCaps: e.caps,
    };
    if (f.family === 'hu' && sol.src === 'pre' && !e.caps.postDraw) row.note = 'no post-draw betting (checked down after the draw)';
    if (f.family === 'hu' && f.src === 'full' && sol.src === 'pre') row.note = row.note ? `${row.note} · no full tree` : 'no full tree at this depth';
    rows.push(row);
  }
  return rows;
}

export type SortKey = 'depth' | 'source' | 'iter' | 'cert' | 'size';

function certNum(c: Certificate | null): number {
  if (!c) return Infinity;
  const m = /-?\d+(?:[.,]\d+)?/.exec(c.value.replace(/,/g, ''));
  return m ? Number(m[0]) : Infinity;
}

export function sortRows(rows: PickerRow[], key: SortKey, dir: 'asc' | 'desc'): PickerRow[] {
  const sgn = dir === 'asc' ? 1 : -1;
  const val = (r: PickerRow): number | string => {
    switch (key) {
      case 'depth': return r.depth;
      case 'source': return r.source;
      case 'iter': return r.iterations ?? -1;
      case 'cert': return certNum(r.cert);
      case 'size': return r.bytes ?? -1;
    }
  };
  return [...rows].sort((a, b) => {
    const x = val(a); const y = val(b);
    const c = typeof x === 'string' ? x.localeCompare(String(y)) : x - (y as number);
    return c !== 0 ? c * sgn : (b.depth - a.depth);
  });
}
