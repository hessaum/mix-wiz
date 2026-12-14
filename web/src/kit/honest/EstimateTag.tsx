// EstimateTag (SPEC §3.3, §5.4): a small, focusable tag that marks modelled, estimated, pooled, borrowed or previewed
// numbers. The tooltip text defaults to the §5.4 wording for the kind; `detail` replaces it for a specific situation
// (e.g. the hu/pre draw note or a Monte Carlo SE). Owner: WP2.
import type { EstimateTagProps } from '@contracts';
import { Tooltip } from '@ds';
import s from './honest.module.css';

type Kind = EstimateTagProps['kind'];

/** Short chip text per kind. */
export const ESTIMATE_LABEL: Record<Kind, string> = {
  model: 'model', research: 'research', est: 'est.', mc: 'Monte Carlo', exact: 'exact', approx: '≈ approx', pooled: 'pooled',
  examples: 'examples', preview: 'Preview', borrowed: 'borrowed',
};

/** Default explanation per kind (§5.4). */
export const ESTIMATE_TEXT: Record<Kind, string> = {
  model: 'From the card model (draw-outcome table); ignores card removal.',
  research: 'Class average vs N opponents drawing k — not specific to this spot or depth (equity_research table).',
  est: 'Estimated value: derived from the solution, not stored in it.',
  mc: 'Monte Carlo estimate: sampled, with a standard error.',
  exact: 'Exact: every outcome enumerated.',
  approx: '≈ share × 2,598,960 (no card removal).',
  pooled: 'Pooled across every node of this street type.',
  examples: 'Worst-playable enumerations (canonical suits).',
  preview: 'Preflop + draw solve (60k it), shown while the full tree loads.',
  borrowed: 'Class priors borrowed from the heads-up deal distribution (same classes).',
};

export function EstimateTag({ kind, detail }: EstimateTagProps) {
  const text = detail ?? ESTIMATE_TEXT[kind];
  return (
    <Tooltip content={text}>
      <span className={s.tag} data-kind={kind} tabIndex={0} role="note" aria-label={`${ESTIMATE_LABEL[kind]}: ${text}`} data-estimate={kind}>
        {ESTIMATE_LABEL[kind]}
      </span>
    </Tooltip>
  );
}
