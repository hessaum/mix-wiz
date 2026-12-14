// Fixtures of `@kit/honest` (`#/?gallery=1&kit=honest`, SPEC §4.1, §5): certificate badges in every tone, estimate
// tags of every kind, the scope note per family and the off-path states A / B / C. Owner: WP2.
import type { Certificate, NodeInfo } from '@contracts';
import { CertificateBadge, EstimateTag, OffPathBanner, ScopeNote, ESTIMATE_LABEL } from '../index.ts';
import s from './fixtures.module.css';

const CERTS: Certificate[] = [
  { id: 'a', label: 'Exploitability (displayed strategy)', value: '0.39 mbb', tone: 'good', tooltip: 'Best-response gain against the displayed strategy.', scope: 'solution' },
  { id: 'b', label: 'Real-game exploitability (best-response)', value: '~2.01 bb', qualifier: 'max over seats', tone: 'warn', tooltip: 'Largest per-seat best-response gain.', scope: 'solution' },
  { id: 'c', label: 'Convergence bound (avg regret, abstraction)', value: '604 mbb', qualifier: 'not a real-game exploitability', tone: 'bad', tooltip: 'Average-regret bound in the abstraction.', scope: 'solution' },
  { id: 'd', label: 'CFR+ iterations', value: '200,000', tone: 'neutral', tooltip: 'Iterations run.', scope: 'solution' },
  { id: 'e', label: 'ε BTN', value: '1.37', tone: 'neutral', tooltip: 'Per-seat best-response gain.', scope: 'seat' },
];

const INFO = { actorLabel: 'LP' } as NodeInfo;

export default function HonestFixtures() {
  return (
    <div className={s.page} data-test="honest-fixtures">
      <section>
        <h3>CertificateBadge</h3>
        <div className={s.row}>{CERTS.map((c) => <CertificateBadge key={c.id} cert={c} />)}</div>
        <div className={s.row}>{CERTS.map((c) => <CertificateBadge key={c.id} cert={c} compact />)}</div>
      </section>
      <section>
        <h3>EstimateTag</h3>
        <div className={s.row}>{(Object.keys(ESTIMATE_LABEL) as (keyof typeof ESTIMATE_LABEL)[]).map((k) => <EstimateTag key={k} kind={k} />)}</div>
      </section>
      <section>
        <h3>ScopeNote</h3>
        {(['hu', 'mw', 'rc', 'td'] as const).map((f) => <div key={f} className={s.row}><ScopeNote family={f} /></div>)}
      </section>
      <section>
        <h3>OffPathBanner</h3>
        <OffPathBanner offPath="A" info={INFO} onBack={() => {}} siblings={[
          { key: 'd2', label: 'Draw 2', freq: 0.399, onTake: () => {} },
          { key: 'd3', label: 'Draw 3', freq: 0.601, onTake: () => {} },
        ]} />
        <OffPathBanner offPath="B" info={INFO} reason="BB never stands pat after r-c" />
        <OffPathBanner offPath="C" info={INFO} reason="BB never stands pat after r-c" />
      </section>
    </div>
  );
}
