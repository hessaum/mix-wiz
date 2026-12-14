// Compact solution chooser for report headers (`a=` / `b=`): family · game · format · seats · depth · source, every
// option from the catalogs (unavailable combinations are snapped by `resolveSolution`, never offered blind). Owner: WP7.
import { useMemo } from 'react';
import type { Family, Fmt, GameSlug, SolutionId } from '@contracts';
import { useCatalog } from '@app';
import { resolveSolution } from '@data';
import { FAMILY_LABEL, FMT_LABEL, defaultHuSrc, familyGames, gameLabel } from '@domain';
import { Segmented, Select } from '@ds';
import { attempt } from './lib/line.ts';
import s from './Report.module.css';

const DEFAULTS: Record<Family, SolutionId> = {
  hu: { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' },
  mw: { family: 'mw', game: 'deuce', fmt: 'cash', depth: 100, seats: 6 },
  rc: { family: 'rc', game: 'deuce', fmt: 'cash', depth: 100 },
  td: { family: 'td', game: 'deuce', fmt: 'cash', depth: 100 },
};

const ALL_FAMILIES: readonly Family[] = ['hu', 'mw', 'rc', 'td'];

export function SolutionSelect({ value, families, onChange, label = 'Solution', testId, familyReason }: {
  value: SolutionId | null; families: readonly Family[]; onChange(sol: SolutionId): void; label?: string; testId?: string;
  /** Second line of the disabled family options (default: which families this picker covers). */
  familyReason?: string;
}) {
  const cat = useCatalog(families as Family[]);
  const sol = value ?? DEFAULTS[families[0]];
  const fam = sol.family;
  const loaded = cat.loaded(fam);
  const games = useMemo(() => (loaded ? cat.games(fam) : familyGames(fam)), [cat, fam, loaded]);
  const fmts: Fmt[] = loaded ? cat.fmts(fam, sol.game, sol.seats) : ['cash', 'mtt'];
  const depths = loaded ? cat.depths(fam, sol.game, sol.fmt, sol.seats) : [sol.depth];
  const seats = fam === 'mw' && loaded ? cat.seats(sol.game) : sol.seats ? [sol.seats] : [];
  const hasFull = fam === 'hu' && (loaded ? cat.has({ ...sol, src: 'full' }) : defaultHuSrc(sol.game, sol.fmt, sol.depth) === 'full');

  const commit = (wanted: SolutionId) => {
    onChange(attempt(() => resolveSolution(cat, wanted).sol, () => wanted));
  };
  const setFamily = (f: Family) => {
    const g = familyGames(f).includes(sol.game) ? sol.game : 'deuce';
    commit({ ...DEFAULTS[f], game: g, fmt: sol.fmt, depth: sol.depth, ...(f === 'hu' ? { src: defaultHuSrc(g, sol.fmt, sol.depth) } : {}) });
  };
  const depthOpts = (depths.length ? depths : [sol.depth]).slice().sort((a, b) => a - b).map((d) => ({ value: String(d), label: `${d}bb` }));

  return (
    <div className={s.inlineRow} role="group" aria-label={label} data-test={testId}>
      {/* always shown, so the row has the same controls on every report; families the report does not cover stay
          visible but disabled, with the reason as the option's second line */}
      <Select ariaLabel={`${label}: family`} value={fam}
        options={ALL_FAMILIES.map((f) => ({ value: f, label: FAMILY_LABEL[f], disabled: !families.includes(f), reason: families.includes(f) ? undefined : familyReason ?? `Not available here: ${families.map((x) => FAMILY_LABEL[x]).join(', ')} only` }))}
        onChange={(f) => setFamily(f as Family)} />
      <Select ariaLabel={`${label}: game`} value={sol.game} options={games.map((g) => ({ value: g, label: gameLabel(g) }))} onChange={(g) => commit({ ...sol, game: g as GameSlug })} />
      {fam === 'mw' && seats.length > 0 && (
        <Select ariaLabel={`${label}: seats`} value={String(sol.seats ?? 6)} options={seats.map((n) => ({ value: String(n), label: `${n}-max` }))} onChange={(n) => commit({ ...sol, seats: Number(n) })} />
      )}
      <Segmented size="sm" ariaLabel={`${label}: format`} value={sol.fmt}
        options={(['cash', 'mtt'] as const).map((f) => ({ value: f, label: FMT_LABEL[f], disabled: !fmts.includes(f), reason: fmts.includes(f) ? undefined : `${gameLabel(sol.game)} ${FAMILY_LABEL[fam]}: no ${FMT_LABEL[f]} solutions` }))}
        onChange={(f) => commit({ ...sol, fmt: f })} />
      <Select ariaLabel={`${label}: depth`} value={String(sol.depth)} options={depthOpts} onChange={(d) => commit({ ...sol, depth: Number(d) })} />
      {fam === 'hu' && (
        <Segmented size="sm" ariaLabel={`${label}: source`} value={sol.src ?? 'pre'}
          options={[
            { value: 'full', label: 'Full hand', disabled: !hasFull, reason: 'Full-hand tree exists only at Cash 50–200, MTT 50–100' },
            { value: 'pre', label: 'Preflop + draw' },
          ]}
          onChange={(v) => commit({ ...sol, src: v })} />
      )}
    </div>
  );
}
