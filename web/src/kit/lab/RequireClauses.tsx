// "Require that" clause list (SPEC §2.8, contract EquityRequest.require): AND-ed predicates classAt / tierAfter /
// contains / drew. Trials failing any clause are rejected (the result shows the acceptance rate). OR / NOT are deferred (§6).
// Also used by the "How often…" builder.
import { useState } from 'react';
import type { Clause } from '@contracts';
import { Button, Chip, Popover } from '@ds';
import s from './lab.module.css';

export interface RequireClausesProps {
  value: Clause[];
  /** Number of players in the situation (clauses refer to P1…Pn). */
  players: number;
  onChange(v: Clause[]): void;
  /** Pre classes (slug, label) of the game, for classAt. */
  classes?: { slug: string; label: string }[];
  /** Post tier labels (m0…), for tierAfter. */
  tiers?: string[];
  /** Draw rounds available (1 single draw, up to 3 in Triple Draw). */
  rounds?: number;
  label?: string;
  addLabel?: string;
}

type Pred = Clause['pred'];
const PRED_LABEL: Record<Pred, string> = { classAt: 'class at start ∈', tierAfter: 'tier after draw ≤', contains: 'holds a rank', drew: 'drew k cards' };
const RANKS = ['A', 'K', 'Q', 'J', 'T', '9', '8', '7', '6', '5', '4', '3', '2'];
const rankVal = (r: string): number => '23456789TJQKA'.indexOf(r) + 2;
const rankTxt = (v: number): string => '23456789TJQKA'[v - 2] ?? '?';

export function clauseLabel(c: Clause, classes?: { slug: string; label: string }[], tiers?: string[]): string {
  const p = `P${c.p + 1}`;
  switch (c.pred) {
    case 'classAt': return `${p} class ∈ {${c.classes.map((x) => classes?.find((k) => k.slug === x)?.label ?? x).join(', ')}}`;
    case 'tierAfter': return `${p} after D${c.round} ≤ ${tiers?.[c.tierAtMost] ?? `m${c.tierAtMost}`}`;
    case 'contains': return `${p} holds a ${rankTxt(c.rank)}`;
    case 'drew': return `${p} drew ${c.k === 0 ? 'pat' : c.k} at D${c.round}`;
  }
}

export function RequireClauses({ value, players, onChange, classes = [], tiers = [], rounds = 1, label = 'Require that', addLabel = '+ clause' }: RequireClausesProps) {
  const [anchor, setAnchor] = useState<HTMLSpanElement | null>(null);
  const [open, setOpen] = useState(false);
  const [p, setP] = useState(Math.min(1, Math.max(0, players - 1)));
  const [pred, setPred] = useState<Pred>('drew');
  const [round, setRound] = useState(1);
  const [k, setK] = useState<0 | 1 | 2 | 3>(2);
  const [rank, setRank] = useState('7');
  const [tier, setTier] = useState(Math.min(3, Math.max(0, tiers.length - 1)));
  const [cls, setCls] = useState<string[]>([]);

  const build = (): Clause | null => {
    switch (pred) {
      case 'drew': return { p, pred, round, k };
      case 'contains': return { p, pred, rank: rankVal(rank) };
      case 'tierAfter': return { p, pred, round, tierAtMost: tier };
      case 'classAt': return cls.length ? { p, pred, classes: cls } : null;
    }
  };
  const add = () => { const c = build(); if (c) { onChange([...value, c]); setOpen(false); } };

  return (
    <div className={s.clauses}>
      <span className={s.micro}>{label}</span>
      {value.length === 0 && <span className={s.faint} style={{ fontSize: 'var(--fs-xs)' }}>no conditions</span>}
      {value.map((c, i) => (
        <span key={i} className={s.row} style={{ gap: 'var(--sp-3)' }}>
          {i > 0 && <span className={s.and}>AND</span>}
          <Chip onRemove={() => onChange(value.filter((_, j) => j !== i))}>{clauseLabel(c, classes, tiers)}</Chip>
        </span>
      ))}
      <span ref={setAnchor}>
        <Button size="sm" variant="ghost" disabled={players < 1} disabledReason="Add a player first" onClick={() => setOpen((o) => !o)}>{addLabel}</Button>
      </span>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} placement="bottom-start">
        <div className={s.builder} role="group" aria-label="New clause">
          <div className={s.builderRow}>
            <label htmlFor="rc-player">Player</label>
            <select id="rc-player" className={s.native} value={p} onChange={(e) => setP(Number(e.target.value))}>
              {Array.from({ length: players }, (_, i) => <option key={i} value={i}>P{i + 1}</option>)}
            </select>
          </div>
          <div className={s.builderRow}>
            <label htmlFor="rc-pred">Condition</label>
            <select id="rc-pred" className={s.native} value={pred} onChange={(e) => setPred(e.target.value as Pred)}>
              {(Object.keys(PRED_LABEL) as Pred[]).map((x) => <option key={x} value={x}>{PRED_LABEL[x]}</option>)}
            </select>
          </div>
          {(pred === 'drew' || pred === 'tierAfter') && (
            <div className={s.builderRow}>
              <label htmlFor="rc-round">Round</label>
              <select id="rc-round" className={s.native} value={round} onChange={(e) => setRound(Number(e.target.value))}>
                {Array.from({ length: Math.max(1, rounds) }, (_, i) => <option key={i} value={i + 1}>D{i + 1}</option>)}
              </select>
            </div>
          )}
          {pred === 'drew' && (
            <div className={s.builderRow}>
              <label htmlFor="rc-k">Cards</label>
              <select id="rc-k" className={s.native} value={k} onChange={(e) => setK(Number(e.target.value) as 0 | 1 | 2 | 3)}>
                {[0, 1, 2, 3].map((x) => <option key={x} value={x}>{x === 0 ? 'Pat (0)' : x}</option>)}
              </select>
            </div>
          )}
          {pred === 'contains' && (
            <div className={s.builderRow}>
              <label htmlFor="rc-rank">Rank</label>
              <select id="rc-rank" className={s.native} value={rank} onChange={(e) => setRank(e.target.value)}>
                {RANKS.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
          )}
          {pred === 'tierAfter' && (
            <div className={s.builderRow}>
              <label htmlFor="rc-tier">At most</label>
              <select id="rc-tier" className={s.native} value={tier} onChange={(e) => setTier(Number(e.target.value))}>
                {(tiers.length ? tiers : Array.from({ length: 10 }, (_, i) => `tier ${i}`)).map((t, i) => <option key={i} value={i}>{t}</option>)}
              </select>
            </div>
          )}
          {pred === 'classAt' && (
            <div className={s.classChips} role="group" aria-label="Classes">
              {classes.map((c) => (
                <Chip key={c.slug} selected={cls.includes(c.slug)} onClick={() => setCls(cls.includes(c.slug) ? cls.filter((x) => x !== c.slug) : [...cls, c.slug])}>{c.label}</Chip>
              ))}
            </div>
          )}
          <div className={s.builderActions}>
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button size="sm" variant="primary" disabled={pred === 'classAt' && cls.length === 0} disabledReason="Choose at least one class" onClick={add}>Add</Button>
          </div>
        </div>
      </Popover>
    </div>
  );
}
