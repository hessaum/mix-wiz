// `#/library[/about|quality|grading]` (§2.1, §5.5, §2.9.5): the solution catalog, the honest-scope text (verbatim from
// domain/games.ts), solution quality (the `quality` report; `?file=` scrolls to and highlights that file's row), and
// "How grading works", rendered from the constants of domain/grading.ts so the page can never drift from the grader.
// Owner: WP7.
import type { Grade, Route } from '@contracts';
import { useRouter } from '@app';
import {
  ACCURACY_METRICS, BEST_TOL, FREQ_INPUT_BANDS, FREQ_INPUT_SCORE, FREQ_INPUT_TVD, FREQ_INPUT_WORST, GOOD_MIN_F, GRADE_TIERS, GRADING_TERMS,
  HONEST_SCOPE, HONEST_SCOPE_TITLE, METRIC_NOTES, RNG_MODE_RULES, RNG_ORDER_BETTING, RNG_ORDER_DRAW, RNG_ROLL_MAX, RNG_ROLL_MIN, SCORE_MAX,
  SCORE_MIN, SCORE_RULES, SESSION_SCORE_RULE, SLIP_MIN_F, S_MIN_BB, S_POT_FRAC, UNSCORED_REASONS, fmtMinus,
} from '@domain';
import { GRADE_META } from '@ds';
import { CoverageTable, ModelScope } from '@kit/honest';
import { QualityReport } from '@kit/reports';
import s from './Library.module.css';

type Page = Extract<Route, { area: 'library' }>['page'];
const PAGES: { page: Page; label: string }[] = [
  { page: 'catalog', label: 'Catalog' },
  { page: 'about', label: 'About' },
  { page: 'quality', label: 'Quality' },
  { page: 'grading', label: 'How grading works' },
];

export default function LibraryRoute() {
  const { route, href } = useRouter();
  if (route.area !== 'library') return null;
  const page = route.page;
  return (
    <div className={s.page} data-test={`library-${page}`}>
      <header className={s.head}>
        <h1 className={s.h1}>Library</h1>
        <nav className={s.tabs} aria-label="Library pages">
          {PAGES.map((x) => <a key={x.page} className={s.tab} href={href({ area: 'library', page: x.page })} aria-current={x.page === page ? 'page' : undefined}>{x.label}</a>)}
        </nav>
      </header>
      {page === 'catalog' && <Catalog />}
      {page === 'about' && <About />}
      {page === 'quality' && <QualityReport params={{}} embedded focusFile={route.params?.file ?? null} />}
      {page === 'grading' && <Grading />}
    </div>
  );
}

function Catalog() {
  return (
    <section className={s.section}>
      <h2 className={s.h2}>Solution catalog</h2>
      <p className={s.p}>Every shipped solution by family and game. Depths are in big blinds; highlighted heads-up depths also have a full-hand tree (preflop, draw and post-draw betting). Select a depth to open its default report.</p>
      <CoverageTable />
      <div className={s.grid2}>
        <div className={s.card}>
          <h3 className={s.h2}>Families</h3>
          <ul className={s.list}>
            <li><strong>Heads-up NL</strong>: late position vs the big blind, single draw; highlighted depths also have a full-hand tree, preflop + draw elsewhere. Limp lines, post-draw betting and the open-jam follow each file (Library › About).</li>
            <li><strong>Multiway</strong>: full multi-size preflop MCCFR for every seat; every pot stops at an all-in draw-equity leaf, except blind-vs-blind pots in files where the small blind may complete (cash only), which play a real draw and post-draw betting round.</li>
            <li><strong>Real-card</strong>: MCCFR over real cards (card removal) with a blocker-tier abstraction.</li>
            <li><strong>Triple Draw</strong>: fixed-limit heads-up with one modeled draw; later draws pat-only. The small blind’s complete is its limp (labelled Complete).</li>
          </ul>
        </div>
        <div className={s.card}>
          <h3 className={s.h2}>Units and blinds</h3>
          <ul className={s.list}>
            <li>Blinds 0.5 / 1 bb; MTT adds a 1.5bb big-blind ante (dead money).</li>
            <li>EV is net bb for the player from the start of the hand.</li>
            <li>Triple Draw can show amounts in small bets (Settings › Units); 1 SB = 1 bb in this abstraction.</li>
          </ul>
        </div>
      </div>
    </section>
  );
}

function About() {
  return (
    <section className={s.section}>
      <h2 className={s.h2}>About the solutions</h2>
      <p className={s.scope} data-test="honest-scope"><strong>{HONEST_SCOPE_TITLE}</strong> {HONEST_SCOPE}</p>
      <p className={s.p}>Every number in Mix Wiz comes from these files. Where a view shows a model or an estimate (card-model reach, class-level card removal, research sweeps) it carries a tag saying so.</p>
      <h2 className={s.h2}>What the files model</h2>
      <p className={s.p}>Read from the shipped files themselves: which depths offer limp lines, post-draw betting and an open-jam, and the pre-draw sizes each heads-up file uses.</p>
      <ModelScope />
    </section>
  );
}

const pct = (v: number) => `${+(v * 100).toFixed(2)}%`;

function GradeName({ grade }: { grade: Grade }) {
  const m = GRADE_META[grade];
  return (
    <span>
      <span className={s.glyph} style={{ color: `var(${m.token})`, border: m.outlined ? `1px solid var(${m.token})` : undefined, background: m.outlined ? 'transparent' : `color-mix(in srgb, var(${m.token}) 18%, transparent)` }} aria-hidden>{m.glyph}</span>
      {m.label}
    </span>
  );
}

function Grading() {
  return (
    <div className={s.section} style={{ gap: 'var(--sp-7)' }}>
      <section className={s.section}>
        <h2 className={s.h2}>Grade tiers</h2>
        <p className={s.p}>Each answered decision gets one tier. EV-graded decisions use the solver EV of every action; frequency-graded decisions (solutions without per-class EV) use the solver frequencies only. Thresholds: Best within {pct(BEST_TOL)} of the top frequency, Good from {pct(GOOD_MIN_F)}, Slip from {pct(SLIP_MIN_F)}; mistake size S = max({S_POT_FRAC} · pot, {S_MIN_BB} bb).</p>
        <div className={s.tableWrap}>
          <table className={`${s.table} ${s.stackXs}`} data-test="grade-tiers">
            <thead><tr><th scope="col">Grade</th><th scope="col">EV-graded</th><th scope="col">Frequency-graded</th><th scope="col">Score</th></tr></thead>
            <tbody>
              {GRADE_TIERS.map((t) => (
                <tr key={t.grade}>
                  <th scope="row"><GradeName grade={t.grade} /></th>
                  <td data-label="EV-graded">{t.ev ?? <span className={s.dim}>not used</span>}</td>
                  <td data-label="Frequency-graded">{t.freq ?? <span className={s.dim}>not used</span>}</td>
                  <td data-label="Score" className={s.mono}>{SCORE_RULES.find((r) => r.grade === t.grade)?.formula ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className={s.tableWrap}>
          <table className={s.table}>
            <thead><tr><th scope="col">Term</th><th scope="col">Meaning</th></tr></thead>
            <tbody>{GRADING_TERMS.map((t) => <tr key={t.term}><th scope="row" className={s.mono}>{t.term}</th><td>{t.meaning}</td></tr>)}</tbody>
          </table>
        </div>
        <p className={s.p}>Scores range from {fmtMinus(SCORE_MIN)} to +{SCORE_MAX}. {SESSION_SCORE_RULE}</p>
      </section>

      <section className={s.section}>
        <h2 className={s.h2}>Frequency input</h2>
        <p className={s.p}>When you enter a mix instead of one action, the grade compares your frequencies u with the solver’s σ. <span className={s.mono}>{FREQ_INPUT_TVD}</span>; score = <span className={s.mono}>{FREQ_INPUT_SCORE}</span>.</p>
        <div className={s.tableWrap}>
          <table className={s.table} data-test="freq-bands">
            <thead><tr><th scope="col">TVD below</th><th scope="col">Grade</th></tr></thead>
            <tbody>
              {FREQ_INPUT_BANDS.map((b) => <tr key={b.grade}><td className={s.mono}>{b.below.toFixed(2)}</td><td><GradeName grade={b.grade} /></td></tr>)}
              <tr><td className={s.mono}>≥ {FREQ_INPUT_BANDS[FREQ_INPUT_BANDS.length - 1].below.toFixed(2)}</td><td>{FREQ_INPUT_WORST}</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className={s.section}>
        <h2 className={s.h2}>Accuracy metrics</h2>
        <div className={s.tableWrap}>
          <table className={`${s.table} ${s.stackXs}`} data-test="accuracy-metrics">
            <thead><tr><th scope="col">Metric</th><th scope="col">Formula</th><th scope="col">Counts</th></tr></thead>
            <tbody>{ACCURACY_METRICS.map((m) => <tr key={m.id}><th scope="row">{m.label}</th><td data-label="Formula" className={s.mono}>{m.formula}</td><td data-label="Counts">{m.scope === 'ev-graded' ? 'EV-graded decisions' : 'all graded decisions'}</td></tr>)}</tbody>
          </table>
        </div>
        <ul className={s.list}>{METRIC_NOTES.map((n) => <li key={n}>{n}</li>)}</ul>
      </section>

      <section className={s.section}>
        <h2 className={s.h2}>RNG ordering</h2>
        <p className={s.p}>With RNG on, a roll from {RNG_ROLL_MIN} to {RNG_ROLL_MAX} picks the target action: actions are ordered from most aggressive to most passive and the solver’s cumulative frequencies are laid over the roll range.</p>
        <ul className={s.list}>
          <li><strong>Betting:</strong> {RNG_ORDER_BETTING}</li>
          <li><strong>Draws:</strong> {RNG_ORDER_DRAW}</li>
          {RNG_MODE_RULES.map((r) => <li key={r.mode}><strong>{r.mode === 'high' ? 'High' : 'Low'} mode:</strong> {r.rule}</li>)}
        </ul>
      </section>

      <section className={s.section}>
        <h2 className={s.h2}>Decisions that are not scored</h2>
        <p className={s.p}>These are counted separately (“Unscored: n”), never as mistakes.</p>
        <div className={s.tableWrap}>
          <table className={s.table} data-test="unscored">
            <thead><tr><th scope="col">Reason</th><th scope="col">When</th></tr></thead>
            <tbody>{UNSCORED_REASONS.map((u) => <tr key={u.id}><th scope="row">{u.label}</th><td>{u.detail}</td></tr>)}</tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
