// History chips (SPEC §2.8): one draw count per past draw round of a Triple Draw situation ("D1:2 D2:1"), each edited
// with [Pat|1|2|3]. In Monte Carlo a trial is rejected unless the player's policy, applied at that round, draws exactly k.
import { Segmented } from '@ds';
import s from './lab.module.css';

export interface HistoryChipsProps {
  value: (0 | 1 | 2 | 3)[];
  /** Number of past draw rounds (3 − draws remaining in Triple Draw). */
  rounds: number;
  onChange(v: (0 | 1 | 2 | 3)[]): void;
  /** Accessible name prefix, e.g. "P2". */
  label?: string;
}

const OPTS = [
  { value: 'x', label: 'any' },
  { value: '0', label: 'Pat' },
  { value: '1', label: '1' },
  { value: '2', label: '2' },
  { value: '3', label: '3' },
] as const;

export function HistoryChips({ value, rounds, onChange, label = 'Player' }: HistoryChipsProps) {
  if (rounds <= 0) return null;
  // `value` is a prefix of the rounds; "any" on round r truncates the history at r (later rounds need earlier ones)
  const set = (r: number, v: string) => {
    if (v === 'x') { onChange(value.slice(0, r)); return; }
    const next = value.slice(0, rounds);
    while (next.length < r) next.push(0);
    next[r] = Number(v) as 0 | 1 | 2 | 3;
    onChange(next);
  };
  return (
    <div className={s.history} role="group" aria-label={`${label} draw history`}>
      <span className={s.micro}>History</span>
      {Array.from({ length: rounds }, (_, r) => {
        const v = value[r];
        const disabled = r > value.length;
        return (
          <span key={r} className={s.historyRound}>
            D{r + 1}:
            <Segmented
              size="sm"
              ariaLabel={`${label} draws at D${r + 1}`}
              value={v == null ? 'x' : String(v)}
              options={OPTS.map((o) => ({ ...o, disabled: disabled && o.value !== 'x', reason: disabled ? `Set D${r} first` : undefined }))}
              onChange={(nv) => set(r, nv)}
            />
          </span>
        );
      })}
    </div>
  );
}
