// Fixtures of `@kit/nav` (`#/?gallery=1&kit=nav`, SPEC §4.1, §7.3). Hand-built trees (not solver output) drive the
// real StudyPage controller through a fixture data source, so the shell, strips, hotkeys and overlays can be checked
// before the data layer lands. Pick a case with the buttons (`[data-case=…]`). Owner: WP2.
import { useMemo, useState } from 'react';
import type { CardModel, Route, SolutionId, TreeAdapter } from '@contracts';
import { useToast } from '@app';
import { Banner } from '@ds';
import { MissingFileError } from '@data';
import { HopBar } from '../../HopBar/index.tsx';
import { Infobox } from '../../Infobox/index.tsx';
import { StatusBar } from '../../StatusBar/index.tsx';
import { LineStrip } from '../../LineStrip/index.tsx';
import { SeatStrip } from '../../SeatStrip/index.tsx';
import { StudyPage, type StudyDataSource, type StudyRoute } from '../../StudyWorkspace/StudyPage.tsx';
import { mixAlong, prefixTo } from '../reach.ts';
import { fixtureCatalog } from './catalog.ts';
import { HU_SOL, MW_SOL, huFixture, makeDerive, mwFixture } from './tree.ts';
import s from './fixtures.module.css';

type Case = 'hu-root' | 'hu' | 'hu-post' | 'offpath' | 'mw' | 'mw-mtt' | 'td' | 'loading' | 'missing' | 'parts';
const CASES: { id: Case; label: string }[] = [
  { id: 'hu-root', label: 'HU root' }, { id: 'hu', label: 'HU r-c-d2' }, { id: 'hu-post', label: 'HU post-draw' },
  { id: 'offpath', label: 'Off-path B' }, { id: 'mw', label: 'MW UTG r3' }, { id: 'mw-mtt', label: 'MW MTT root' },
  { id: 'loading', label: 'Loading' }, { id: 'missing', label: 'Missing' }, { id: 'parts', label: 'Parts' },
];

const HU = huFixture();
const MW = mwFixture('cash');
const MW_MTT = mwFixture('mtt');

function routeFor(c: Case): StudyRoute {
  const q = { line: [] as string[], tab: 'strategy' as const, view: 's' as const, mode: null, scale: null };
  switch (c) {
    case 'hu': return { area: 'study', sol: HU_SOL, q: { ...q, line: ['r', 'c', 'd2'] } };
    case 'hu-post': return { area: 'study', sol: HU_SOL, q: { ...q, line: ['r', 'c', 'd2', 'p'] } };
    case 'offpath': return { area: 'study', sol: HU_SOL, q: { ...q, line: ['r', 'c', 'p'] } };
    case 'mw': return { area: 'study', sol: MW_SOL, q: { ...q, line: ['r3'] } };
    case 'mw-mtt': return { area: 'study', sol: { ...MW_SOL, fmt: 'mtt' }, q };
    case 'loading': return { area: 'study', sol: { ...HU_SOL, depth: 150 }, q };
    case 'missing': return { area: 'study', sol: { ...HU_SOL, depth: 200 }, q };
    default: return { area: 'study', sol: HU_SOL, q };
  }
}

function adapterFor(sol: SolutionId): TreeAdapter | null {
  if (sol.family === 'mw') return sol.fmt === 'mtt' ? MW_MTT : MW;
  if (sol.family === 'hu' && sol.game === 'deuce' && sol.depth === 100) return HU;
  return null;
}

function fixtureSource(): StudyDataSource {
  return {
    id: 'fixture',
    catalog: fixtureCatalog(),
    loadAdapter: (sol, opts) => {
      if (sol.family === 'hu' && sol.depth === 150) {
        // never resolves: shows the first-load state with byte progress
        return new Promise((_, reject) => {
          opts.onProgress?.({ loaded: 2_100_000, total: 3_900_000 });
          opts.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        });
      }
      const a = adapterFor(sol);
      return a ? Promise.resolve(a) : Promise.reject(new MissingFileError(`fullhand_deuce_cash_${sol.depth}bb.json`));
    },
    createDerive: (a) => makeDerive(a),
    loadCardModel: () => Promise.resolve<CardModel | null>(null),
    previewAllowed: () => false,
    fileMeta: (file) => ({ bytes: file.startsWith('fullhand') ? 3_912_448 : 1_204_224, source: 'network' }),
    fileFor: (sol) => (sol.family === 'mw' ? `sixmax_deuce_${sol.fmt}_${sol.depth}bb_${sol.seats}max.json` : `fullhand_deuce_${sol.fmt}_${sol.depth}bb.json`),
  };
}

function Parts() {
  const r = HU.resolve(['r', 'c', 'd2']);
  const cur = HU.node(r.nodeId)!;
  const d = makeDerive(HU);
  const mixAt = (id: string) => { const n = HU.node(id); return n ? mixAlong(d, prefixTo(r.path, id), n) : []; };
  const m = MW.resolve(['r3']);
  const mcur = MW.node(m.nodeId)!;
  const cat = useMemo(() => fixtureCatalog(), []);
  const [sol, setSol] = useState<SolutionId>(HU_SOL);
  const noop = () => {};
  return (
    <div className={s.parts}>
      <section><h3>HopBar</h3><HopBar sol={sol} catalog={cat} onHop={setSol} /></section>
      <section><h3>HopBar (compact)</h3><div style={{ maxWidth: 360 }}><HopBar sol={sol} catalog={cat} onHop={setSol} compact /></div></section>
      <section><h3>LineStrip</h3><LineStrip adapter={HU} path={r.path} current={cur} mixAt={mixAt} onTake={noop} onBack={noop} onForward={noop} onRoot={noop} onRandom={noop} variant="hu" /></section>
      <section><h3>LineStrip (compact)</h3><div style={{ maxWidth: 390 }}><LineStrip adapter={HU} path={r.path} current={cur} mixAt={mixAt} onTake={noop} onBack={noop} onForward={noop} onRoot={noop} onRandom={noop} variant="hu" compact /></div></section>
      <section><h3>SeatStrip</h3><SeatStrip adapter={MW} path={m.path} current={mcur} committed={mcur.betting?.invested ?? []} potBb={mcur.potBb ?? 0} onTake={noop} onStartAtSeat={noop} onRoot={noop} /></section>
      <section className={s.row2}>
        <div><h3>Infobox</h3><Infobox info={d.info(r.path)} onOpenOpponent={noop} /></div>
        <div><h3>StatusBar</h3><StatusBar file="fullhand_deuce_cash_100bb.json" bytes={3_912_448} cached="sw" iterations={200000} abstraction={3} /></div>
      </section>
    </div>
  );
}

export default function NavFixtures() {
  const toast = useToast();
  const [c, setC] = useState<Case>('hu-root');
  const [route, setRoute] = useState<StudyRoute>(() => routeFor('hu-root'));
  const source = useMemo(() => fixtureSource(), []);
  const pick = (id: Case) => { setC(id); setRoute(routeFor(id)); };
  const navigate = (to: Route) => {
    if (to.area === 'study') setRoute(to);
    else toast.show({ kind: 'info', title: `Navigate → ${to.area}`, body: JSON.stringify(to).slice(0, 160) });
  };
  return (
    <div className={s.page} data-test="nav-fixtures" data-fixture-line={route.q.line.join('-')} data-fixture-sol={`${route.sol.family}:${route.sol.fmt}:${route.sol.depth}`} data-fixture-tab={route.q.tab}>
      <div className={s.bar}>
        <span className={s.title}>nav fixtures</span>
        {CASES.map((x) => (
          <button key={x.id} type="button" data-case={x.id} aria-pressed={c === x.id} className={s.case} onClick={() => pick(x.id)}>{x.label}</button>
        ))}
        <span className={s.line}>n={route.q.line.join('-') || '∅'} · tab={route.q.tab}</span>
      </div>
      {c !== 'parts' && <Banner kind="info" title="Fixture data: hand-built trees, not solver output" />}
      {c === 'parts' ? <Parts /> : <StudyPage key={c} route={route} navigate={navigate} global={{ freeze: true }} source={source} />}
    </div>
  );
}
