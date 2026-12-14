// Infobox (SPEC §2.3.5): acting seat and position, pot, to call, pot odds, effective stack, draw history per player,
// draws remaining / bet unit / raises left (TD), node reach per player (post space tagged model), the MTT ante note and
// the off-path badge. `[Text | Table]` switches to a seat view (one box per seat; acting seat outlined), persisted in
// prefs.infoboxMode. Clicking the opponent opens tab 2 with that seat. Owner: WP2.
import type { InfoboxProps, NodeInfo } from '@contracts';
import { usePrefs } from '@app';
import { EstimateTag } from '@kit/honest';
import { actingVerb, bb1, drawLine, effStackText, pctText, reachUnknown } from './format.ts';
import s from './Infobox.module.css';

export { actingVerb, drawLine };

const NO_PRIORS = 'No class priors ship for this game: node reach is not available.';

function OffBadge({ off }: { off: NodeInfo['offPath'] }) {
  if (off === 'on') return null;
  const text = off === 'A' ? 'Off-path A · own range empty' : off === 'B' ? 'Off-path B · opponent never here' : 'Off-path C · EV all zero';
  return <span className={s.off} data-off={off}>{text}</span>;
}

/** A seat click calls `onOpenOpponent(seat)`, so a click on BB opens BB's range even when another seat sits between (§2.3.5). */
export function Infobox({ info, onOpenOpponent }: InfoboxProps) {
  const open = (seat: number) => () => onOpenOpponent(seat);
  const { prefs, set } = usePrefs();
  const mode = prefs.infoboxMode;
  const n = info.node;
  const actorSeat = n.actor?.seat ?? null;
  const draws = drawLine(info);
  const potAfter = info.potBb;
  const toggle = (
    <div className={s.toggle} role="group" aria-label="Infobox view">
      <button type="button" aria-pressed={mode === 'text'} onClick={() => set({ infoboxMode: 'text' })}>Text</button>
      <button type="button" aria-pressed={mode === 'table'} onClick={() => set({ infoboxMode: 'table' })}>Seats</button>
    </div>
  );

  const head = (
    <div className={s.head}>
      <div className={s.title}>
        <span className={s.actor}>{info.actorLabel}</span>
        {info.position && <span className={s.pos}>{info.position}</span>}
        <span className={s.verb}>{actingVerb(info)}</span>
        {potAfter != null && <span className={s.pot}>pot <b>{bb1(potAfter)}</b></span>}
      </div>
      {toggle}
    </div>
  );

  if (mode === 'table') {
    const seats = info.reachBySeat.length ? info.reachBySeat : info.drawHistory.map((d) => ({ seat: d.seat, label: d.label, reach: NaN, model: false }));
    const bet = n.betting;
    return (
      <section className={s.box} aria-label="Node info" data-test="infobox" data-mode="table">
        {head}
        <div className={s.seats}>
          {seats.map((p) => {
            const hist = info.drawHistory.find((d) => d.seat === p.seat);
            const last = hist?.draws[hist.draws.length - 1];
            const badge = n.kind === 'draw' && p.seat === actorSeat ? 'to draw' : last == null ? null : last === 0 ? 'Stood pat' : `Drew ${last}`;
            const invested = bet?.invested[p.seat];
            const folded = bet ? !bet.active[p.seat] : false;
            const isOpp = p.seat !== actorSeat;
            const body = (
              <>
                <span className={s.seatLabel}>{p.label}</span>
                {invested != null && <span className={s.seatLine}>in <b>{bb1(invested)}</b></span>}
                {info.effStackBb != null && !bet && <span className={s.seatLine}>behind <b>{bb1(info.effStackBb)}</b></span>}
                {Number.isFinite(p.reach) && <span className={s.seatLine}>reach <b>{pctText(p.reach)}</b></span>}
                {badge && <span className={s.drawBadge} data-pending={badge === 'to draw' ? '' : undefined}>{badge}</span>}
                {folded && <span className={s.folded}>folded</span>}
              </>
            );
            return isOpp ? (
              <button key={p.seat} type="button" className={s.seat} onClick={open(p.seat)} data-seat={p.seat} title={`Open ${p.label}'s range (tab 2)`}>{body}</button>
            ) : (
              <div key={p.seat} className={s.seat} data-acting="">{body}</div>
            );
          })}
        </div>
        {info.anteNote && <p className={s.note}>Pot includes the 1.5bb BB ante (dead).</p>}
        <OffBadge off={info.offPath} />
      </section>
    );
  }

  const rows: { k: string; label: string; value: React.ReactNode }[] = [];
  if (info.toCallBb != null && info.toCallBb > 0) rows.push({ k: 'call', label: 'To call', value: `${bb1(info.toCallBb)} bb` });
  if (info.potOdds != null) rows.push({ k: 'odds', label: 'Pot odds', value: pctText(info.potOdds) });
  const eff = effStackText(info);
  if (eff) rows.push({ k: 'stack', label: 'Eff. stack', value: eff });
  if (draws) rows.push({ k: 'draws', label: 'Draws', value: draws });
  if (info.drawsRemaining != null) rows.push({ k: 'dr', label: 'Draws left', value: String(info.drawsRemaining) });
  if (n.betUnitBb != null) rows.push({ k: 'unit', label: 'Bet unit', value: `${bb1(n.betUnitBb)} bb` });
  if (n.raisesLeft != null) rows.push({ k: 'raises', label: 'Raises left', value: `${n.raisesLeft} of 3` });
  if (info.reachBySeat.length) {
    const model = info.reachBySeat.some((r) => r.model);
    const unknown = reachUnknown(info);
    rows.push({
      k: 'reach',
      label: 'Node reach',
      value: (
        <span className={s.reach}>
          {info.reachBySeat.map((r) => (
            r.seat === actorSeat
              ? <span key={r.seat}>{r.label} <b>{pctText(r.reach)}</b></span>
              : (
                <button key={r.seat} type="button" className={s.oppLink} onClick={open(r.seat)} data-seat={r.seat} title={`Open ${r.label}'s range (tab 2)`}>
                  {r.label} <b>{pctText(r.reach)}</b>
                </button>
              )
          ))}
          {model && !unknown && (n.notes.includes('borrowed-post-model')
            ? <EstimateTag kind="borrowed" detail="Post-draw tiers from the same game's heads-up card model; TD bucketing equality not yet verified." />
            : <EstimateTag kind="model" detail="Post-draw reach from the card model (draw-outcome table); ignores card removal." />)}
          {unknown && <EstimateTag kind="est" detail={NO_PRIORS} />}
        </span>
      ),
    });
  }
  return (
    <section className={s.box} aria-label="Node info" data-test="infobox" data-mode="text">
      {head}
      {rows.length > 0 && (
        <dl className={s.list}>
          {rows.map((r) => (
            <div key={r.k} className={s.row}>
              <dt>{r.label}</dt>
              <dd>{r.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {info.anteNote && <p className={s.note}>Pot includes the 1.5bb BB ante (dead).{n.ev ? ' EVs are larger in MTT because of the ante.' : ''}</p>}
      <OffBadge off={info.offPath} />
    </section>
  );
}
