// Kept cores (SPEC §2.5.7): `class_examples_draws[game][class][k]` rendered rank-only ("8-5-3-2 +x") under each draw
// count, with the caveat that these are solver-grouped worst-playable enumerations, not card-exact strategy.
import { useState } from 'react';
import type { GameSlug } from '@contracts';
import { EstimateTag } from '@kit/honest';
import { AsyncFrame, Caption, Section } from './parts/index.tsx';
import { drawLong, drawVar } from './logic/draws.ts';
import { coresOf } from './logic/keptCores.ts';
import { useAsync, useDrawSource } from './source.tsx';
import s from './KeptCores.module.css';

export interface KeptCoresProps {
  game: GameSlug; rowKey: string;
  /** Draw count to emphasise (the selected action or the class's most frequent draw); −1 = none. */
  k: number;
  /** Class label for the heading (defaults to the row key). */
  label?: string;
}

const SHOW = 8;

export function KeptCores({ game, rowKey, k, label }: KeptCoresProps) {
  const source = useDrawSource();
  const res = useAsync(`ced:${game}`, () => source.classExampleDraws());
  const [open, setOpen] = useState<Record<string, boolean>>({});
  if (game === 'badugi') {
    return (
      <Section title="Kept cores">
        <Caption>Class-level only: no 4-card hand classifier or examples ship with the data for Badugi.</Caption>
      </Section>
    );
  }
  return (
    <Section title="Kept cores" sub={label ?? rowKey} tags={<EstimateTag kind="examples" detail="Solver groupings; some look counter-intuitive" />} testId="kept-cores">
      <AsyncFrame res={res} rows={3} errorTitle="Examples unavailable">
        {(all) => {
          const byK = all[game]?.[rowKey] ?? {};
          const groups = ['0', '1', '2', '3']
            .map((key) => ({ k: Number(key), hands: byK[key] ?? [] }))
            .filter((g) => g.hands.length > 0);
          if (!groups.length) return <p className={s.empty}>No example holdings ship for this class.</p>;
          // The groupings are position-agnostic: say so up front when none of them matches this node's main draw.
          const mismatch = k >= 0 && !groups.some((g) => g.k === k);
          return (
            <>
            {mismatch && (
              <p className={s.caveat} data-test="kept-cores-mismatch">
                Position-agnostic groupings: they list no {drawLong(k)} holdings for this class, so they may contradict this node, where the solver mostly plays {drawLong(k)}.
              </p>
            )}
            <div className={s.groups}>
              {groups.map((g) => {
                const cores = coresOf(game, g.hands, g.k);
                const isOpen = !!open[g.k];
                const shown = isOpen ? cores : cores.slice(0, SHOW);
                return (
                  <div key={g.k} className={s.group} data-active={g.k === k ? '' : undefined} style={{ ['--g-color' as string]: drawVar(g.k) }}>
                    <div className={s.gHead}>
                      <span className={s.gTitle}>{drawLong(g.k)}</span>
                      <span className={s.gCount}>{g.hands.length} ex · {cores.length} cores</span>
                    </div>
                    <div className={s.list}>
                      {shown.map((c) => (
                        <span key={c.label} className={s.core} title={`e.g. ${c.example}`}>
                          {c.label}{c.count > 1 && <span className={s.mult}>×{c.count}</span>}
                        </span>
                      ))}
                    </div>
                    {cores.length > SHOW && (
                      <button type="button" className={s.more} onClick={() => setOpen({ ...open, [g.k]: !isOpen })} aria-expanded={isOpen}>
                        {isOpen ? 'Show fewer' : `Show all ${cores.length}`}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            </>
          );
        }}
      </AsyncFrame>
      <Caption>Solver-grouped examples (worst-playable enumerations); position-agnostic; not card-exact strategy. Cores read the 5 − k cards a player keeps (pairs and the worst ranks are thrown first).</Caption>
    </Section>
  );
}
