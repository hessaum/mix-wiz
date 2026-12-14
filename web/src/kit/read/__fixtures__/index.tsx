// Reading-kit fixtures at `#/?gallery=1&kit=read` (SPEC §7.3; WP3). A small Study-like workspace over real solution
// files: scenario chips (`[data-fx=<id>]`) load a solution and line; the page keeps a local StudyQuery, mounts the
// Strategy (view bar + Class Matrix / Class Table + Actions), Ranges and Composition tabs and the Detail panel, and
// registers the reading hotkeys. Data comes from `@data` when WP0b has landed, else from the fixture adapter and the
// main-thread hand-table stand-in (`localWorker.ts`).
import { useEffect, useMemo, useState } from 'react';
import type { CardModel, DetailTab, GameSlug, SolutionId, StudyCtx, StudyQuery, StudyTab } from '@contracts';
import { usePrefs } from '@app';
import { Banner, Tabs } from '@ds';
import { ActionsTable } from '../../ActionsTable/index.tsx';
import { BreakdownTab } from '../../BreakdownTab/index.tsx';
import { CompositionDrawer } from '../../CompositionDrawer/index.tsx';
import { DetailPanel } from '../../DetailPanel/index.tsx';
import { RangesTab } from '../../RangesTab/index.tsx';
import { useMatrixMode } from '../../ViewMenu/index.tsx';
import { StrategyView } from '../StrategyView.tsx';
import { useReadHotkeys } from '../hotkeys.ts';
import { ReadSourcesProvider, type ReadSources } from '../lib/sources.tsx';
import { nodeEvOf, snowBreakOf } from '../lib/model.ts';
import type { EquityResearch, ClassExamples, ClassExampleDraws } from '@data';
import { fetchJson, fixtureLayout, loadFixture } from './data.ts';
import { localCall, localLookupByte } from './localWorker.ts';
import s from './fixtures.module.css';

const PREFIX: Record<string, string> = { deuce: '', a5: 'a5_', high: 'high_', archie: 'archie_', badeucy: 'badeucy_', badacey: 'badacey_' };
const SOURCES: ReadSources = {
  cardModel: (g: GameSlug) => fetchJson<CardModel>(`${PREFIX[g] ?? ''}card_model.json`),
  research: (g: GameSlug) => fetchJson<EquityResearch>(`${PREFIX[g] ?? ''}equity_research.json`),
  classExamples: () => fetchJson<ClassExamples>('class_examples.json'),
  classExampleDraws: () => fetchJson<ClassExampleDraws>('class_examples_draws.json'),
  lookupByte: localLookupByte,
  worker: ((req: Parameters<typeof localCall>[0]) => localCall(req)) as ReadSources['worker'],
};

interface Scenario { id: string; label: string; sol: SolutionId; line: string[]; q?: Partial<StudyQuery>; tab?: StudyTab; mwNode?: string; note: string }
const hu = (game: GameSlug): SolutionId => ({ family: 'hu', game, fmt: 'cash', depth: 100, src: 'full' } as SolutionId);
const SCENARIOS: Scenario[] = [
  { id: 's2', label: 'S2 · Pat 9 at 1854', sol: hu('deuce'), line: ['r', 'c', 'd2'], q: { pinnedRow: 'pat9', view: 'sev' }, note: 'Node 1854 (LP draw vs BB D2): Pat 9 pinned, EV +3.25 for Pat.' },
  { id: 's3cmp', label: 'S3 · Compare', sol: hu('deuce'), line: ['r', 'c', 'd2', 'p'], q: { view: 'cmp' }, note: 'Node 1390, post-draw tiers: Compare EV of the most frequent bet vs Check.' },
  { id: 's3loss', label: 'S3 · EV loss', sol: hu('deuce'), line: ['r', 'c', 'd2', 'p'], q: { view: 'loss' }, note: 'Node 1390: EV loss of the mix vs the best action.' },
  { id: 's3all', label: 'S3 · All EVs', sol: hu('deuce'), line: ['r', 'c', 'd2', 'p'], q: { view: 'all' }, note: 'Node 1390: every action EV per tile.' },
  { id: 'imp', label: 'Improve % at 1854', sol: hu('deuce'), line: ['r', 'c', 'd2'], q: { view: 'imp' }, note: 'Node 1854: P(final tier at or better than the target), card model.' },
  { id: 'high', label: 'High root (2×6)', sol: hu('high'), line: [], note: 'High: 2 × 6 class layout.' },
  { id: 'archiepost', label: 'Archie post (3×5)', sol: hu('archie'), line: ['r', 'c', 'd2', 'p'], note: 'Archie post-draw tiers: 3 × 5 (low × high).' },
  { id: 'badeucypost', label: 'Badeucy post (5×4)', sol: hu('badeucy'), line: ['r', 'c', 'd2', 'p'], note: 'Badeucy post-draw tiers: 5 × 4 (low × badugi).' },
  { id: 's9', label: 'S9 · Archie 6-max', sol: { family: 'mw', game: 'archie', fmt: 'cash', depth: 100, seats: 6 } as SolutionId, line: [], q: { detail: 'filters' }, note: 'Multiway root: pre1 is impossible (prior 0) and stays hidden even with fallback rows shown.' },
  { id: 'blk', label: 'Blockers · 9s7d5c4h2c', sol: hu('deuce'), line: ['r', 'c', 'd2'], q: { detail: 'blockers', pinnedHand: '9s7d5c4h2c' }, note: 'Node 1854 with an exact hand: card removal on BB\'s next decision, with a "Your hand" row.' },
  { id: 'ranges', label: 'Ranges', sol: hu('deuce'), line: ['r', 'c', 'd2'], tab: 'ranges', note: 'Ranges at 1854: summary, strength profile, Copy as Lab range.' },
  { id: 'comp', label: 'Composition', sol: hu('deuce'), line: ['r', 'c', 'd2'], tab: 'breakdown', note: 'Composition at 1854: range profile and Share of range / Takes action % / Share of action.' },
  { id: 'root', label: 'Deuce root', sol: hu('deuce'), line: [], note: 'Deuce cash 100 root: Open / Limp / Fold.' },
];

const baseQuery = (sc: Scenario): StudyQuery => ({ line: sc.line, tab: sc.tab ?? 'strategy', view: 's', mode: null, scale: null, ...sc.q });

export default function ReadFixtures() {
  return (
    <ReadSourcesProvider value={SOURCES}>
      <Page />
    </ReadSourcesProvider>
  );
}

function initialScenario(): string {
  const m = /[?&]fx=([\w-]+)/.exec(typeof location !== 'undefined' ? location.hash : '');
  return m && SCENARIOS.some((x) => x.id === m[1]) ? m[1] : 's2';
}

function Page() {
  const [fx, setFx] = useState(initialScenario);
  const sc = SCENARIOS.find((x) => x.id === fx) ?? SCENARIOS[0];
  const [built, setBuilt] = useState<{ id: string; data: Awaited<ReturnType<typeof loadFixture>> } | { id: string; error: string } | null>(null);
  const [q, setQ] = useState<StudyQuery>(() => baseQuery(sc));

  useEffect(() => {
    let live = true;
    loadFixture(sc.sol, sc.mwNode).then(
      (data) => { if (live) setBuilt({ id: sc.id, data }); },
      (e: unknown) => { if (live) setBuilt({ id: sc.id, error: e instanceof Error ? e.message : String(e) }); },
    );
    return () => { live = false; };
  }, [sc]);

  const pick = (id: string) => {
    const next = SCENARIOS.find((x) => x.id === id);
    if (!next) return;
    setFx(id);
    setQ(baseQuery(next));
  };

  return (
    <div className={s.page} data-test="read-fixtures">
      <header className={s.top}>
        <h1 className={s.title}>Reading kit</h1>
        <nav className={s.chips} aria-label="Fixture scenarios">
          {SCENARIOS.map((x) => (
            <button key={x.id} type="button" className={s.chip} aria-pressed={x.id === fx} data-fx={x.id} onClick={() => pick(x.id)}>{x.label}</button>
          ))}
        </nav>
        <p className={s.note}>{sc.note}</p>
      </header>
      {!built || built.id !== sc.id ? <p className={s.note} role="status">Loading {sc.label}…</p>
        : 'error' in built ? <Banner kind="error" title="Fixture failed to load" body={built.error} />
          : <Workspace key={sc.id} data={built.data} q={q} setQ={setQ} />}
    </div>
  );
}

function Workspace({ data, q, setQ }: { data: Awaited<ReturnType<typeof loadFixture>>; q: StudyQuery; setQ(f: (p: StudyQuery) => StudyQuery): void }) {
  const { adapter, derive } = data;
  const ctx: StudyCtx | null = useMemo(() => {
    const r = adapter.resolve(q.line);
    const node = adapter.node(r.nodeId);
    if (!node) return null;
    const actor = node.actor?.seat ?? 0;
    const space = node.rows[0]?.space ?? 'pre';
    const pick = (seat: number) => { try { const x = derive.reachAlong(r.path, seat); return space === 'post' ? x.post : x.pre; } catch { return null; } };
    const opp = adapter.seats.length > 2 ? null : actor === 0 ? 1 : 0;
    const c: StudyCtx = {
      sol: adapter.sol, adapter, derive, path: r.path, node, info: derive.info(r.path),
      reachHero: pick(actor), reachOpp: opp == null ? null : pick(opp), q,
      setQuery: (next) => setQ((p) => ({ ...p, ...next })),
    };
    return c;
  }, [adapter, derive, q, setQ]);
  if (!ctx) return <Banner kind="error" title="Line not found" body={q.line.join('-')} />;
  return <Body ctx={ctx} real={data.real} q={q} setQ={setQ} />;
}

function Body({ ctx, real, q, setQ }: { ctx: StudyCtx; real: boolean; q: StudyQuery; setQ(f: (p: StudyQuery) => StudyQuery): void }) {
  const { prefs } = usePrefs();
  const [expanded, setExpanded] = useState<string | null>(null);
  const [who, setWho] = useState<'hero' | 'opp' | 'both'>('hero');
  const [groupBy, setGroupBy] = useState<'classes' | 'kind' | 'eqbucket'>('classes');
  const [graph, setGraph] = useState(true);
  const [cum, setCum] = useState(false);
  const mode = useMatrixMode(ctx);
  useReadHotkeys(ctx, {
    tab: q.tab, mode,
    onTab: (t) => setQ((p) => ({ ...p, tab: t })),
    onExpand: setExpanded,
    onRangesWho: () => setWho((w) => (w === 'hero' ? 'opp' : w === 'opp' ? 'both' : 'hero')),
    onRangesGraph: () => setGraph((g) => !g),
  });
  const node = ctx.node;
  const fl = ctx.sol.family === 'td';
  const evUnit = prefs.evUnit;
  const sizeUnit = q.unit ?? (fl ? prefs.flUnit : prefs.sizeUnit);
  const sb = snowBreakOf(node, ctx.reachHero);
  const nodeEv = nodeEvOf(node, ctx.reachHero);
  const detail: DetailTab = q.detail ?? 'hand';
  const layout = fixtureLayout(ctx.sol.game, node.rows[0]?.space ?? 'pre', node.rows.map((r) => r.key));

  return (
    <div className={s.ws}>
      <div className={s.crumb} data-test="node-line">
        <span className={s.mono}>{ctx.sol.family}/{ctx.sol.game}/{ctx.sol.fmt}-{ctx.sol.depth}</span>
        <span>line <b className={s.mono}>{q.line.join('-') || 'root'}</b></span>
        <span>node <b className={s.mono} data-test="node-id">{node.id}</b></span>
        <span>{node.actor?.label ?? '—'} to {node.kind === 'draw' ? 'draw' : 'act'}{node.potBb != null ? ` · pot ${node.potBb.toFixed(1)}` : ''}</span>
        {!real && <span className={s.tag} title="WP0b adapters not landed: fixture adapter over the same files">fixture adapter</span>}
      </div>
      <div className={s.grid}>
        <main className={s.main}>
          <Tabs
            value={q.tab}
            onChange={(t) => setQ((p) => ({ ...p, tab: t as StudyTab }))}
            tabs={[{ value: 'strategy', label: 'Strategy', kbd: '1' }, { value: 'ranges', label: 'Ranges', kbd: '2' }, { value: 'breakdown', label: 'Composition', kbd: '3' }]}
          />
          {q.tab === 'strategy' && (
            <>
              <StrategyView ctx={ctx} layout={layout} expanded={expanded} onExpand={setExpanded} />
              <ActionsTable
                node={node}
                reach={ctx.reachHero}
                grouping={q.grouping ?? prefs.grouping}
                sizeUnit={fl && sizeUnit === 'pot' ? 'bb' : sizeUnit}
                evUnit={evUnit}
                filter={q.actionFilter}
                offPath={ctx.info.offPath}
                derived={{ snow: sb?.snow, brk: sb?.brk, nodeEv: nodeEv ?? undefined }}
                onFilter={(keys) => setQ((p) => ({ ...p, actionFilter: keys.length ? keys : undefined }))}
                onBreakdown={(k) => setQ((p) => ({ ...p, tab: 'breakdown', actionFilter: [k] }))}
                onGrouping={(g) => setQ((p) => ({ ...p, grouping: g }))}
                onSizeUnit={(u) => setQ((p) => ({ ...p, unit: u }))}
                fixedLimit={fl}
              />
            </>
          )}
          {q.tab === 'ranges' && (
            <RangesTab
              ctx={ctx}
              who={who}
              groupBy={groupBy}
              graph={graph}
              cumulative={cum}
              onChange={(p) => { if (p.who) setWho(p.who); if (p.groupBy) setGroupBy(p.groupBy); if (p.graph != null) setGraph(p.graph); if (p.cumulative != null) setCum(p.cumulative); }}
            />
          )}
          {q.tab === 'breakdown' && <BreakdownTab ctx={ctx} />}
        </main>
        <aside className={s.side} aria-label="Detail">
          <DetailPanel ctx={ctx} tab={detail} onTab={(t) => setQ((p) => ({ ...p, detail: t }))} onDrawReport={() => setQ((p) => ({ ...p, tab: 'reports', report: 'pots' }))} />
        </aside>
      </div>
      {q.tab !== 'strategy' && <CompositionDrawer ctx={ctx} rowKey={expanded ?? ''} open={!!expanded} onClose={() => setExpanded(null)} />}
    </div>
  );
}
