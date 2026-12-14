// The `lab` route (SPEC §2.8): Equity · Class equity · Draw outcomes · Library. Lazy-loaded by app/routes.tsx. Owner: WP8.
import type { GameSlug, Route } from '@contracts';
import { useMemory, useOmniboxProvider, useRouter, useToast } from '@app';
import { Tabs } from '@ds';
import { RangeLibrary, handProvider } from '@kit/lab';
import { isGameSlug } from '@domain';
import { EquityPage } from './EquityPage.tsx';
import { ClassEqPage } from './ClassEqPage.tsx';
import { OutcomesPage } from './OutcomesPage.tsx';

import s from './Lab.module.css';

type LabPage = Extract<Route, { area: 'lab' }>['page'];
const TABS: { value: LabPage; label: string; sub: string }[] = [
  { value: 'equity', label: 'Equity', sub: 'Situation → Questions → Run' },
  { value: 'classeq', label: 'Class equity', sub: 'Pre-draw class vs opponent draws (research table)' },
  { value: 'outcomes', label: 'Draw outcomes', sub: "Solver's abstraction model (card-removal-free)" },
  { value: 'library', label: 'Library', sub: 'Saved ranges, imports from Study and $macros' },
];

export default function LabRoute() {
  const { route, navigate } = useRouter();
  const { memory } = useMemory();
  const toast = useToast();
  useOmniboxProvider(handProvider);
  if (route.area !== 'lab') return null;
  const page = route.page;
  const params = route.params;
  const game: GameSlug = isGameSlug(params.g) ? params.g : memory.game;
  const tab = TABS.find((t) => t.value === page) ?? TABS[0];
  const go = (p: LabPage) => navigate({ area: 'lab', page: p, params: p === 'equity' ? (page === 'equity' ? params : { g: game }) : { g: game } });
  return (
    <div className={s.page}>
      <div className={s.top}>
        <div className={s.title}><h1>Lab</h1><span className={s.sub}>{tab.sub}</span></div>
      </div>
      <Tabs value={page} onChange={(v) => go(v as LabPage)} tabs={TABS.map((t) => ({ value: t.value, label: t.label }))} />
      {page === 'equity' && <EquityPage params={params} />}
      {page === 'classeq' && <ClassEqPage params={params} />}
      {page === 'outcomes' && <OutcomesPage params={params} />}
      {page === 'library' && (
        <section className={s.section}>
          <RangeLibrary
            game={game}
            onOpenInLab={(r) => navigate({ area: 'lab', page: 'equity', params: { g: r.game, p1: r.source ? `n:${r.source.sol}:${r.source.tokens.join('-')}:${r.source.seat}` : `r:${r.text}`, dr: '1' } })}
            onToast={(kind, title, body) => toast.show({ kind, title, body })}
          />
        </section>
      )}
    </div>
  );
}
