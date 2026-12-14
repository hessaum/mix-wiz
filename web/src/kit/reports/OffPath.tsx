// Off-path honesty in the line-based reports (§2.12, §5.3; D10): class A columns become an empty state ("no hand class
// reaches this node"), class B / C columns keep their frequencies under the amber off-path banner, with EVs dimmed and
// tagged (B) or shown as "—" (C). Owner: WP7.
import type { OffPathClass } from '@contracts';
import { EmptyState } from '@ds';
import { OffPathBanner } from '@kit/honest';
import { OFF_PATH_EV_TAG } from './lib/line.ts';
import s from './Report.module.css';

export interface OffPathItem { label: string; off: OffPathClass; actor: string }

/** §2.12 off-path A text. */
export function offATitle(actor: string): string {
  return `No hand class of ${actor || 'the actor'} reaches this node in equilibrium.`;
}
export const OFF_A_BODY = 'The line exists in the tree but is never played.';

/** Banner(s) for the off-path columns of a report; nothing when every column is on-path. */
export function OffPathNotice({ items }: { items: readonly OffPathItem[] }) {
  const b = items.filter((x) => x.off === 'B' || x.off === 'C');
  const a = items.filter((x) => x.off === 'A');
  if (!a.length && !b.length) return null;
  const many = items.length > 1;
  const cls: OffPathClass = b.some((x) => x.off === 'B') ? 'B' : 'C';
  return (
    <div className={s.section} data-test="report-offpath">
      {b.length > 0 && (
        <OffPathBanner offPath={cls} info={null}
          reason={`${many ? `${b.map((x) => x.label).join(', ')}: ` : ''}the opponent never reaches this line in the displayed strategy`} />
      )}
      {a.length > 0 && (
        <p className={s.offNote} data-offpath="A">
          <strong>{many ? `${a.map((x) => x.label).join(', ')}: ` : ''}{offATitle(a[0].actor)}</strong> {OFF_A_BODY}
          {many ? ' Those columns are shown as “—”.' : ''}
        </p>
      )}
    </div>
  );
}

/** Empty state that replaces a report body when its only column is class A. */
export function OffPathEmpty({ actor }: { actor: string }) {
  return <EmptyState icon="eye-off" title={offATitle(actor)} body={`${OFF_A_BODY} Pick a played line (for example one of the previous node’s other actions).`} />;
}

/** Small tag next to EV headers and cells of class B nodes (§5.3). */
export function OffEvTag() {
  return <span className={`${s.badge} ${s.badgeWarn}`} title={OFF_PATH_EV_TAG} aria-label={OFF_PATH_EV_TAG}>off-path EV</span>;
}

/** Column-header badge for an off-path column. */
export function OffPathBadge({ off }: { off: OffPathClass }) {
  if (off === 'on') return null;
  const text = off === 'A' ? 'never reached' : 'off-path';
  const title = off === 'A' ? `${OFF_A_BODY} No class of the actor plays into this node.` : `The opponent never reaches this line; EVs are ${off === 'C' ? 'all exactly 0 (shown as “—”)' : 'against the raw profile, not equilibrium values'}.`;
  return <span className={`${s.badge} ${s.badgeWarn}`} title={title} data-offpath={off}>{text}</span>;
}
