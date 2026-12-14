// Drill rows (Practice home "My drills" and the Drills library): name, summary, last score + sparkline, hands,
// [Play] [Edit] [⋯ Duplicate / Export / Delete]. Built-ins open read-only ([Duplicate to edit]).
import { useMemo, useState } from 'react';
import type { Drill, SessionRecord } from '@contracts';
import { useRouter, useToast } from '@app';
import { deleteDrill, encodeDrill, saveDrill } from '@data';
import { fmtMinus, sessionKpis } from '@domain';
import { Button, IconButton, Popover, SparkLine } from '@ds';
import { drillSummary, duplicateDrill, sessionsOf, startText } from './shared.ts';
import { plural } from '@kit/practice';
import s from './practice.module.css';

function RowMenu({ drill }: { drill: Drill }) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLSpanElement | null>(null);
  const toast = useToast();
  const { navigate } = useRouter();
  const user = !drill.builtIn && drill.id !== 'mistakes';
  return (
    <span ref={setAnchor}>
      <IconButton icon="more" size="sm" label={`More actions for ${drill.name}`} onClick={() => setOpen((o) => !o)} />
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} placement="bottom-start">
        <div className={s.menu} role="menu">
          <button role="menuitem" type="button" onClick={() => { const c = duplicateDrill(drill); saveDrill(c); setOpen(false); navigate({ area: 'practice', page: 'drill-edit', drillId: c.id }); }}>Duplicate</button>
          <button role="menuitem" type="button" onClick={() => {
            const code = encodeDrill(drill);
            navigator.clipboard?.writeText(code).then(() => toast.show({ kind: 'success', title: 'Drill copied (base64url)' }), () => toast.show({ kind: 'error', title: 'Copy failed' }));
            setOpen(false);
          }}>Export (base64url)</button>
          {user && (
            <button role="menuitem" type="button" onClick={() => {
              deleteDrill(drill.id);
              setOpen(false);
              toast.show({ kind: 'info', title: `Deleted ${drill.name}`, action: { label: 'Undo', run: () => saveDrill(drill) } });
            }}>Delete</button>
          )}
        </div>
      </Popover>
    </span>
  );
}

export function DrillRow({ drill, sessions, refOf }: { drill: Drill; sessions: SessionRecord[]; refOf?: string }) {
  const { navigate } = useRouter();
  const mine = useMemo(() => sessionsOf(drill, sessions), [drill, sessions]);
  const scores = mine.map((x) => sessionKpis(x).score).filter((x): x is number => x != null);
  const hands = mine.reduce((a, x) => a + x.hands, 0);
  const last = scores[scores.length - 1];
  const ref = refOf ?? drill.id;
  const editable = !drill.builtIn;
  return (
    <li className={s.drillRow}>
      <div className={s.drillMain}>
        <button type="button" className={s.linkBtn} onClick={() => navigate({ area: 'practice', page: 'drill', drillId: ref })}>{drill.name}</button>
        <span className={s.dim}>{drill.id === 'mistakes' && drill.start.kind === 'spots' ? `${plural(drill.start.spots.length, 'spot')} · mixed grading` : `${drillSummary(drill)} · ${startText(drill)}`}</span>
      </div>
      <div className={s.drillStats}>
        <span className={s.dim}>last <span className={s.mono}>{fmtMinus(last, 0)}</span></span>
        <SparkLine points={scores.slice(-12)} width={64} height={18} />
        <span className={s.dim}><span className={s.mono}>{hands}</span> hands</span>
      </div>
      <div className={s.drillBtns}>
        <Button size="sm" variant="primary" icon="play" onClick={() => navigate({ area: 'practice', page: 'play', drill: ref })}
          disabled={drill.start.kind === 'spots' && drill.start.spots.length === 0} disabledReason="The deck is empty">Play</Button>
        {editable
          ? <Button size="sm" onClick={() => navigate({ area: 'practice', page: 'drill-edit', drillId: ref })}>Edit</Button>
          : <Button size="sm" onClick={() => { const c = duplicateDrill(drill); saveDrill(c); navigate({ area: 'practice', page: 'drill-edit', drillId: c.id }); }}>Duplicate to edit</Button>}
        <RowMenu drill={drill} />
      </div>
    </li>
  );
}
