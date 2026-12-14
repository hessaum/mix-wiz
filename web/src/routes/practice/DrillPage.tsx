// Drill page `#/practice/drills/<id>` (SPEC §2.9.1b): summary (solution, start, hero seats, modes, grading badge,
// eligible-node count), score and freq-diff sparklines, the drill's sessions, [Play] [Edit] [Duplicate] [Export].
// Built-in presets are read-only ([Duplicate to edit]).
import { useEffect, useState } from 'react';
import type { Route } from '@contracts';
import { useMemory, useRouter, useToast } from '@app';
import { encodeDrill, saveDrill } from '@data';
import { sessionKpis } from '@domain';
import { Button, EmptyState, IconButton, SparkLine } from '@ds';
import { resolveDrillRef } from './presets.ts';
import { SessionRows } from './Sessions.tsx';
import { loadEngineEnv } from './engine/services.ts';
import { scanEligible } from './engine/sim.ts';
import { solOf } from './engine/session.ts';
import { duplicateDrill, gradingBadge, MODE_TEXT, sessionsOf, solText, startText, useSessions } from './shared.ts';
import s from './practice.module.css';

export default function DrillPage() {
  const { route, navigate } = useRouter();
  const { memory } = useMemory();
  const toast = useToast();
  const r = route as Extract<Route, { area: 'practice' }>;
  const ref = r.drillId ?? '';
  const drill = resolveDrillRef(ref, memory.game);
  const { sessions } = useSessions(500);
  const [scanned, setScanned] = useState<{ ref: string; text: string } | null>(null);

  useEffect(() => {
    if (!drill || drill.start.kind === 'spots') return;
    let live = true;
    loadEngineEnv(solOf(drill, drill.sol.depths[0])).then((env) => {
      const sc = scanEligible(env, drill);
      if (live) setScanned({ ref, text: `${sc.eligible.toLocaleString('en')} eligible nodes` });
    }, () => { if (live) setScanned({ ref, text: 'solution not loaded' }); });
    return () => { live = false; };
  }, [ref]); // eslint-disable-line react-hooks/exhaustive-deps
  const eligible = !drill ? '–' : drill.start.kind === 'spots' ? `${drill.start.spots.length} spots` : scanned?.ref === ref ? scanned.text : 'counting…';

  if (!drill) return <div className={s.page}><EmptyState icon="warn" title="Drill not found" body={`No drill "${ref}".`} action={{ label: 'All drills', run: () => navigate({ area: 'practice', page: 'drills' }) }} /></div>;
  const mine = sessionsOf(drill, sessions);
  const ks = mine.map(sessionKpis);
  const badge = gradingBadge(drill);
  const readOnly = !!drill.builtIn;
  return (
    <div className={s.page}>
      <header className={s.homeTop}>
        <IconButton icon="chevron-left" size="sm" label="Drills" onClick={() => navigate({ area: 'practice', page: 'drills' })} />
        <h1 className={s.h1}>{drill.name}</h1>
        <span className={s.badge} data-kind={badge.kind}>{badge.text}</span>
        {readOnly && <span className={s.dim}>built-in · read-only</span>}
        <span className={s.spacer} />
        <Button variant="primary" icon="play" onClick={() => navigate({ area: 'practice', page: 'play', drill: ref })}>Play</Button>
        {readOnly
          ? <Button onClick={() => { const c = duplicateDrill(drill); saveDrill(c); navigate({ area: 'practice', page: 'drill-edit', drillId: c.id }); }}>Duplicate to edit</Button>
          : <>
              <Button onClick={() => navigate({ area: 'practice', page: 'drill-edit', drillId: ref })}>Edit</Button>
              <Button onClick={() => { const c = duplicateDrill(drill); saveDrill(c); navigate({ area: 'practice', page: 'drill', drillId: c.id }); }}>Duplicate</Button>
            </>}
        <Button icon="copy" onClick={() => navigator.clipboard?.writeText(encodeDrill(drill)).then(() => toast.show({ kind: 'success', title: 'Drill copied (base64url)' }), () => toast.show({ kind: 'error', title: 'Copy failed' }))}>Export</Button>
      </header>
      {drill.description && <p className={s.dim}>{drill.description}</p>}
      <dl className={s.summaryDl}>
        <dt>Solution</dt><dd>{solText(drill)}</dd>
        <dt>Start</dt><dd>{startText(drill)}</dd>
        <dt>Hero seats</dt><dd>{drill.hero.seats.join(', ') || 'any'}{drill.hero.alternate ? ' · alternating' : ''}</dd>
        <dt>Mode</dt><dd>{MODE_TEXT[drill.mode.game]} · {drill.mode.difficulty} · draw input {drill.mode.drawInput} · input {drill.mode.input} · RNG {drill.mode.rng}</dd>
        <dt>Hands</dt><dd>{drill.hands.classes.length ? drill.hands.classes.join(', ') : 'all classes'}{drill.hands.closeOnly ? ' · only close' : ''}{drill.hands.mixedOnly ? ' · only mixed' : ''}</dd>
        <dt>Eligible</dt><dd>{eligible}</dd>
      </dl>
      <section className={s.section}>
        <div className={s.sectionHead}><h2 className={s.h2}>Progress</h2></div>
        <div className={s.sparkRow}>
          <span>Score</span><SparkLine points={ks.map((k) => k.score ?? 0)} width={180} height={28} />
          <span>Freq diff</span><SparkLine points={ks.map((k) => (k.avgFreqDiff ?? 0) * 100)} width={180} height={28} color="var(--warn)" />
        </div>
      </section>
      <section className={s.section}>
        <div className={s.sectionHead}><h2 className={s.h2}>Sessions</h2></div>
        <SessionRows sessions={[...mine].reverse()} />
      </section>
    </div>
  );
}
