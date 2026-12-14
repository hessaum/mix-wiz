// Certificates (SPEC §5.1, D16; gotchas 10, 11, 48): file → Certificate[]. The only producer of metric labels: every label
// below is exact spec wording; CertificateBadge renders nothing else. Self-describing labels carry value '' (the badge then
// shows the label alone). Pure module. Owner: WP0b.
import type { SolutionId } from '../contracts/ids.ts';
import type { Certificate } from '../contracts/cert.ts';
import { isLegacy } from './purify.ts';
import { MW_POST_BR_CAVEAT } from '../domain/games.ts';

const nf0 = (x: number) => Math.round(x).toLocaleString('en-US');
const sign = (x: number, dp: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(dp)}`;
/** "60k" / "200k" / "30M" iteration shorthand. */
export function itShort(n: number): string {
  if (n >= 1e6 && n % 1e6 === 0) return `${n / 1e6}M`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3 && n % 1e3 === 0) return `${n / 1e3}k`;
  return nf0(n);
}
/**
 * mbb with 2 dp below 100, else whole numbers with separators ("0.39 mbb", "604 mbb", "1,139 mbb"). A positive value
 * that would round to 0.00 reads "<0.01 mbb", so it never looks like an exactly-zero certificate.
 */
export function fmtMbb(x: number): string {
  if (x > 0 && x < 0.005) return '<0.01 mbb';
  return x < 100 ? `${x.toFixed(2)} mbb` : `${nf0(x)} mbb`;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

type AnyFile = Record<string, unknown>;

function huCerts(sol: SolutionId, f: AnyFile): Certificate[] {
  const out: Certificate[] = [];
  const full = sol.src === 'full';
  const raw = num(f.exploitability_mbb);
  const pur = num(f.purified_exploitability_mbb);
  const iters = num(f.iterations);
  const src = full ? 'full tree' : 'preflop + draw';
  const shown = pur ?? raw;
  if (shown != null) {
    out.push({
      id: 'exploitability', scope: 'solution', tone: 'neutral',
      label: pur != null ? 'Exploitability (displayed strategy)' : 'Nash gap (exploitability)',
      value: fmtMbb(shown),
      qualifier: `${src}${iters != null ? ` · ${itShort(iters)} it` : ''}`,
      tooltip: pur != null
        ? `Certificate of the purified profile exactly as displayed; raw solver average ${raw != null ? raw.toFixed(4) : '—'} mbb. Each source has its own certificate (${src}).`
        : 'Exploitability of the raw solver average. Display strips < 0.1% noise client-side; the certificate refers to the raw profile.',
    });
  }
  const ev = num(f.opener_ev_bb);
  if (ev != null) {
    out.push({
      id: 'opener-ev', scope: 'solution', label: 'Opener EV', value: `${sign(ev, 3)} bb`, tone: 'neutral',
      tooltip: 'Net bb for LP over the whole hand (BB fold baseline −1.0 cash / −2.5 MTT)',
    });
  }
  if (iters != null) out.push({ id: 'iterations', scope: 'solution', label: 'CFR+ iterations', value: nf0(iters), tooltip: `${full ? 'Full-hand tree' : 'Preflop + draw solve'}: ${nf0(iters)} CFR+ iterations.` });
  const pdb = full ? true : typeof f.post_draw_betting === 'boolean' ? (f.post_draw_betting as boolean) : null;
  if (pdb != null) {
    out.push({
      id: 'post-draw', scope: 'solution', label: pdb ? 'Post-draw betting: modeled' : 'Post-draw betting: checked down', value: '',
      tooltip: pdb ? 'A post-draw betting round is solved (the file\'s `post_draw_betting`).' : 'This file models no post-draw betting: the hand is checked down after the draw.',
    });
  }
  return out;
}

function mwCerts(f: AnyFile): Certificate[] {
  const out: Certificate[] = [];
  const br = num(f.mc_br_bb);
  const positions = Array.isArray(f.positions) ? (f.positions as string[]) : [];
  const post = f.post_draw === true || (typeof f.limp === 'object' && f.limp != null && (f.limp as { post_draw_bvb?: unknown }).post_draw_bvb === true);
  if (br != null) {
    // through the BvB post-draw subgames (contract C) the sampled best response is clairvoyant: not a certificate there
    out.push({
      id: 'mc-br', scope: 'solution', label: 'Real-game exploitability (best-response)', value: `${br.toFixed(2)} bb`,
      qualifier: post ? 'max over seats · not a certificate (clairvoyant through post-draw)' : 'max over seats',
      tone: post ? 'neutral' : br < 0.5 ? 'good' : br < 2 ? 'warn' : 'bad',
      tooltip: post
        ? `Largest per-seat best-response gain (max over seats; real game, Monte Carlo). This file continues blind-vs-blind pots into a draw and a post-draw betting round. ${MW_POST_BR_CAVEAT}`
        : 'Largest per-seat best-response gain (max over seats; real game, Monte Carlo).',
    });
  }
  const gap = num(f.nash_gap_bb);
  if (gap != null) {
    out.push({
      id: 'nash-gap', scope: 'solution', label: 'Abstraction regret bound', value: `${nf0(gap * 1000)} mbb`, qualifier: 'not real-game ε', tone: 'neutral',
      tooltip: 'Mean per-seat average-regret bound inside the bucketed abstraction',
    });
  }
  const bySeat = Array.isArray(f.mc_br_by_seat) ? (f.mc_br_by_seat as number[]) : [];
  bySeat.forEach((v, i) => {
    const pos = positions[i] ?? `seat ${i + 1}`;
    out.push({
      id: `eps-${pos}`, scope: 'seat', label: `ε ${pos}`, value: `${v.toFixed(2)} bb`,
      tooltip: post
        ? `How much ${pos} could gain (bb/hand) by best-responding to the other seats' strategies (Monte Carlo estimate). Not a certificate in this file: ${MW_POST_BR_CAVEAT.charAt(0).toLowerCase()}${MW_POST_BR_CAVEAT.slice(1)}`
        : `How much ${pos} could gain (bb/hand) by best-responding to the other seats' strategies (Monte Carlo estimate).`,
    });
  });
  const inf = num(f.preflop_infosets);
  if (inf != null) out.push({ id: 'infosets', scope: 'solution', label: 'Preflop infosets', value: nf0(inf), tooltip: 'Distinct preflop information sets solved (full action tree).' });
  const it = num(f.iterations);
  if (it != null) out.push({ id: 'iterations', scope: 'solution', label: 'MCCFR iterations', value: nf0(it), tooltip: 'External-sampling MCCFR iterations.' });
  const maxIn = num(f.max_in);
  const bvb = typeof f.limp === 'object' && f.limp != null && (f.limp as { post_draw_bvb?: unknown }).post_draw_bvb === true;
  if (maxIn != null) {
    out.push({
      id: 'max-in', scope: 'solution', label: `≤${maxIn} players to the draw`, value: '',
      tooltip: bvb
        ? 'At most this many players may enter the pot. Blind-vs-blind pots (limped or raised) continue to the draw and one post-draw betting round; every other pot ends at an all-in draw-equity leaf.'
        : 'At most this many players may enter the pot; the hand ends at an all-in draw-equity leaf.',
    });
  }
  return out;
}

function rcCerts(f: AnyFile): Certificate[] {
  const out: Certificate[] = [];
  const ab = num(f.abstract_exploit_mbb);
  if (ab != null) {
    out.push({
      id: 'convergence', scope: 'solution', label: 'Convergence bound (avg regret, abstraction)', value: fmtMbb(ab), qualifier: '— not a real-game exploitability', tone: 'neutral',
      tooltip: 'Large at deep stacks (up to ≈ 1,261 mbb); not comparable with HU exploitability.',
    });
  }
  const ev = num(f.opener_ev_bb);
  if (ev != null) out.push({ id: 'opener-ev', scope: 'solution', label: 'Opener EV', value: `${sign(ev, 3)} bb`, tooltip: 'Net bb for LP over the whole hand (real-card MCCFR).' });
  const it = num(f.iterations);
  if (it != null) out.push({ id: 'iterations', scope: 'solution', label: 'MCCFR iterations', value: nf0(it), tooltip: 'Real-card MCCFR iterations (card removal included).' });
  out.push({ id: 'engine', scope: 'solution', label: 'Engine: real-card MCCFR', value: '', tooltip: 'MCCFR over real cards with a blocker-tier abstraction.' });
  return out;
}

function tdCerts(f: AnyFile): Certificate[] {
  const out: Certificate[] = [];
  const raw = num(f.exploitability_mbb);
  const pur = num(f.purified_exploitability_mbb);
  const shown = pur ?? raw;
  const legacy = isLegacy(f as { purified_exploitability_mbb?: number | null });
  if (shown != null) {
    out.push({
      id: 'exploitability', scope: 'solution', label: 'Nash gap (exploitability)', value: fmtMbb(shown),
      qualifier: legacy ? 'display purified client-side' : undefined, tone: 'neutral',
      tooltip: legacy ? 'Display strips < 0.1% noise client-side; the certificate refers to the raw profile.' : 'Certificate of the stored strategy.',
    });
  }
  const ev = num(f.opener_ev_bb);
  if (ev != null) out.push({ id: 'sb-ev', scope: 'solution', label: 'SB EV', value: `${sign(ev, 3)} bb`, tooltip: 'Net bb for the SB over the whole hand (SB fold = −0.50).' });
  const it = num(f.iterations);
  if (it != null) out.push({ id: 'iterations', scope: 'solution', label: 'CFR iterations', value: nf0(it), tooltip: 'CFR iterations of the fixed-limit solve.' });
  const cap = num(f.cap);
  if (cap != null) out.push({ id: 'cap', scope: 'solution', label: `Cap ${cap} raises`, value: '', tooltip: 'Fixed limit: betting is capped after this many raises per street.' });
  const late = num(f.late_draws);
  if (late != null) out.push({ id: 'draw-model', scope: 'solution', label: `Draw model: ${late} draw (later draws pat)`, value: '', tooltip: 'Pat-only (late_draws = 1 abstraction)' });
  return out;
}

/**
 * Certificates of a loaded solution file (§5.1). For td pass the summary file (or the walk file, which carries the same
 * certificate fields except `cap` / `late_draws`).
 */
export function certificatesFor(sol: SolutionId, file: unknown): Certificate[] {
  if (file == null || typeof file !== 'object') return [];
  const f = file as AnyFile;
  switch (sol.family) {
    case 'hu': return huCerts(sol, f);
    case 'mw': return mwCerts(f);
    case 'rc': return rcCerts(f);
    case 'td': return tdCerts(f);
  }
}

/** Equity research certificate ("40,000 samples per cell"). */
export function researchCertificate(samples: number): Certificate {
  return { id: 'research-samples', scope: 'node', label: `${nf0(samples)} samples per cell`, value: '', tooltip: 'Class average vs N opponents drawing k — not specific to this spot or depth.' };
}

/** How the lab run that produced a result ended (labCertificate's qualifier). */
export interface LabRunState {
  /** The run is still producing estimates. */
  running?: boolean;
  /** The run was stopped by the user: the sample budget it had (MC "stopped at N of M samples"). */
  stoppedOf?: number;
  /** An exact enumeration ended before every runout was counted (stopped, or the time budget ran out). */
  partial?: boolean;
}

/**
 * Lab result certificate (§2.8, §5.4): "Monte Carlo · N samples · ±x%" / "Exact · N runouts" / "Tier model". The
 * qualifier says when the numbers are not final (running, stopped, partial enumeration) or carry no ± yet; the tooltip
 * names the method's limits.
 */
export function labCertificate(r: { method: 'exact' | 'mc' | 'tier-model'; samples: number; se: number | null }, run: LabRunState = {}): Certificate {
  const base = { id: 'lab-method', scope: 'node' as const, value: '' };
  if (r.method === 'mc') {
    const pm = r.se != null ? ` · ±${(r.se * 100).toFixed(2)}%` : '';
    const stopped = run.stoppedOf != null && !run.running;
    const qualifier = run.running ? 'running' : stopped ? `stopped at ${nf0(r.samples)} of ${nf0(run.stoppedOf as number)}` : r.se == null ? 'no ± yet (too few samples)' : undefined;
    return {
      ...base, label: `Monte Carlo · ${nf0(r.samples)} sample${r.samples === 1 ? '' : 's'}${pm}`, qualifier, tone: stopped || (r.se == null && !run.running) ? 'warn' : undefined,
      tooltip: `Random runouts; ± is one standard error.${stopped ? ' The run was stopped before its sample budget, so the estimate is partial.' : ''}`,
    };
  }
  if (r.method === 'exact') {
    const partial = !!run.partial && !run.running;
    return {
      ...base, label: `Exact · ${nf0(r.samples)} runout${r.samples === 1 ? '' : 's'}`, qualifier: run.running ? 'enumerating' : partial ? 'partial enumeration' : undefined, tone: partial ? 'warn' : undefined,
      tooltip: partial ? 'The enumeration ended before every runout was counted (stopped or out of time): these numbers are not exact.' : 'Every runout enumerated.',
    };
  }
  return { ...base, label: 'Tier model', qualifier: 'no card removal', tooltip: 'Tier-vs-tier showdown share (card_model.equity.share); no card removal, no later betting.' };
}

/** True when a solution's certificates say its post-draw round is checked down (the file's `post_draw_betting` is false). */
export function checkedDown(certs: readonly Certificate[] | null | undefined): boolean {
  return !!certs?.some((c) => c.id === 'post-draw' && /checked down/.test(c.label));
}
