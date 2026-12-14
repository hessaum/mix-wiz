// "What the files model" (Library › About): limp lines, post-draw betting, open-jam and the pre-draw sizes per family,
// game and format, derived from the catalog caps (`data/fileCaps.ts` → generated/caps.json) so the text describes the
// shipped files, old or new, instead of a fixed depth rule. Pure module. Owner: WP7.
import type { CatalogApi, CatalogEntry, Family, Fmt, GameSlug } from '../../contracts/index.ts';
import { HU_PRE_SIZES, huSizesLegend, huSizesOf } from '../../domain/units.ts';
import { FMT_LABEL, MW_POST_BR_CAVEAT, gameLabel } from '../../domain/games.ts';

export interface ScopeCapRow {
  family: Family;
  game: GameSlug;
  fmt: Fmt;
  depths: number[];
  limp: number[];
  postDraw: number[];
  openJam: number[];
  /** Multiway: blind-vs-blind post-draw depths. */
  postDrawBvb: number[];
  /**
   * Depths where only some of the files offer the limp (multiway rows pool 6/7/8-max, or 3/4/5-max, per game and format:
   * ADR-0021 ships the SB complete per seat count).
   */
  limpPartial: number[];
  /** Same for blind-vs-blind post-draw betting (multiway). */
  postDrawBvbPartial: number[];
}
export interface ScopeSizeRow { game: GameSlug; fmt: Fmt; depth: number; legend: string; fromFile: boolean }
export interface ModelScopeData { caps: ScopeCapRow[]; sizes: ScopeSizeRow[]; notes: { id: string; text: string }[] }

/** "10–40, 75" style compact depth list. */
export function depthList(ds: readonly number[]): string {
  return [...new Set(ds)].sort((a, b) => a - b).join(', ');
}

const uniq = (xs: number[]) => [...new Set(xs)].sort((a, b) => a - b);

/**
 * The two heads-up engines disagree on the limp (ADR-0020, "Final production"): shown in Library › About and summarized
 * in the real-card ScopeNote.
 */
export const RC_ENGINES_NOTE =
  'Real-card and class-level heads-up files are separate solves (real cards with blocker tiers vs hand classes) and they do not agree on the limp: ' +
  'how often the late position limps and which hands limp differ at many depths (e.g. 2-7 MTT, High MTT, Badeucy / Badacey Cash 50, Archie 66), ' +
  'and at some depths only one engine limps at all. Read a limp range as a property of its engine, not a settled answer (ADR-0020).';

/** Capability rows (HU pre-draw files, real-card, multiway) and the HU size table from a loaded catalog. */
export function modelScopeOf(cat: CatalogApi, games: readonly GameSlug[]): ModelScopeData {
  const caps: ScopeCapRow[] = [];
  const sizes: ScopeSizeRow[] = [];
  const entries: Record<'hu' | 'rc' | 'mw', CatalogEntry[]> = { hu: [], rc: [], mw: [] };
  for (const f of ['hu', 'rc', 'mw'] as const) {
    if (!cat.loaded(f)) continue;
    for (const g of games) for (const e of cat.list(f, { game: g })) if (f !== 'hu' || e.sol.src !== 'full') entries[f].push(e);
  }
  for (const f of ['hu', 'rc', 'mw'] as const) {
    const by = new Map<string, CatalogEntry[]>();
    for (const e of entries[f]) {
      const k = `${e.sol.game}|${e.sol.fmt}`;
      by.set(k, [...(by.get(k) ?? []), e]);
    }
    for (const [k, es] of by) {
      const [game, fmt] = k.split('|') as [GameSlug, Fmt];
      const pick = (p: (e: CatalogEntry) => boolean | undefined) => uniq(es.filter(p).map((e) => e.sol.depth));
      const partial = (p: (e: CatalogEntry) => boolean | undefined) => pick(p).filter((d) => es.some((e) => e.sol.depth === d && !p(e)));
      caps.push({
        family: f, game, fmt, depths: uniq(es.map((e) => e.sol.depth)),
        limp: pick((e) => e.caps.limp), postDraw: pick((e) => e.caps.postDraw), openJam: pick((e) => e.caps.openJam), postDrawBvb: pick((e) => e.caps.postDrawBvb),
        limpPartial: partial((e) => e.caps.limp), postDrawBvbPartial: partial((e) => e.caps.postDrawBvb),
      });
    }
  }
  for (const e of entries.hu) {
    const s = huSizesOf(e.caps.sizes);
    sizes.push({ game: e.sol.game, fmt: e.sol.fmt, depth: e.sol.depth, legend: huSizesLegend(s, e.sol.depth), fromFile: s.fromFile });
  }
  sizes.sort((a, b) => games.indexOf(a.game) - games.indexOf(b.game) || a.fmt.localeCompare(b.fmt) || a.depth - b.depth);

  const notes: { id: string; text: string }[] = [];
  const hu = entries.hu;
  const huLimpAll = hu.length > 0 && hu.every((e) => e.caps.limp);
  const huPostAll = hu.length > 0 && hu.every((e) => e.caps.postDraw);
  if (hu.length) {
    const noLimp = hu.filter((e) => !e.caps.limp);
    const spotName = (e: CatalogEntry) => `${gameLabel(e.sol.game)} ${FMT_LABEL[e.sol.fmt]} ${e.sol.depth}bb`;
    const used = 'The solver uses the limp wherever it is viable in equilibrium; where it is not, the limp column is 0%.';
    notes.push({
      id: 'hu-limp',
      text: huLimpAll && huPostAll
        ? `Heads-up: every file offers the open-limp and models a post-draw betting round, at every depth. ${used}`
        : huPostAll && noLimp.length * 4 <= hu.length
          ? `Heads-up: every file models a post-draw betting round, and every file offers the open-limp except ${noLimp.map(spotName).join(', ')}: there the limp appeared only because the big blind lacked a smaller iso raise, and it vanished once the big blind had one (an artifact of the iso sizes, ADR-0020), so it is not offered. ${used}`
          : `Heads-up: the limp and the post-draw betting round are offered only where a file says so (see the table: depths with limp lines and with post-draw betting).${huPostAll ? '' : ' Files without post-draw betting check the hand down after the draw.'}`,
    });
    const fromFile = hu.filter((e) => huSizesOf(e.caps.sizes).fromFile).length;
    const L = HU_PRE_SIZES;
    notes.push({
      id: 'hu-sizes',
      text: fromFile === hu.length
        ? 'Heads-up open sizes are chosen per depth: the late-position principle band when the best size in that band is within noise of the solver’s best, otherwise the solver’s best size. The 3-bet, 4-bet, iso and limp re-raise sizes are listed per file below.'
        : fromFile > 0
          ? `Heads-up open sizes: ${fromFile} of ${hu.length} files carry per-depth sizes (the principle band when it holds within noise, otherwise the solver’s best size); the others use the fixed lattice open ${L.open} · 3-bet ${L.threeBet} · 4-bet ${L.fourBet} · iso ${L.iso} · limp-3-bet ${L.limpThreeBet}.`
          : `Heads-up files use a fixed size lattice at every depth: open ${L.open} · 3-bet ${L.threeBet} · 4-bet ${L.fourBet} · iso ${L.iso} · limp-3-bet ${L.limpThreeBet} (sizes at or above the stack are all-in).`,
    });
    if (hu.some((e) => e.caps.openJam)) notes.push({ id: 'hu-jam', text: 'Short-stacked heads-up files also offer an open-jam at the root; the big blind then calls or folds.' });
    if (hu.some((e) => e.sol.fmt === 'mtt' && e.caps.limp)) {
      notes.push({
        id: 'hu-mtt-iso',
        text: 'MTT heads-up limping is sensitive to the big blind’s iso-raise sizes: the overall limp rate is stable, but which hands limp (in particular whether the nut pats limp) changes with the iso sizes offered. Read MTT limp ranges as depending on that abstraction choice.',
      });
    }
    const mtt = hu.filter((e) => e.sol.fmt === 'mtt');
    if (mtt.length) {
      // `sizes` is only a proxy for "solved with the fix": the ante fix shipped with per-depth sizes (ADR-0020).
      const fixed = mtt.filter((e) => huSizesOf(e.caps.sizes).fromFile).length;
      const bug = 'raise-war fold terminals (3-bet / 4-bet / jam fold lines, reachable from both the open and the limp lines) did not charge the big blind’s 1.5bb ante, so the MTT game was not constant-sum';
      notes.push({
        id: 'hu-ante',
        text: fixed === mtt.length
          ? `MTT heads-up files carry per-depth sizes, which shipped with an engine fix: before it, ${bug}.`
          : fixed > 0
            ? `MTT heads-up: ${fixed} of ${mtt.length} files carry per-depth sizes, which shipped with an engine fix (before it, ${bug}); the others predate the fix and carry that error.`
            : `MTT heads-up files predate an engine fix: ${bug}. They carry that error until they are re-solved.`,
      });
    }
  }
  const mw = entries.mw;
  if (mw.length) {
    const limp = mw.filter((e) => e.caps.limp);
    const bvb = mw.filter((e) => e.caps.postDrawBvb || e.caps.postDraw);
    const sized = mw.filter((e) => e.caps.openSizesBySeat);
    // counts per format come from the files (caps index), never a fixed number: which cash spots ship the SB complete
    // changes with every re-solve
    const cash = mw.filter((e) => e.sol.fmt === 'cash');
    const mttMw = mw.filter((e) => e.sol.fmt === 'mtt');
    const limpCash = limp.filter((e) => e.sol.fmt === 'cash');
    const limpMtt = limp.filter((e) => e.sol.fmt === 'mtt');
    const fmtCounts = [
      cash.length ? `${limpCash.length} of ${cash.length} cash` : null,
      limpMtt.length ? `${limpMtt.length} of ${mttMw.length} MTT` : null,
    ].filter(Boolean).join(', ');
    const bvbIsLimp = bvb.length === limp.length && bvb.every((e) => e.caps.limp);
    notes.push({
      id: 'mw-limp',
      text: limp.length
        ? `Multiway limping: only the small blind may complete when folded to${limpMtt.length ? '' : ', and only in cash'} (${fmtCounts} multiway files offer it). No seat before the small blind limps${limpMtt.length ? '' : ' and MTT multiway has no limp'}: those variants were degenerate or did not converge, so they are not offered.`
        : 'Multiway files do not offer a limp: every seat opens with a raise or folds.',
    });
    notes.push({
      id: 'mw-post',
      text: bvb.length
        ? `Multiway post-draw betting: in ${bvb.length} of ${mw.length} files${bvbIsLimp ? ' (those with the small-blind complete)' : ''} every blind-vs-blind pot, limped or raised, continues into a draw and one heads-up post-draw betting round; every other multiway pot ends at the all-in draw-equity leaf. In those files the Monte Carlo best-response gap (mc_br) is not a certificate. ${MW_POST_BR_CAVEAT}`
        : 'Multiway pots stop at the all-in draw-equity leaf: no post-draw betting is modeled in any multiway file.',
    });
    // ADR-0021: below 40bb the principle band is 2.0 + jam; the second size 2.2 was added to keep two raise sizes per seat
    const shortExtra = sized.filter((e) => e.sol.depth < 40 && Object.values(e.caps.openSizesBySeat ?? {}).some((xs) => xs.some((x) => Math.abs(x - 2.2) < 1e-9)));
    notes.push({
      id: 'mw-sizes',
      text: sized.length
        ? `Multiway open sizes: ${sized.length === mw.length ? `all ${mw.length}` : `${sized.length} of ${mw.length}`} files use two in-band open sizes per seat (from the open-size principles for that seat and depth)${sized.length === mw.length ? '' : '; the others offer raise 2 and raise 3 at every seat'}.${shortExtra.length ? ` Below 40bb the principle band is 2.0 plus the open-jam; the 2.2 size ${shortExtra.length === 1 ? 'that file' : `those ${shortExtra.length} files`} also offer${shortExtra.length === 1 ? 's' : ''} is an added candidate outside that band (kept so every seat has two raise sizes), a size the solver may use, not a recommended size (ADR-0021).` : ''}`
        : 'Multiway files offer two open sizes (raise 2 and raise 3) at every seat.',
    });
  }
  const rc = entries.rc;
  if (rc.length) {
    const l = rc.filter((e) => e.caps.limp).length;
    notes.push({ id: 'rc-limp', text: l ? `Real-card heads-up: ${l} of ${rc.length} files offer the open-limp (class-level tables).` : 'Real-card heads-up files do not offer a limp.' });
    if (l && hu.some((e) => e.caps.limp)) {
      notes.push({ id: 'rc-engines', text: RC_ENGINES_NOTE });
    }
  }
  notes.push({ id: 'td-complete', text: 'Triple Draw: the small blind’s first-action call is the complete (its limp); Mix Wiz labels it Complete everywhere and counts it as a limp in the stats.' });
  return { caps, sizes, notes };
}
