// GradeChip (SPEC §2.9.5, §4.1): grade glyph + label in the grade colour, never colour-only. The chip is a link to
// `#/library/grading` ("How grading works"); its tooltip states the loss and the grading basis. Owner: WP5.
import type { GradeChipProps } from '@contracts';
import { GRADE_META, Tooltip } from '@ds';
import s from './practice.module.css';

const BASIS_TEXT: Record<GradeChipProps['basis'], string> = {
  ev: 'Graded by EV (class EV)',
  freq: 'Graded by frequency (no EV in this solution)',
  freqInput: 'Frequency input: graded by total variation distance',
};

/**
 * "−0.42 bb (7.6% pot)" (an unlabelled EV delta); `signed: false` gives the magnitude "0.42 bb (7.6% pot)" for text
 * that already says "EV loss" (losses under an "EV loss" label are positive everywhere, as in the session KPIs).
 * `lossPct` is in percent of the pot (grading convention). Null below 0.005 bb (no "−0.00").
 */
export function lossText(lossBb?: number | null, lossPct?: number | null, signed = true): string | null {
  if (lossBb == null || !Number.isFinite(lossBb) || lossBb < 0.005) return null;
  const bb = `${signed && lossBb > 0 ? '−' : ''}${Math.abs(lossBb).toFixed(2)} bb`;
  return lossPct != null && Number.isFinite(lossPct) ? `${bb} (${lossPct.toFixed(1)}% pot)` : bb;
}

export function GradeChip({ grade, basis, lossBb, lossPct }: GradeChipProps) {
  const m = GRADE_META[grade];
  const loss = lossText(lossBb, lossPct, false);
  const tip = (
    <span>
      <strong>{m.label}</strong>{loss ? ` · EV loss ${loss}` : ''}<br />
      {BASIS_TEXT[basis]}<br />
      <span className={s.dim}>Click: How grading works</span>
    </span>
  );
  return (
    <Tooltip content={tip}>
      <a
        className={s.gradeChip}
        data-grade={grade}
        data-outlined={m.outlined ? '' : undefined}
        href="#/library/grading"
        aria-label={`${m.label}${loss ? `, EV loss ${loss}` : ''}. How grading works`}
      >
        <span className={s.gradeGlyph} aria-hidden>{m.glyph}</span>
        <span>{m.label}</span>
      </a>
    </Tooltip>
  );
}
