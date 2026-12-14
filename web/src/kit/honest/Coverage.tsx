// Coverage at a glance (Home, Library › Catalog): family × game → depths per format (full-tree depths highlighted),
// seats for multiway, from the live catalogs. Lives in @kit/honest (a scope disclosure) so the static Home route does not pull the
// whole reports kit. Below 600 px the table stacks into one block per game with a labelled
// line per family (games a family lacks are omitted there), so nothing is clipped at 390 px. Owner: WP7.
import type { Family, Fmt, GameSlug } from '@contracts';
import { useCatalog, useRouter } from '@app';
import { FAMILIES, FAMILY_LABEL, FMT_LABEL, GAMES, familySupports, gameLabel, solutionKey } from '@domain';
import { Skeleton } from '@ds';
import s from './Coverage.module.css';

export interface CoverageCell { fmts: { fmt: Fmt; depths: number[]; full: number[] }[]; seats: number[] }

export function coverageOf(cat: ReturnType<typeof useCatalog>, f: Family, g: GameSlug): CoverageCell | null {
  if (!cat.loaded(f) || !familySupports(f, g)) return null;
  const seats = f === 'mw' ? cat.seats(g) : [];
  const fmts = (['cash', 'mtt'] as const).map((fmt) => {
    const depths = new Set<number>();
    if (f === 'mw') for (const n of seats) for (const d of cat.depths(f, g, fmt, n)) depths.add(d);
    else for (const d of cat.depths(f, g, fmt)) depths.add(d);
    const sorted = [...depths].sort((a, b) => a - b);
    const full = f === 'hu' ? sorted.filter((d) => cat.has({ family: 'hu', game: g, fmt, depth: d, src: 'full' })) : [];
    return { fmt, depths: sorted, full };
  }).filter((x) => x.depths.length > 0);
  return fmts.length ? { fmts, seats } : null;
}

export function CoverageTable({ families = FAMILIES, compact }: { families?: readonly Family[]; compact?: boolean }) {
  const cat = useCatalog([...families]);
  const { href } = useRouter();
  const anyLoaded = families.some((f) => cat.loaded(f));
  if (!anyLoaded) return <Skeleton shape="table" rows={6} cols={5} />;
  return (
    <div className={s.wrap} data-test="coverage-table">
      <table className={s.table}>
        <caption className={s.sr}>Solution coverage by family and game</caption>
        <thead>
          <tr>
            <th scope="col" className={s.sticky}>Game</th>
            {families.map((f) => <th key={f} scope="col">{FAMILY_LABEL[f]}</th>)}
          </tr>
        </thead>
        <tbody>
          {GAMES.map((g) => (
            <tr key={g.slug}>
              <th scope="row" className={s.sticky}>{gameLabel(g.slug)}{g.tag ? <span className={s.tag}>{g.tag}</span> : null}</th>
              {families.map((f) => {
                const c = coverageOf(cat, f, g.slug);
                if (!cat.loaded(f)) return <td key={f} data-label={FAMILY_LABEL[f]}><span className={s.dim}>…</span></td>;
                if (!c) return <td key={f} data-label={FAMILY_LABEL[f]} data-empty=""><span className={s.dim}>—</span></td>;
                return (
                  <td key={f} data-label={FAMILY_LABEL[f]}>
                    <div className={s.cell}>
                      {c.fmts.map((x) => (
                        <div key={x.fmt} className={s.fmtRow}>
                          <span className={s.fmt}>{FMT_LABEL[x.fmt]}</span>
                          {compact ? (
                            <span className={s.range}>{x.depths[0]}–{x.depths[x.depths.length - 1]}bb{x.full.length ? <span className={s.fullMark} title={`Full-hand tree at ${x.full.join(', ')}bb`}> · full {x.full[0]}–{x.full[x.full.length - 1]}</span> : null}</span>
                          ) : (
                            <span className={s.depths}>
                              {x.depths.map((d) => {
                                const full = x.full.includes(d);
                                const sol = f === 'hu' ? { family: f, game: g.slug, fmt: x.fmt, depth: d, src: full ? 'full' as const : 'pre' as const } : { family: f, game: g.slug, fmt: x.fmt, depth: d, ...(f === 'mw' ? { seats: c.seats.find((n) => cat.depths(f, g.slug, x.fmt, n).includes(d)) ?? c.seats[0] } : {}) };
                                return <a key={d} href={href({ area: 'reports', kind: f === 'mw' ? 'positions' : f === 'td' ? 'streets' : f === 'rc' ? 'depth' : full ? 'pots' : 'depth', params: { a: solutionKey(sol) } })} className={`${s.depth} ${full ? s.full : ''}`} title={full ? `${d}bb: full-hand tree` : `${d}bb`}>{d}</a>;
                              })}
                            </span>
                          )}
                        </div>
                      ))}
                      {c.seats.length > 0 && <span className={s.seats}>{c.seats.map((n) => `${n}-max`).join(' · ')}</span>}
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
