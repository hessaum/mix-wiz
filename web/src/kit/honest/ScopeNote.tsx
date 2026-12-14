// ScopeNote (SPEC §3.3, §5.5): the honest-scope line in every Study footer, linking to Library › About (which renders
// the full HONEST_SCOPE text from domain/games.ts). Family-specific summary of what the numbers are. Owner: WP2.
import type { ScopeNoteProps, Family } from '@contracts';
import { useRouter } from '@app';
import { HONEST_SCOPE } from '@domain';
import s from './honest.module.css';

const LINE: Record<Family, string[]> = {
  hu: ['Class-level abstraction', 'EV = net bb for the actor from hand start (LP fold = 0, BB fold = −1.0 cash / −2.5 MTT)', 'Late-position vs big-blind subgame'],
  mw: ['Preflop multiway MCCFR solve', 'pots stop at the all-in draw-equity leaf, except blind-vs-blind pots in small-blind-complete cash files, which play post-draw betting', 'strong approximation, not a certified equilibrium'],
  rc: ['Real-card MCCFR with a blocker-tier abstraction', 'card removal included', 'no per-class EV stored', 'limp frequency and composition differ from the class-level files'],
  td: ['Fixed-limit heads-up', 'one modeled draw (later draws pat-only)', 'EV = net bb from hand start (SB fold = −0.50)'],
};

export function ScopeNote({ family }: ScopeNoteProps) {
  const { href, navigate } = useRouter();
  const to = { area: 'library', page: 'about' } as const;
  return (
    <p className={s.scope} data-test="scope-note">
      {LINE[family].map((t, i) => (
        <span key={i} className={s.scopePart}>{t}</span>
      ))}
      <a
        className={s.scopeLink}
        href={href(to)}
        title={HONEST_SCOPE}
        onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); navigate(to); }}
      >
        About these solutions
      </a>
    </p>
  );
}
