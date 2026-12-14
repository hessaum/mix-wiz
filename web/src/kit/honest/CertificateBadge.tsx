// CertificateBadge (SPEC §3.3, §5.1, D16): the ONLY way to render a metric label. The label, value and qualifier come
// verbatim from `data/certificates.ts`; the qualifier is part of the chip (e.g. "not real-game ε"), never hidden in the
// tooltip. Tone is shown as a dot plus text colour, never colour alone (§3.2). Owner: WP2.
import type { CertificateBadgeProps } from '@contracts';
import { Tooltip } from '@ds';
import s from './honest.module.css';

const TONE_TEXT: Record<string, string> = { good: 'good', warn: 'caution', bad: 'poor', neutral: '' };

export function CertificateBadge({ cert, compact }: CertificateBadgeProps) {
  const tone = cert.tone ?? 'neutral';
  const tip = (
    <span className={s.tip}>
      <span className={s.tipHead}>{cert.label}{cert.qualifier ? ` · ${cert.qualifier}` : ''}</span>
      <span>{cert.tooltip}</span>
      {TONE_TEXT[tone] && <span className={s.tipTone}>Rating: {TONE_TEXT[tone]}</span>}
    </span>
  );
  const aria = `${cert.label}${cert.value ? ` ${cert.value}` : ''}${cert.qualifier ? ` (${cert.qualifier})` : ''}`;
  return (
    <Tooltip content={tip}>
      <span
        className={s.cert}
        data-tone={tone}
        data-compact={compact ? '' : undefined}
        data-cert={cert.id}
        data-scope={cert.scope}
        tabIndex={0}
        role="note"
        aria-label={aria}
      >
        {tone !== 'neutral' && <span className={s.dot} aria-hidden />}
        <span className={s.certLabel}>{cert.label}</span>
        {cert.value !== '' && <span className={s.certValue}>{cert.value}</span>}
        {cert.qualifier && !compact && <span className={s.certQual}>{cert.qualifier}</span>}
        {!compact && <span className={s.info} aria-hidden>i</span>}
      </span>
    </Tooltip>
  );
}
