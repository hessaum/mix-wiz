// `#/reports/<kind>` (§2.7): the full-page reports. Kind navigation (links, so the browser history follows §1.3 push
// policy), the `a=` solution chooser for single-solution kinds, and the kind component, whose param changes replace
// the URL (kind / a / b changes push). Owner: WP7.
import type { ComponentType } from 'react';
import type { ReportKind } from '@contracts';
import { useRouter } from '@app';
import { parseSolutionKey, solutionKey } from '@domain';
import {
  AvrReport, CardRemovalReport, ClassAcrossReport, CompareReport, DepthReport, GameReport, OppDrawReport, PositionsReport, PotsReport,
  QualityReport, REPORT_KIND_INFO, SolutionSelect, StreetsReport, reportKindInfo, solutionForKind,
} from '@kit/reports';
import s from './Reports.module.css';

type KindProps = { params: Record<string, string>; embedded?: boolean; onParams?(next: Record<string, string>): void };
const KINDS: Record<ReportKind, ComponentType<KindProps>> = {
  pots: PotsReport, depth: DepthReport, game: GameReport, oppdraw: OppDrawReport, positions: PositionsReport, streets: StreetsReport,
  cardremoval: CardRemovalReport, avr: AvrReport, classx: ClassAcrossReport, compare: CompareReport, quality: QualityReport,
};
const OWN_PICKERS: ReadonlySet<ReportKind> = new Set(['avr', 'compare', 'quality']);

export default function ReportsRoute() {
  const { route, navigate, href } = useRouter();
  if (route.area !== 'reports') return null;
  const kind = route.kind;
  const params = route.params;
  const a = params.a ? parseSolutionKey(params.a) : null;
  const Comp = KINDS[kind];
  const info = reportKindInfo(kind);
  const onParams = (next: Record<string, string>) => {
    const push = next.a !== params.a || next.b !== params.b;
    navigate({ area: 'reports', kind, params: next }, { replace: !push });
  };
  const kindHref = (k: ReportKind) => {
    const sol = solutionForKind(k, a);
    const p: Record<string, string> = {};
    if (sol) p.a = solutionKey(sol);
    if ((k === 'avr' || k === 'compare') && params.b) p.b = params.b;
    if (params.n && k !== 'positions' && k !== 'quality' && k !== 'streets') p.n = params.n;
    return href({ area: 'reports', kind: k, params: p });
  };
  return (
    <div className={s.page} data-test="reports-page">
      <header className={s.head}>
        <div className={s.titleRow}>
          <h1 className={s.h1}>Reports</h1>
          <p className={s.blurb}>{info.blurb}</p>
        </div>
        <nav aria-label="Report kinds" className={s.kinds}>
          {REPORT_KIND_INFO.map((k) => (
            <a key={k.kind} href={kindHref(k.kind)} className={s.kind} aria-current={k.kind === kind ? 'page' : undefined} data-test={`kind-${k.kind}`} title={k.title}>{k.short}</a>
          ))}
        </nav>
        {!OWN_PICKERS.has(kind) && (
          <div className={s.solRow}>
            <span className={s.solLabel}>Solution</span>
            <SolutionSelect value={a ?? solutionForKind(kind, null)} families={info.families} onChange={(sol) => onParams({ ...params, a: solutionKey(sol) })} testId="report-solution" />
          </div>
        )}
      </header>
      <Comp key={kind} params={params} onParams={onParams} />
    </div>
  );
}
