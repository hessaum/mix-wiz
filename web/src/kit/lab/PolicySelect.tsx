// Draw-policy select (SPEC §2.8 Policy): default (resolved per §2.8), pat, fixed k, keep (exact hands), solver σ,
// max equity, and the "heuristic" presets. The value is a DrawPolicy; `null` means the §2.8 default.
import { useId } from 'react';
import type { DrawPolicy, GameSlug, PlayerSpec } from '@contracts';
import { parseSolutionKey, solutionTitle } from '@domain';
import s from './lab.module.css';

export interface PolicySelectProps {
  value: DrawPolicy | null;
  onChange(p: DrawPolicy | null): void;
  game?: GameSlug;
  kind?: PlayerSpec['kind'];
  /** Text of the default the player would get ("max equity", "natural (pat)"). */
  defaultText?: string;
  /** Solver node offered as a policy (node players: their own node). */
  solver?: { sol: string; tokens: string[]; seat: number } | null;
  /** Kept cards of an exact hand with discards marked (offers "Keep …"). */
  keep?: string[] | null;
  disabled?: boolean;
  disabledReason?: string;
  ariaLabel?: string;
}

const HEUR: { id: 'break9' | 'neverBreak8' | 'pat10'; label: string }[] = [
  { id: 'break9', label: 'Break 9-low or worse' }, { id: 'neverBreak8', label: 'Never break 8s' }, { id: 'pat10', label: 'Pat 10-low or better' },
];
const LOWBALL: readonly GameSlug[] = ['deuce', 'a5', 'badeucy', 'badacey', 'archie', 'badugi'];

function token(p: DrawPolicy | null): string {
  if (!p) return '';
  switch (p.kind) {
    case 'pat': return 'pat';
    case 'fixed': return `f${p.k}`;
    case 'keep': return `k:${p.keep.join('')}`;
    case 'solver': return `s:${p.sol}:${p.tokens.join('-')}:${p.seat}`;
    case 'maxEquity': return 'max';
    case 'natural': return 'nat';
    case 'heuristic': return `h:${p.id}`;
  }
}

export function PolicySelect({ value, onChange, game = 'deuce', kind = 'classes', defaultText, solver, keep, disabled, disabledReason, ariaLabel = 'Draw policy' }: PolicySelectProps) {
  const id = useId();
  const opts: { v: string; label: string; policy: DrawPolicy | null; group?: string }[] = [
    { v: '', label: `Default: ${defaultText ?? (kind === 'hand' ? 'max equity / pat' : 'natural')}`, policy: null },
    { v: 'pat', label: 'Stand pat', policy: { kind: 'pat' } },
    { v: 'f1', label: kind === 'hand' ? 'Fixed: draw 1 (best card)' : 'Fixed: draw 1', policy: { kind: 'fixed', k: 1 } },
    { v: 'f2', label: kind === 'hand' ? 'Fixed: draw 2 (best pair)' : 'Fixed: draw 2', policy: { kind: 'fixed', k: 2 } },
    { v: 'f3', label: kind === 'hand' ? 'Fixed: draw 3 (best three)' : 'Fixed: draw 3', policy: { kind: 'fixed', k: 3 } },
  ];
  if (kind !== 'hand') opts.push({ v: 'nat', label: 'Natural (class draw)', policy: { kind: 'natural' } });
  if (kind === 'hand') opts.push({ v: 'max', label: 'Max equity (nested MC)', policy: { kind: 'maxEquity' } });
  if (keep && keep.length) opts.push({ v: `k:${keep.join('')}`, label: `Keep ${keep.join(' ')}`, policy: { kind: 'keep', keep } });
  if (solver) {
    const sol = parseSolutionKey(solver.sol);
    opts.push({ v: `s:${solver.sol}:${solver.tokens.join('-')}:${solver.seat}`, label: `Solver σ: ${sol ? solutionTitle(sol) : solver.sol} · ${solver.tokens.join('-') || 'root'}`, policy: { kind: 'solver', ...solver } });
  }
  if (LOWBALL.includes(game)) for (const h of HEUR) opts.push({ v: `h:${h.id}`, label: `${h.label} (heuristic)`, policy: { kind: 'heuristic', id: h.id }, group: 'heuristic' });
  const cur = token(value);
  if (cur && !opts.some((o) => o.v === cur) && value) opts.push({ v: cur, label: cur, policy: value });
  return (
    <span className={s.policyLine}>
      <label className={s.policyLabel} htmlFor={id}>Policy</label>
      <select
        id={id}
        className={s.native}
        value={cur}
        aria-label={ariaLabel}
        disabled={disabled}
        title={disabled ? disabledReason : undefined}
        onChange={(e) => onChange(opts.find((o) => o.v === e.target.value)?.policy ?? null)}
      >
        {opts.filter((o) => !o.group).map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
        {opts.some((o) => o.group) && (
          <optgroup label="Heuristic presets (not solver output)">
            {opts.filter((o) => o.group).map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
          </optgroup>
        )}
      </select>
    </span>
  );
}
