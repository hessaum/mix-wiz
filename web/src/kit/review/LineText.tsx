// A hand's line in mono tokens, streets separated by `|`, the hero's own actions emphasised. Raise sizes are shown with
// one decimal ("r6.6"); raw tokens ("r6.625") stay in URLs and records. Owner: WP6.
import type { ReactNode } from 'react';
import type { HandRecord } from '@contracts';
import { displayLineToken, handLine, isDrawToken } from '@domain';
import s from './review.module.css';

export function LineText({ hand, tokens }: { hand?: HandRecord; tokens?: string[] }) {
  const raw = tokens ?? (hand ? handLine(hand) : []);
  const line = raw.map(displayLineToken);
  const heroIdx = new Set(hand ? hand.decisions.map((d) => d.tokens.length) : []);
  const parts: ReactNode[] = [];
  line.forEach((t, i) => {
    if (i > 0 && isDrawToken(raw[i]) !== isDrawToken(raw[i - 1])) parts.push(<span key={`s${i}`} className={s.sep} aria-hidden>|</span>);
    parts.push(<span key={i} className={`${s.tok} ${heroIdx.has(i) ? s.hero : ''}`}>{t}</span>);
  });
  const label = line.length ? `Line ${line.join(' ')}` : 'No actions';
  return <span className={s.line} aria-label={label} title={line.join('-')}>{parts.length ? parts : '—'}</span>;
}
