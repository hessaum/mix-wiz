// Compact grade mark for dense rows (glyph + label in the grade colour; never colour-only, §3.1.5). The full GradeChip
// (with tooltip and the "How grading works" link) comes from @kit/practice and is used where space allows. Owner: WP6.
import type { Grade } from '@contracts';
import { GRADE_META } from '@ds';
import s from './review.module.css';

export function GradeMark({ grade, short, unscored }: { grade: Grade | null; short?: boolean; unscored?: string }) {
  if (grade == null) {
    return <span className={s.gradeMark} data-grade="none" title={unscored ? `Unscored: ${unscored}` : 'Not graded'}><span aria-hidden>·</span>{!short && <span>{unscored ? 'Unscored' : '—'}</span>}{short && <span className={s.srOnly}>Not graded</span>}</span>;
  }
  const m = GRADE_META[grade];
  return (
    <span className={s.gradeMark} data-grade={grade} data-outlined={m.outlined ? '' : undefined} title={m.label}>
      <span className={s.gradeGlyph} aria-hidden>{m.glyph}</span>
      {short ? <span className={s.srOnly}>{m.label}</span> : <span>{m.label}</span>}
    </span>
  );
}
