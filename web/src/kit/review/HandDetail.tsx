// Review › Hands › hand sidebar (SPEC §2.10.1): the hand's header (solution, seat, time, result, status), the stale
// notice, the per-street decision list (grade, chosen vs solver mix, EV; a decision a Rewind retry replaced is tagged
// "replaced after Rewind", as in HandReplayer) and the shared HandReplayer (step = decision).
// Row actions: ★, Copy link (Y), Expand (L), Delete, Close (Esc). Owner: WP6.
import type { DecisionRecord, HandRecord } from '@contracts';
import { fmtMinus } from '@domain';
import { Banner, Button, IconButton, Kbd } from '@ds';
import { HandReplayer, isSuperseded } from '@kit/practice';
import { GradeMark } from './GradeMark.tsx';
import { LineText } from './LineText.tsx';
import { fmtDateTime, rowShort, seatOf, signedBb, solLong, solShort, streetName } from './format.ts';
import r from './review.module.css';
import s from './HandDetail.module.css';

export interface HandDetailProps {
  hand: HandRecord;
  step: number;
  onStep(n: number): void;
  expanded: boolean;
  stale?: boolean;
  position?: { index: number; total: number };
  onExpand(): void;
  onClose(): void;
  onStar(v: boolean): void;
  onDelete(): void;
  onCopyLink(): void;
  onPrev?(): void;
  onNext?(): void;
  onStudy(d: DecisionRecord): void;
  onDrill(d: DecisionRecord): void;
}

export function HandDetail({ hand: h, step, onStep, expanded, stale, position, onExpand, onClose, onStar, onDelete, onCopyLink, onPrev, onNext, onStudy, onDrill }: HandDetailProps) {
  const net = h.end.heroNetBb;
  const status = h.status ?? 'analyzed';
  return (
    <article className={s.root} aria-label={`Hand ${h.id}`} data-test="hand-detail">
      <header className={s.head}>
        <div className={s.titleRow}>
          <h2 className={s.title} title={solLong(h.sol)}>{solShort(h.sol)}{h.sol.family === 'hu' ? (h.sol.src === 'pre' ? ' · RangeFile' : ' · full') : ''}</h2>
          <span className={s.headActs}>
            {onPrev && <IconButton icon="chevron-up" size="sm" label="Previous hand" kbd="K" onClick={onPrev} />}
            {onNext && <IconButton icon="chevron-down" size="sm" label="Next hand" kbd="J" onClick={onNext} />}
            <IconButton icon="link" size="sm" label="Copy link" kbd="Y" onClick={onCopyLink} />
            <IconButton icon={expanded ? 'collapse' : 'expand'} size="sm" label={expanded ? 'Collapse' : 'Expand to full width'} kbd="L" active={expanded} onClick={onExpand} />
            <IconButton icon="close" size="sm" label="Close" kbd="Esc" onClick={onClose} />
          </span>
        </div>
        <div className={s.meta}>
          <span className={r.badge}>{seatOf(h)}</span>
          <span className={r.dim}>{fmtDateTime(h.at)}</span>
          <span className={r.dim}>{h.source === 'practice' ? `Practice${h.sessionId ? ` · ${h.sessionId}` : ''}` : h.source === 'manual' ? 'Wizard' : 'Pasted'}</span>
          {position && <span className={r.faint}>{position.index + 1} / {position.total}</span>}
          <span className={s.spacer} />
          <button type="button" className={s.star} data-on={h.starred ? '' : undefined} aria-pressed={!!h.starred} onClick={() => onStar(!h.starred)}>
            {h.starred ? '★ Starred' : '☆ Star'}
          </button>
        </div>
        <div className={s.resultRow}>
          <span className={s.k}>Result</span>
          <span className={`${r.mono} ${net == null ? r.dim : net > 0 ? r.pos : net < 0 ? r.neg : ''}`}>{net == null ? '—' : `${signedBb(net)} bb`}</span>
          <span className={r.dim}>{h.end.text || h.end.kind}</span>
        </div>
        <div className={s.lineRow}><LineText hand={h} /></div>
      </header>

      {stale && <Banner kind="info" title="Solution updated since this hand; grades kept as recorded" />}
      {status !== 'analyzed' && (
        <Banner kind={status === 'partial' ? 'warn' : 'error'} title={status === 'partial' ? 'Partially analyzed' : 'Unsupported'} body={h.partialReason} />
      )}

      <ol className={s.decisions} aria-label="Decisions">
        {h.decisions.map((d, i) => {
          const st = streetName(h, d.street);
          const head = i === 0 || streetName(h, h.decisions[i - 1].street) !== st ? st : null;
          const chosen = d.options.find((o) => o.key === d.chosen);
          const best = d.options.reduce((a, o) => (o.freq > a.freq ? o : a), d.options[0]);
          const honesty = offPathKind(d);
          const replaced = isSuperseded(h, i);
          return (
            <li key={i} className={s.decWrap}>
              {head && <div className={s.street}>{head}</div>}
              <button type="button" className={s.dec} data-active={i === step ? '' : undefined} data-replaced={replaced ? '' : undefined} aria-current={i === step ? 'step' : undefined} onClick={() => onStep(i)}>
                <span className={s.decGrade}><GradeMark grade={d.grade} short unscored={d.unscored} /></span>
                <span className={s.decMain}>
                  <span><strong>{chosen?.label ?? (d.chosen || 'Skipped')}</strong> <span className={r.faint}>· {rowShort(h.sol.game, d.rowKey)}</span>{replaced && <> <span className={r.badge} title="A later retry (Rewind) answers this same spot">replaced after Rewind</span></>}</span>
                  {honesty === 'never' || honesty === 'unknown' ? (
                    <span className={r.dim}>— · {honesty === 'never' ? 'never reached in equilibrium' : 'your class is unknown here'}</span>
                  ) : (
                    <span className={r.dim}>solver {best ? `${best.label} ${(best.freq * 100).toFixed(0)}%` : '—'}{chosen && chosen !== best ? ` · plays your action ${(chosen.freq * 100).toFixed(0)}%` : ''}</span>
                  )}
                  {honesty === 'raw' && chosen?.ev != null && (
                    <span className={s.offEv}>EV {signedBb(chosen.ev)} · off-path EV (vs raw profile, not an equilibrium value)</span>
                  )}
                </span>
                <span className={`${s.decLoss} ${r.mono}`}>{d.grade && d.lossBb != null ? (d.lossBb < 0.005 ? '0.00' : `−${d.lossBb.toFixed(2)}`) : d.score != null ? fmtMinus(d.score) : ''}</span>
              </button>
            </li>
          );
        })}
      </ol>

      {h.decisions.length > 0 && <HandReplayer hand={h} step={step} onStep={onStep} onStudy={onStudy} onDrill={onDrill} />}

      <footer className={s.foot}>
        <span className={r.faint}><Kbd keys={['J']} /> <Kbd keys={['K']} /> hands · <Kbd keys={['←']} /> <Kbd keys={['→']} /> steps</span>
        <Button size="sm" variant="danger" onClick={onDelete}>Delete hand</Button>
      </footer>
    </article>
  );
}

/**
 * §5.3 honesty of a recorded decision: 'never' when the hero's row is never reached in equilibrium (class A / C node, or
 * the row is off at an on-path node: no solver pick, EV "—"); 'raw' for class B (EV against the raw opponent profile,
 * shown dimmed with the off-path tag); null on path.
 */
export function offPathKind(d: DecisionRecord): 'never' | 'raw' | 'unknown' | null {
  if (d.offPath === 'A' || d.offPath === 'C') return 'never';
  if (d.offPath === 'B') return 'raw';
  if (d.unscored === 'offpath') return d.rowKey ? 'never' : 'unknown';
  return null;
}
