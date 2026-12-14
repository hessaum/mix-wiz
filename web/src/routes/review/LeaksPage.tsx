// Review › Leak report (SPEC §2.10.2): Relative / Absolute, Deviation [All | Too high | Too low], the stat table and
// the drill-down (`stat=`; a panel below the table at ≥ md, a sheet at xs). Owner: WP6.
import { useEffect, useMemo, useRef } from 'react';
import type { DecisionRecord, Family, GameSlug, HandRecord, LeakRow, Route } from '@contracts';
import { useRouter, useToast, useHotkeys } from '@app';
import { EmptyState, Segmented, Select, Sheet } from '@ds';
import { computeLeaks, FAMILY_SHORT, gameLabel, handInStat, LOW_SAMPLE_N, statKey, statLabel } from '@domain';
import { LeakDrillDown, LeakTable, cardsAtDecision, studyRouteOf } from '@kit/review';
import { encodeDrill } from '@data';
import { useBreakpoint } from '@kit/nav';
import { addToMistakesDeck } from './data.ts';
import s from './review.module.css';

type Mode = 'relative' | 'absolute';
type Dev = 'all' | 'high' | 'low';

export function LeaksPage({ hands }: { hands: HandRecord[] }) {
  const { route, navigate } = useRouter();
  const toast = useToast();
  const bp = useBreakpoint();
  const params = route.area === 'review' ? route.params : {};
  const mode: Mode = params.mode === 'relative' ? 'relative' : 'absolute';
  const dev: Dev = params.dev === 'high' || params.dev === 'low' ? params.dev : 'all';

  // the report covers one game at a time (classes differ by game); default: the game with most hands
  const games = useMemo(() => {
    const m = new Map<GameSlug, number>();
    for (const h of hands) m.set(h.sol.game, (m.get(h.sol.game) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([g]) => g);
  }, [hands]);
  const game = (games.includes(params.game as GameSlug) ? params.game : games[0]) as GameSlug | undefined;
  const inGame = useMemo(() => hands.filter((h) => h.sol.game === game), [hands, game]);
  // … and one family (heads-up and multiway spots differ: one drill per row needs one family); default: most hands
  const families = useMemo(() => {
    const m = new Map<Family, number>();
    for (const h of inGame) m.set(h.sol.family, (m.get(h.sol.family) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([f]) => f);
  }, [inGame]);
  const family = (families.includes(params.family as Family) ? params.family : families[0]) as Family | undefined;
  const inScope = useMemo(() => inGame.filter((h) => h.sol.family === family), [inGame, family]);
  const rows = useMemo(() => computeLeaks(inScope, { mode, minSample: LOW_SAMPLE_N }), [inScope, mode]);
  const byId = useMemo(() => new Map(hands.map((h) => [h.id, h])), [hands]);
  const statParam = params.stat ?? '';
  const sel = rows.find((r) => statKey(r.stat, r.scope) === statParam || (r.scope === 'all' && r.stat === statParam)) ?? null;
  const selKey = sel ? statKey(sel.stat, sel.scope) : undefined;
  const handCount = useMemo(() => (sel ? inScope.filter((h) => handInStat(h, sel.scope === 'all' ? sel.stat : selKey!)).length : 0), [sel, selKey, inScope]);
  const panelRef = useRef<HTMLDivElement>(null);

  const go = (p: Record<string, string | undefined>, replace = true) => {
    const next: Record<string, string> = {};
    for (const [k, v] of Object.entries({ ...params, ...p })) if (v != null && v !== '') next[k] = v;
    navigate({ area: 'review', page: 'leaks', params: next }, { replace });
  };
  const select = (r: LeakRow) => {
    const k = r.scope === 'all' ? r.stat : statKey(r.stat, r.scope);
    go({ stat: k === statParam ? undefined : k }, false);
  };
  const study = (h: HandRecord, d: DecisionRecord) => navigate(studyRouteOf(h, d) as Route);
  const drillRow = (r: LeakRow) => navigate({ area: 'practice', page: 'drill-new', drill: encodeDrill(r.drill) });
  const drillDecision = (h: HandRecord, d: DecisionRecord) => {
    const added = addToMistakesDeck(h, d, cardsAtDecision(h, d));
    toast.show({ kind: added ? 'success' : 'info', title: added ? 'Added to the Mistakes deck' : 'Already in the Mistakes deck' });
  };
  const replay = (handId: string, idx: number) => navigate({ area: 'review', page: 'hand', handId, params: idx ? { step: String(idx) } : {} });
  const showAll = (r: LeakRow) => navigate({ area: 'review', page: 'hands', params: { f: r.filter } });

  useEffect(() => {
    if (sel && bp !== 'xs') panelRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [selKey, bp, sel]);

  useHotkeys('review', [
    { id: 'review.leaks.close', keys: 'Escape', label: 'Close the drill-down', group: 'Review', run: () => go({ stat: undefined }), enabled: () => !!sel },
    { id: 'review.leaks.mode', keys: 'r', label: 'Relative / Absolute', group: 'Review', run: () => go({ mode: mode === 'absolute' ? 'relative' : undefined }) },
  ], [selKey, mode]);

  if (hands.length === 0 || !game) {
    return (
      <EmptyState icon="chart" title="No practiced hands yet" body="The leak report compares your trainer decisions with the solver once you have played some hands."
        action={{ label: 'Start a quick drill', run: () => navigate({ area: 'practice', page: 'play', drill: 'preset:hu-draw-srp' }) }} />
    );
  }

  const drill = sel && (
    <LeakDrillDown row={sel} facing={sel.scope} game={game} mode={mode} hands={byId} handCount={handCount} hideTitle={bp === 'xs'}
      onFacing={(f) => go({ stat: statKey(sel.stat, f) })}
      onReplay={replay} onShowAll={() => showAll(sel)} onStudyDecision={study} onDrillDecision={drillDecision}
      onClose={bp === 'xs' ? undefined : () => go({ stat: undefined })} />
  );

  return (
    <div className={s.leaksPage}>
      <div className={s.filters}>
        {games.length > 1 && (
          <Select ariaLabel="Game" value={game} onChange={(g) => go({ game: g, family: undefined, stat: undefined })} options={games.map((g) => ({ value: g, label: gameLabel(g) }))} />
        )}
        {families.length > 1 && family && (
          <Segmented size="sm" ariaLabel="Family" value={family} onChange={(f) => go({ family: f, stat: undefined })}
            options={families.map((f) => ({ value: f, label: FAMILY_SHORT[f] }))} />
        )}
        <Segmented size="sm" ariaLabel="Deviation scale" value={mode} onChange={(v) => go({ mode: v === 'absolute' ? undefined : v })}
          options={[{ value: 'absolute', label: 'Absolute' }, { value: 'relative', label: 'Relative' }]} />
        <span className={s.lbl}>Deviation</span>
        <Segmented size="sm" ariaLabel="Deviation" value={dev} onChange={(v) => go({ dev: v === 'all' ? undefined : v })}
          options={[{ value: 'all', label: 'All' }, { value: 'high', label: <span><span className={s.high} aria-hidden>▲</span> Too high</span> }, { value: 'low', label: <span><span className={s.low} aria-hidden>▼</span> Too low</span> }]} />
        <span className={s.spacer} />
        <span className={s.faint}>{inScope.length} hands · {gameLabel(game)}{family ? ` ${FAMILY_SHORT[family]}` : ''}</span>
      </div>
      <p className={s.caption}>Compares your trainer decisions with the solver; not real-game results.</p>
      <LeakTable rows={rows} mode={mode} deviation={dev} selected={selKey} onSelect={select} game={game}
        onStudy={(r) => navigate(r.study)} onDrill={drillRow} />
      {statParam && !sel && <p className={s.faint}>The stat “{statParam}” has no decisions in {gameLabel(game)}.</p>}
      {drill && bp !== 'xs' && <section ref={panelRef} className={s.drillPanel} aria-label={`Drill-down: ${statLabel(sel!.stat, sel!.scope)}`}>{drill}</section>}
      {bp === 'xs' && (
        <Sheet open={!!sel} snap={['half', 'full']} initial="full" title={sel ? statLabel(sel.stat, sel.scope) : ''} onClose={() => go({ stat: undefined })}>
          {drill}
        </Sheet>
      )}
    </div>
  );
}
