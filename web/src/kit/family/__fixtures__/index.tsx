// Family panel fixtures (`#/?gallery=1&kit=family`, SPEC §7.3; WP4): Snow report (rc deuce cash-25 without post-draw
// betting, cash-100 with "My hand"), Triple Draw summary (badugi and deuce cash-100), multiway seat chips from the live
// catalog, plus loading / error states. Real files from /ranges/ through the production DrawSource; the loading and error
// states wrap it with a never-settling / rejecting method.
// localStorage `wp4.fixture.only` (or `&only=` in the hash) renders one fixture.
import { useMemo, useState, type ReactNode } from 'react';
import type { SolutionId } from '@contracts';
import { useCatalog } from '@app';
import { DrawSourceProvider, useDrawSource, type DrawSource } from '@kit/draw';
import { MwHeaderExtras } from '../MwHeaderExtras.tsx';
import { SnowReport } from '../SnowReport.tsx';
import { TdSummary } from '../TdSummary.tsx';
import s from './fixtures.module.css';

function only(): string | null {
  const q = window.location.hash.split('?')[1] ?? '';
  return new URLSearchParams(q).get('only') ?? window.localStorage.getItem('wp4.fixture.only');
}

function Fx({ id, title, note, children }: { id: string; title: string; note?: string; children: ReactNode }) {
  const o = only();
  if (o && o !== id) return null;
  return (
    <section className={s.fx} id={`fx-${id}`} data-fixture={id}>
      <div className={s.fxHead}><h2 className={s.fxTitle}>{title}</h2>{note && <span className={s.fxNote}>{note}</span>}</div>
      <div className={s.frame}>{children}</div>
    </section>
  );
}

const RC25: SolutionId = { family: 'rc', game: 'deuce', fmt: 'cash', depth: 25 };
const RC100: SolutionId = { family: 'rc', game: 'deuce', fmt: 'cash', depth: 100 };
const TD_BADUGI: SolutionId = { family: 'td', game: 'badugi', fmt: 'cash', depth: 100 };
const TD_DEUCE: SolutionId = { family: 'td', game: 'deuce', fmt: 'cash', depth: 100 };

function Seats() {
  const catalog = useCatalog('mw');
  const [deuce, setDeuce] = useState<SolutionId>({ family: 'mw', game: 'deuce', fmt: 'cash', depth: 100, seats: 6 });
  const [a5, setA5] = useState<SolutionId>({ family: 'mw', game: 'a5', fmt: 'cash', depth: 100, seats: 6 });
  return (
    <>
      <div className={s.line}><span className={s.k}>2-7</span><MwHeaderExtras sol={deuce} catalog={catalog} onSeats={(n) => setDeuce({ ...deuce, seats: n })} /><span className={s.readout} data-test="mw-current">{deuce.seats}-max</span></div>
      <div className={s.line}><span className={s.k}>A-5</span><MwHeaderExtras sol={a5} catalog={catalog} onSeats={(n) => setA5({ ...a5, seats: n })} /></div>
    </>
  );
}

function Fixtures() {
  const [opened, setOpened] = useState('');
  const base = useDrawSource();
  const loading = useMemo<DrawSource>(() => ({ ...base, humc: () => new Promise(() => {}), tdSummary: () => new Promise(() => {}) }), [base]);
  const failing = useMemo<DrawSource>(() => ({
    ...base,
    humc: () => Promise.reject(new Error('File not available: humc_deuce_cash_50bb.json')),
    tdSummary: () => Promise.reject(new Error('File not available: td_deuce_mtt_10bb.json')),
  }), [base]);
  return (
    <div className={s.page} data-test="family-fixtures">
      <h1 className={s.h1}>Family panels</h1>
      <p className={s.lead}>Snow report (rc tab 5), Triple Draw summary (td tab 5) and the multiway seat chips, on real solution files.</p>

      <Fx id="seats" title="MwHeaderExtras" note="Alt+←/→ steps seats · 3/4/5-max MTT only, 8-max Cash only (2-7)">
        <Seats />
      </Fx>

      <Fx id="snow25" title="SnowReport · rc 2-7 cash 25bb" note="no post-draw betting: empty bluff state">
        <SnowReport sol={RC25} showCerts />
      </Fx>

      <Fx id="snow100" title="SnowReport · rc 2-7 cash 100bb" note="My hand 9s7d5c4h2c">
        <SnowReport sol={RC100} hand={['9s', '7d', '5c', '4h', '2c']} showCerts />
      </Fx>

      <Fx id="td-badugi" title="TdSummary · Badugi cash 100bb" note="←/→ street tabs · row click opens Strategy">
        <TdSummary sol={TD_BADUGI} showCerts onOpenStreet={(k, r) => setOpened(`${k} · ${r}`)} />
        <span className={s.readout} data-test="td-opened">opened: <b>{opened || '—'}</b></span>
      </Fx>

      <Fx id="td-deuce" title="TdSummary · 2-7 TD cash 100bb">
        <TdSummary sol={TD_DEUCE} initialStreet="bet1_vs" />
      </Fx>

      <Fx id="states" title="Loading and error states">
        <DrawSourceProvider source={loading}><TdSummary sol={TD_DEUCE} /></DrawSourceProvider>
        <DrawSourceProvider source={failing}><SnowReport sol={{ ...RC25, depth: 50 }} /></DrawSourceProvider>
      </Fx>
    </div>
  );
}

export default function FamilyFixtures() {
  return <Fixtures />;
}
