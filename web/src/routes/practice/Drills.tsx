// Drills library `#/practice/drills`: built-in presets (for the current game) and the user's drills.
import { useMemo } from 'react';
import { useMemory, useRouter } from '@app';
import { mistakesDeck } from '@data';
import { gameLabel } from '@domain';
import { Button, IconButton } from '@ds';
import { DrillRow } from './DrillList.tsx';
import { PRESETS, presetDrill } from './presets.ts';
import { useDrills, useSessions } from './shared.ts';
import s from './practice.module.css';

export default function Drills() {
  const { navigate } = useRouter();
  const { memory } = useMemory();
  const drills = useDrills();
  const { sessions } = useSessions(500);
  const presets = useMemo(() => PRESETS.map((p) => ({ p, d: presetDrill(p.id, memory.game) })).filter((x) => x.d), [memory.game]);
  return (
    <div className={s.page}>
      <header className={s.homeTop}>
        <IconButton icon="chevron-left" size="sm" label="Practice home" onClick={() => navigate({ area: 'practice', page: 'home' })} />
        <h1 className={s.h1}>Drills</h1>
        <span className={s.spacer} />
        <Button icon="plus" variant="primary" onClick={() => navigate({ area: 'practice', page: 'drill-new' })}>New drill</Button>
      </header>
      <section className={s.section} aria-labelledby="mine-h">
        <div className={s.sectionHead}><h2 id="mine-h" className={s.h2}>My drills</h2></div>
        <ul className={s.drillList}>
          <DrillRow drill={mistakesDeck()} sessions={sessions} refOf="mistakes" />
          {drills.map((d) => <DrillRow key={d.id} drill={d} sessions={sessions} />)}
        </ul>
      </section>
      <section className={s.section} aria-labelledby="presets-h">
        <div className={s.sectionHead}><h2 id="presets-h" className={s.h2}>Built-in presets</h2><span className={s.dim}>{gameLabel(memory.game)} where the format supports it</span></div>
        <ul className={s.drillList}>
          {presets.map(({ p, d }) => d && <DrillRow key={p.id} drill={d} sessions={sessions} refOf={`preset:${p.id}@${d.sol.game}`} />)}
        </ul>
      </section>
    </div>
  );
}
