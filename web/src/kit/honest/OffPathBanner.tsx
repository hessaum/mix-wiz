// OffPathBanner (SPEC §2.12, §5.3, D10): the off-path states of a Study node.
// - A (own-off): an empty state that replaces the matrix: nobody of the actor reaches this node; [Back] plus the
//   on-path sibling actions of the parent (`siblings`).
// - B (opponent-off): amber banner; EVs are against the raw profile, not equilibrium values (dimmed elsewhere).
// - C (B + all on-row EVs exactly 0): as B, EVs shown as "—".
// Props are owned by WP2 (not in SPEC §3.3). Owner: WP2.
import type { OffPathClass, NodeInfo } from '@contracts';
import { Banner, Button, Icon } from '@ds';
import s from './honest.module.css';

export interface OffPathSibling { key: string; label: string; freq: number | null; onTake(): void }

export interface OffPathBannerProps {
  offPath: OffPathClass;
  info: NodeInfo | null;
  onBack?(): void;
  /** B / C: why the line is off-path, e.g. "BB never stands pat at the draw after a single-raised pot". */
  reason?: string | null;
  /** A: on-path sibling actions of the parent node. */
  siblings?: OffPathSibling[];
}

function pct(x: number): string { return `${(x * 100).toFixed(1)}%`; }

export function OffPathBanner({ offPath, info, onBack, reason, siblings }: OffPathBannerProps) {
  if (offPath === 'on') return null;
  const actor = info?.actorLabel ?? 'the actor';
  if (offPath === 'A') {
    return (
      <div className={s.offA} role="status" data-test="offpath-a" data-offpath="A">
        <span className={s.offIcon}><Icon name="eye-off" size={24} /></span>
        <div className={s.offTitle}>No hand class of {actor} reaches this node in equilibrium.</div>
        <div className={s.offBody}>The line exists in the tree but is never played. EVs here are shown as “—” and the node is excluded from grading, the spot finder and leak stats.</div>
        {onBack && <Button variant="secondary" icon="chevron-left" kbd="Backspace" onClick={onBack}>Back</Button>}
        {siblings && siblings.length > 0 && (
          <div className={s.siblings}>
            <div className={s.sibHead}>Played from the previous node</div>
            <ul className={s.sibList}>
              {siblings.map((x) => (
                <li key={x.key}>
                  <button type="button" className={s.sibBtn} onClick={x.onTake}>
                    <span>{x.label}</span>
                    {x.freq != null && <span className={s.sibFreq}>{pct(x.freq)}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    );
  }
  const who = reason ?? 'the opponent never reaches this line in the displayed strategy';
  const body = offPath === 'C'
    ? 'Every EV of this node is exactly 0 in the export, so EVs are shown as “—”. Not gradeable.'
    : 'EVs are computed against the solver’s raw profile, not an equilibrium value, so they are dimmed. Not gradeable.';
  return (
    <div data-test="offpath-banner" data-offpath={offPath}>
      <Banner kind="warn" title={`Off-path: ${who}.`} body={body} action={onBack ? { label: 'Back', run: onBack } : undefined} />
    </div>
  );
}
