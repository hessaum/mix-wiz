// Question chips (SPEC §2.8 QUESTIONS): toggles for the questions one Run answers. Disabled options carry a reason.
import type { Question } from '@contracts';
import { Chip } from '@ds';
import s from './lab.module.css';

export interface QuestionChipsProps {
  value: Question[];
  onChange(v: Question[]): void;
  options?: { id: Question; label: string }[];
  /** Question → reason it is unavailable in this situation. */
  disabled?: Partial<Record<Question, string>>;
}

const DEFAULT_OPTIONS: { id: Question; label: string }[] = [
  { id: 'equity', label: 'Equity' }, { id: 'tiers', label: 'Final-tier histogram' }, { id: 'eqDist', label: 'Equity distribution' },
  { id: 'bestDiscard', label: 'Best discard (P1)' }, { id: 'nextDraw', label: 'Next-draw map (P1)' }, { id: 'classTable', label: 'Class table' },
  { id: 'howOften', label: 'How often…' }, { id: 'research', label: 'Research' },
];

export function QuestionChips({ value, onChange, options = DEFAULT_OPTIONS, disabled = {} }: QuestionChipsProps) {
  const toggle = (q: Question) => {
    if (value.includes(q)) {
      const next = value.filter((x) => x !== q);
      onChange(next.length ? next : ['equity']);
    } else onChange([...value, q]);
  };
  return (
    <div className={s.questions} role="group" aria-label="Questions">
      {options.map((o) => (
        <Chip
          key={o.id}
          selected={value.includes(o.id) && !disabled[o.id]}
          glyph={value.includes(o.id) && !disabled[o.id] ? '✓' : undefined}
          disabled={!!disabled[o.id]}
          disabledReason={disabled[o.id]}
          onClick={() => toggle(o.id)}
        >
          {o.label}
        </Chip>
      ))}
    </div>
  );
}
