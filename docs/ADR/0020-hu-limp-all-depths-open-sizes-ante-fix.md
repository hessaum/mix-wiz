# ADR-0020: HU limp + post-draw at every depth, swept open sizes, two BB iso sizes (big iso per spot), open-jam, MTT ante-refund fix

**Status:** accepted and deployed — production profile (`TreeConfig::recommended`, now the default) · **Date:** 2026-12-07
(supersedes the 2026-12-06 probe draft; corrections to that draft are listed at the end). The shipped data
(72 vector, 72 real-card and 42 full-hand files, all on the BB 3-bet lattice L, plus a rebuilt
`high_humc_pre.bin`) is described in **"Final production (deployed 2026-12-08)"**; where an earlier
section's numbers differ from it, that section describes a superseded tree and says so.

## Context

The user asked for limping "at every game / variation / stack depth, where viable in GTO", and for
NL open sizes following late-position principles where they hold within noise (the HU opener is
a late-position player). Binding decisions:

- **Limp**: offer it everywhere it is viable — the solver uses it in a converged solve of a tree that
  can play the limped pot (post-draw betting wherever the limp is offered), and the strongest
  classes do not trap-limp purely because of an abstraction artifact. Where it is offered but
  unused (~0%) it stays offered and is reported.
- **Open size**: late-position bands — cash 200/150/100/50: 2.0–2.3; cash 25: 2.0; MTT
  100/75/50/40: 2.2–2.3; MTT 30: 2.0–2.2; MTT 20/10: 2.0 + open-jam. Sweep
  {2.0, 2.2, 2.3, 2.5, 2.75, 3.0, 3.5, 4.0} (+ open-jam at ≤25bb); pick the in-band best if
  `EV(best) − EV(in-band best) ≤ tol`, `tol = max(1 mbb, 2 × max(raw, purified)
  exploitability of the two solves)`, else the solver's best; extend upward (+0.5) while the
  largest size is best.

Before this ADR the HU tree hard-wired open 2.5 at every depth, limp + post-draw betting only at
≥50bb (ADR-0019), a single BB iso size (4.5, re-raise 13) and no open-jam.

## Decision

1. **`TreeConfig`** (`deuce-game/src/config.rs`) carries the tree shape. `TreeProfile::from_env()`
   now defaults to **`Recommended`**; `DEUCE_HU_TREE=legacy` rebuilds the pre-study shape.
   `TreeConfig::recommended_for(game, spot)` = `recommended_sizes_for(game, spot)` + post-draw
   betting at every depth + the limp wherever viable (`recommended_limp_for`: every spot except
   Archie MTT 10) + open-jam at ≤25bb. It is used by `export.rs` (2-7),
   `variant_export.rs`, `fullhand_export.rs` and `hu-probe`.
2. **Re-raise ladder scaled with the open** (`BetSizes::with_scaled_ladder`): 3-bet to 3.4× the
   open, 4-bet to 2.235× the 3-bet, rounded to 0.1bb (8.5 / 19.0 at an open of 2.5); 5-bet = jam.
   **BB 3-bet lattice over the open** (`BetSizes::with_rich_three_bets`, `extra_three_bets`,
   `three_bet_ladder()`; see "BB 3-bet lattice"): besides the 3.4× 3-bet the BB may 3-bet small
   to **2.5×** the open (its own 4-bet at 2.235× that 3-bet) and **jam** (offered wherever 3.4×
   the open is below the stack: every production spot except Archie MTT 10, where the 3.4×
   3-bet of the 3.5 open is already the all-in). Facing the jam the opener has
   fold / call only. Tree labels `opener-vs-3bet` (3.4×), `opener-vs-3bet-small`,
   `opener-vs-3bet-jam` (`opener-vs-3bet-big`, a 4.5× 3-bet, exists for study controls only).
   `with_scaled_ladder` rescales the extra 3-bets with the open, so the lattice is a pure
   function of (game, spot, open): `recommended_sizes_with_open`.
3. **Two BB iso sizes over a limp, big iso chosen per spot** (`BetSizes::with_two_isos`,
   `with_big_iso`, `recommended_big_iso_for`, `extra_isos`, `iso_ladder()`): a ~pot iso and a
   big iso, each with its own limper re-raise at ~2.9× the iso (0.5bb rounding). Default: cash
   3.5 / 6.0 (re-raise 10.0 / 17.5), MTT 5.0 / 9.0 (14.5 / 26.0); at ≤25bb the big iso is the
   **jam** (no re-raise exists over it). The big iso is the BB's choice, so each MTT spot above
   25bb ships the two-size lattice that is better for the BB: **{5, 14}** (re-raise 40.5, i.e.
   the all-in at ≤40bb) at 2-7 MTT 100/75/30, Badeucy MTT 40/30 and Badacey MTT 40/30, and {5, 9}
   elsewhere (see "Per-spot big iso"). Contract A allows two sizes, and either lattice fits it.
   Tree labels: `opener-vs-iso` (small), `opener-vs-iso-big` (big), `opener-vs-iso-3` (study
   controls only).
4. **Open size per game and depth** = the swept table hard-coded in
   `recommended_open_to_for(game, spot)` (single source of truth; `recommended_sizes_for` derives
   the whole pre-draw lattice from it for the HU range, full-hand and real-card exporters).
5. **Open-jam at ≤25bb** (`bb-vs-openjam`: BB fold / call).
6. **Bug fix — MTT raise-war folds refunded the BB ante** (from the probe; kept). `o:fold-v3b`,
   `bb:fold-v4b` and `o:fold-vjam` used hand-rolled nets that did not charge the BB its 1.5bb ante,
   so those terminals summed to `dead + ante` instead of `dead`: the MTT game was not constant-sum.
   `o:fold-vjam` is also reached **from the limp line** (limp → iso → re-raise → BB jam → limper
   folds), so the limp line carried the bug too — not only the open line. All three now use
   `fold_nets`; `DEUCE_HU_ANTE_COMPAT=1` reproduces the old nets. A unit test checks that every
   terminal of every production tree (12 depths × cash/MTT, plus a forced open-jam + 3-iso control
   and the legacy shape) sums to the dead money. humc uses `fold_nets` everywhere; multiway was
   fixed in ADR-0016.
7. **Export contract** (data contract A/B): RangeFile and full-hand files carry a top-level
   `sizes` object `{open_to, three_bet_to, four_bet_to, iso_to: [small, big], iso_3bet_to,
   iso_big_3bet_to, open_jam}` (nominal, uncapped; the big iso is `depth_bb` when it is the jam).
   **Additive 3-bet keys** (all optional; absent = the single-3-bet tree): `sizes.three_bet_small_to`,
   `sizes.four_bet_small_to` (nominal 2.5× 3-bet and its 4-bet), `sizes.three_bet_jam: true` (the
   BB may jam over the open; the all-in is `depth_bb`), and study-only `three_bet_big_to` /
   `four_bet_big_to`. `ranges.bb_3bet` rows gain `3bet_small` and `3bet_jam` next to `fold / call
   / 3bet`; new tables `ranges.opener_vs_3bet_small` (`{fold, call, 4bet}`) and
   `ranges.opener_vs_3bet_jam` (same columns, `4bet` always 0). humc writes the same keys;
   full-hand files add `3bet_small` and `jam` actions at `bb-vs-open` and the matching
   opener-vs-3bet nodes.
   `iso_big_3bet_to` is an addition to the agreed contract (which has one `iso_3bet_to`): it is the
   nominal `3bet` "to" of `ranges.opener_vs_iso_big` (capped at `depth_bb` by the web, e.g. 40.5
   is the all-in at 30/40bb). It is **omitted** when the big iso is the all-in (`iso_to[1] >=
   depth_bb`, every ≤25bb spot): no re-raise exists there and that table's `3bet` column is 0.
   The web must treat the key as optional. `ranges.bb_vs_limp` rows are `{check, iso, iso_big}`, `ranges.opener_vs_iso` /
   `opener_vs_iso_big` are `{fold, call, 3bet}`, `ranges.bb_vs_openjam` `{fold, call}`, `rfi` rows
   `{fold, open, limp[, jam]}`. `open_to_bb` (probe-only) is replaced by `sizes`. Legacy-shape
   exports omit `sizes` and stay byte-identical (cash). Exporters write to `MIXWIZ_OUT_DIR` when
   set (`solve-all`, `solve-variant`, `fullhand`); `MIXWIZ_SKIP_RESEARCH=1` skips the
   tree-independent equity-research side files.

## Evidence (60,000 CFR+ iterations per solve = production; all 6 games × 12 depths)

Raw data: `scratchpad/limp/final/` (`sweep.jsonl`, `ext.jsonl`, `limpoff.jsonl`,
`fixed85.jsonl`, `iso*.jsonl`; full EV table `hu_sizes.md`) and, for the per-spot big iso and the
re-checks it triggered, `scratchpad/limp/isofix/` (`iso514_*.jsonl`, `j*_resweep*.jsonl`,
`j*_ctl.jsonl`, `limpoff2.jsonl`; tables `iso_pick.md`, `resweep.md`, `limp_table.md`,
`limp_verdicts.json`). Every solve of this single-3-bet sweep converged: raw
exploitability ≤0.12 mbb; purified (displayed) profile ≤3.1 mbb, so `tol` is 1.0–6.3 mbb (the
lattice-L re-sweep: raw ≤0.20, purified ≤4.4; the shipped files: raw ≤0.20, purified ≤2.15).

### Open sizes (the shipped table)

| game | cash 200 | 150 | 100 | 50 | 25 | MTT 100 | 75 | 50 | 40 | 30 | 20 | 10 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| deuce | 3 | 3 | 3 | 3 | 2.75 | 5 | 5.5 | 5 | 5 | 4 | **2** | **2** |
| a5 | 2.75 | 2.75 | 2.75 | 2.75 | 2.75 | 4 | 4 | 4 | 4 | 4 | 3.5 | **2** |
| high | **2** | **2** | **2** | **2** | **2** | **2.3** | 2.5 | 2.5 | **2.3** | 2.5 | 2.5 | 2.5 |
| badeucy | 4 | 4 | 3.5 | 4 | 3.5 | 6.5 | 6.5 | 6.5 | 4.5 | 6 | **2** | **2** |
| badacey | 4 | 4 | 4 | 3.5 | 3.5 | 6 | 4.5 | 6 | 4.5 | 7 | **2** | **2** |
| archie | **2.2** | **2.2** | **2.2** | **2.2** | **2** | 3.5 | 3.5 | 3.5 | 3.5 | 3.5 | 3.5 | 3.5 |

This is the table under the production BB 3-bet lattice (3.4× + 2.5× + jam); it replaced the
single-3-bet table at 24 of 72 spots (listed in "BB 3-bet lattice" below). The bullets in this
section describe the single-3-bet sweep; their qualitative conclusions hold under the new
lattice, and their spot-level numbers are superseded where that section says so.
**Bold** = the user's band holds within tol (19 of 72 spots). Elsewhere the in-band best costs
more than tol and the solver's best ships:
- **5-card high**: the band is the solver's best in cash (2.0 at every depth) and within tol at
  MTT 100/75/40 (2.3 vs best 2.5: 1.7 / 2.4 / 0.6 mbb). MTT 50/30/20/10 keep 2.5 (in-band costs
  2.5 / 6.0 / 34.8 / 22.2 mbb).
- **Archie**: band holds in cash (2.0–2.3, the solver's best); MTT prefers 2.75–3.5 (in-band costs
  22–114 mbb).
- **2-7, A-5, Badeucy, Badacey**: the solver goes *larger* than the band everywhere the sized open
  is used: cash 2.75–4.0 (in-band costs 17–68 mbb), MTT 3.5–7.0 (in-band costs 26–112 mbb; A-5
  MTT 20 ships 3.5), where the opener also limps (26–82% in this sweep, 17–88% in the shipped
  lattice-L files) and the open range is a polarized minority. At ≤20bb MTT the
  open-jam dominates (deuce MTT 10, a5 MTT 10, badeucy/badacey MTT 20/10 jam 67–86% and never use
  the sized open), so the in-band 2.0 costs 0 and ships. deuce MTT 20 is the edge case: best 4.0
  vs in-band 2.0 is 1.17 mbb against tol 1.00 (jam 41%, limp 22%, sized open 6%).
- The EV curve is flat near the top, so neighbouring depths can pick different sizes (badeucy cash
  100 = 3.0 vs 4.0 at 150/50; a5 MTT 50 = 6.5 vs 4.0–5.0 around it). These are the rule applied to
  near-ties, not structure.
- Open-jam at cash 25 is unused (0%) except badacey (3.6%); it stays offered.
- **Re-check after the per-spot big iso** (`isofix/resweep.md`): at the 7 spots whose big iso
  became 14bb, the opens around the pick (±0.5, the in-band best, extended upward while the
  largest was best) were re-solved with {5, 14}. Each open is valued with the lattice that is
  better for the BB at that open (the lower opener EV of {5, 9} and {5, 14}), and the pick moves
  only if another open beats it by more than tol. Two picks moved: **2-7 MTT 30 4.5 → 4.0**
  (+3.0 mbb; 3.5 and 4.5 are lower) and **Badacey MTT 30 4.0 → 7.0** (+7.0 mbb; with {5, 14}
  the curve rises 864.0 / 864.1 / 864.3 / 866.4 / 869.5 / 870.3 / 871.0 / 869.5 mbb at
  4.0 … 7.5, and {5, 9} is higher at every one of those opens, so it is not the BB's lattice
  there). The other five keep their size: 2-7 MTT 100 (5.0 is +0.1 mbb, inside tol), 2-7
  MTT 75, Badeucy MTT 40/30, Badacey MTT 40. In-band costs stay 20–65 mbb, far above tol. At
  the 23 spots that keep {5, 9} the sweep stands: there {5, 9} is the BB's better lattice at the
  pick, so valuing other opens by the BB's better lattice can only lower them.

**Robustness control — fixed 8.5/19 ladder vs the scaled production ladder** (same tree otherwise):

| spot | fixed 8.5/19: best | scaled: best | in-band 2.3 cost, fixed / scaled (mbb) |
|---|---|---|---|
| deuce cash 100 | 4.0 (still rising at 4.0) | 3.0 (interior peak) | 48.5 / 33.2 |
| deuce MTT 40 | 4.0 (still rising) | 4.5 (= 5.0) | 93.9 / 57.4 |
| a5 cash 100 | 3.5 (2.75 within 2.0) | 2.75 | 15.2 / 18.7 |
| a5 MTT 40 | 4.0 (still rising) | 5.0 | 81.4 / 112.5 |

The conclusion "the band costs far more than tol for 2-7 / A-5" holds under both ladders; the
exact best size is ladder-dependent (a fixed 3-bet makes large opens artificially cheap to defend
against, hence the monotone curves). The scaled ladder removes that confound and ships.

### BB 3-bet lattice: are the large opens an artifact of one 3-bet size?

The first release gave the BB one 3-bet over the open (3.4×). Large MTT opens could then be
exploiting a BB that cannot 3-bet small or jam. Raw data and per-open EV tables:
`scratchpad/limp/final/hu_3bet_robust.txt` (all lattices, BB action frequencies per open, the
full 72-spot table); solves in `scratchpad/limp/hu3bet/{out,outc,full}/`. Same rule and tol as
the open-size sweep; "BB gain" = EV(single 3-bet) − EV(richer lattice) at the same open, in mbb.

**Step 1 — 18 spots** (the deep/large-open spots plus controls in every game), (a) shipped single
3-bet vs (b) 3.4× + 2.5× (+ jam at MTT ≤40bb):
- The pick moves beyond tol at **4 of 18** spots: 2-7 MTT 40 4.5 → 5.0 (gap 2.12 vs tol 1.33),
  **A-5 MTT 50 6.5 → 4.0** (17.1 vs 1.63; the BB gains 50 mbb at 6.5, i.e. the 6.5 open only paid
  against the single 3-bet), Badeucy MTT 50 5.0 → 6.5 (1.47 vs 1.00), 2-7 MTT 20 4.0 → in-band 2.0
  (the in-band cost falls from 1.17 to 0.18 mbb, inside tol 1.0).
- The BB uses the small 3-bet where the open is large (A-5 MTT 50: 20%, 2-7 MTT 40: 15%) and the
  jam at ≤40bb (6–19%). In 2-7 / 5-card high / Badacey cash the extra sizes are unused (0%) and EV
  is unchanged. The BB's gain reaches 61 mbb (A-5 MTT 30) and 39 mbb (Archie MTT 75: the jam).

**Step 2 — controls** on top of (b): (c1) + a big 4.5× 3-bet: **0 of 21** picks change, BB gain
≤13 mbb (5-card high MTT 50: 13.1, Badeucy cash 200: 10.0). (c2) + the 3-bet jam at MTT 75/50:
changes 2-7 MTT 50 (5.5 → 5.0, 2.76 vs 1.89) and is worth up to **69 mbb** to the BB at Archie
MTT 75 (the BB jams 31.8%), 19 mbb at A-5 MTT 50 and 15 mbb at 2-7 MTT 50. So the jam matters
at every depth, and the big 3-bet changes nothing.

**Decision: adopt L = 3.4× + 2.5× + jam (wherever 3.4× < stack) as production.** The big 3-bet
stays a study control (it would need a third non-jam 3-bet, and changes no pick).

**Step 3 — full re-sweep under L**: all 6 games × 12 depths, the same opens as the original sweep
(2.0 … 5.0 at cash and MTT 20/10, up to 7.0 at MTT 100–30; no spot had its best at the largest
size tested), 847 solves at 60k iterations. Raw exploitability ≤0.20 mbb in every solve, purified
≤4.4 mbb (≤2.15 at the picks). **24 of 72 picks change** (21 beyond tol or an in-band ↔ solver
flip; 3 move within tol because a different size is now best or in-band). Gap = EV(L pick) −
EV(L at the old pick), mbb:

| spot | old | new | gap / tol | BB uses at new pick: 3.4× / 2.5× / jam % |
|---|---|---|---|---|
| 2-7 cash 25 | 3.0 | 2.75 | 2.11 / 1.00 | 12.1 / 4.1 / 7.4 |
| 2-7 MTT 100 | 5.5 | 5.0 | 1.33 / 1.64 (within tol) | 18.7 / 0.0 / 1.1 |
| 2-7 MTT 50 | 5.5 | 5.0 | 2.76 / 1.89 | 9.2 / 7.2 / 3.4 |
| 2-7 MTT 40 | 4.5 | 5.0 | 2.12 / 1.33 | 0.0 / 15.0 / 6.5 |
| 2-7 MTT 20 | 4.0 | **2.0** | in-band cost 0.18 / 1.00 | 7.8 / 8.2 / 18.6 |
| A-5 cash 50 | 3.5 | 2.75 | 6.58 / 1.45 | 5.3 / 19.2 / 0.0 |
| A-5 cash 25 | 3.5 | 2.75 | 19.50 / 1.00 | 0.0 / 8.4 / 15.1 |
| A-5 MTT 100 | 4.5 | 4.0 | 4.90 / 4.29 | 6.7 / 19.3 / 0.8 |
| A-5 MTT 50 | 6.5 | 4.0 | 30.29 / 1.96 | 0.0 / 20.0 / 6.7 |
| A-5 MTT 40 | 5.0 | 4.0 | 10.32 / 1.91 | 0.0 / 18.4 / 6.9 |
| 5-card high MTT 75 | 2.3 | 2.5 | 2.38 / 2.30 (in-band → best) | 16.7 / 0.0 / 0.0 |
| Badeucy cash 100 | 3.0 | 3.5 | 0.63 / 1.00 (within tol) | 7.7 / 0.0 / 8.9 |
| Badeucy MTT 100 / 75 / 50 | 5.0 | 6.5 | 1.12 / 2.22 / 1.47 vs 1.00 | 5.8–13.0 / 0–7.8 / 2.8–4.3 |
| Badeucy MTT 30 | 4.5 | 6.0 | 2.18 / 1.00 | 4.6 / 2.5 / 17.9 |
| Badacey cash 50 | 2.75 | 3.5 | 0.73 / 1.00 (within tol) | 7.0 / 0.0 / 9.7 |
| Badacey MTT 100 | 5.0 | 6.0 | 2.59 / 1.21 | 0.0 / 9.4 / 8.1 |
| Badacey MTT 75 | 4.0 | 4.5 | 5.64 / 1.00 | 0.0 / 9.7 / 10.2 |
| Badacey MTT 50 | 4.5 | 6.0 | 1.35 / 1.00 | 7.8 / 7.0 / 5.6 |
| Archie cash 200 / 150 / 100 | 2.3 | **2.2** | 1.55 / 2.32 / 2.38 vs 1.24 / 1.0 / 1.0 | ~0 / ~0 / 27–32 |
| Archie MTT 40 | 2.75 | 3.5 | 29.81 / 1.37 | 3.3 / 2.4 / 28.3 |

Reading: the **direction is not uniformly "smaller"**. Where the BB answers a big open with the
2.5× 3-bet (A-5 everywhere, 2-7 MTT 50) the large opens lose value and the picks fall (A-5 MTT 50
6.5 → 4.0 is the largest move: the old 6.5 was an artifact). In Badeucy / Badacey MTT the BB's
best answer to a large open is the jam or the 3.4× 3-bet, and the picks rise (5.0 → 6.0–6.5):
there the large opens were not an artifact. Archie's BB jams ~27–32% over every non-jam open,
which tips cash 2.3 → 2.2 (still in the band). The band conclusions stand: in-band still costs
17–74 mbb at the 2-7 / A-5 / Badeucy / Badacey sized-open spots, and the in-band count is 19 of
72 (2-7 MTT 20 joins; 5-card high MTT 75 leaves).

### Per-spot big iso: {5, 9} vs {5, 14}

The big iso is the BB's option, so the shipped two-size lattice should be the one the BB does
best with. The first release used {5, 9} at every MTT spot above 25bb, and its 3-iso control
{5, 9, 14} showed the BB gaining 4–14 mbb from a 14bb iso at some spots. Contract A allows two
iso sizes, so replacing 9 with 14 fits it. Every MTT spot above 25bb (30 spots) was re-solved
with {5, 14} (re-raise 14.5 / 40.5) at its shipped open, and {5, 14} replaces {5, 9} where the
BB gains more than tol (`isofix/iso_pick.md`; EV = opener EV in bb, gain = BB gain in mbb):

| spot | open | EV {5, 9} | EV {5, 14} | BB gain | tol | ships |
|---|---|---|---|---|---|---|
| 2-7 MTT 100 | 5.5 | +0.96920 | +0.96529 | **+3.9** | 1.6 | {5, 14} |
| 2-7 MTT 75 | 5.5 | +0.96675 | +0.96079 | **+6.0** | 2.7 | {5, 14} |
| 2-7 MTT 50 | 5.5 | +0.96735 | +0.97783 | −10.5 | 1.6 | {5, 9} |
| 2-7 MTT 40 | 4.5 | +0.96614 | +0.97090 | −4.8 | 1.2 | {5, 9} |
| 2-7 MTT 30 | 4.5 → 4.0 | +0.95371 | +0.94461 | **+9.1** (+3.3 at 4.0) | 1.1 | {5, 14} |
| A-5 MTT 100 / 75 / 50 / 40 / 30 | | | | −2.8 / −0.3 / −3.8 / −4.1 / +0.4 | 1.0–3.0 | {5, 9} |
| Badeucy MTT 100 / 75 / 50 | | | | −9.5 / 0.0 / −1.1 | 1.0 | {5, 9} |
| Badeucy MTT 40 | 4.5 | +0.90886 | +0.90320 | **+5.7** | 1.0 | {5, 14} |
| Badeucy MTT 30 | 4.5 | +0.86894 | +0.86192 | **+7.0** | 1.0 | {5, 14} |
| Badacey MTT 100 / 75 / 50 | | | | −13.2 / −4.3 / −1.2 | 1.0–1.6 | {5, 9} |
| Badacey MTT 40 | 4.5 | +0.91318 | +0.90513 | **+8.1** | 1.0 | {5, 14} |
| Badacey MTT 30 | 4.0 → 7.0 | +0.87778 | +0.86402 | **+13.8** (+2.1 at 7.0) | 1.0 | {5, 14} |
| 5-card high, Archie MTT 100–30 | | | | 0.0 (no limp) | | {5, 9} |

At 9 of the other 23 spots {5, 9} is better for the BB by more than tol (by 1.1–13.2 mbb: 2-7 MTT
50/40, A-5 MTT 50/40, Badeucy MTT 100/50, Badacey MTT 100/75/50). At the rest the two lattices
tie within tol, including the 10 high / Archie spots where nobody limps. Cash
keeps {3.5, 6.0} untested: its limp is unused (0%), so the BB-vs-limp tables are off the played
path. Where the lattice changed, the open-size pick was re-checked (two moved, see "Open sizes").

### 3-iso controls: is a limp (or a nut-limp mix) a lattice artifact?

> **Pre-L evidence.** This section and "Limp viability" below were measured on the single-3-bet
> tree at the opens of that sweep. They were **not repeated** on the shipped lattice L (3.4× +
> 2.5× + jam, 24 opens moved), and the shipped limp frequencies and nut-class mixes differ from
> the numbers here (e.g. 2-7 MTT 50 limps 45% shipped vs 62% here; 2-7 MTT 20 limps pat7 and
> pat8 at 100% shipped). The shipped values are in "Final production: limp under lattice L".

Every MTT spot where the limp is used now has two 3-iso controls built on its **shipped**
lattice: one adds a smaller iso (3.5bb: {3.5, 5, 9} or {3.5, 5, 14}) and one is {5, 9, 14}
(at 20bb: {3.5, 5, jam} and {5, 9, jam}). That covers the 12 limp spots that had no control in
the first release (2-7 MTT 30; A-5 MTT 50/40/30/20; Badeucy MTT 100/75/50/40; Badacey MTT
100/75/50). Results are in the limp table below and `isofix/limp_table.md`. With the shipped
lattices:
- **Limp frequency moves ≤1.4pp in every control** except Badacey MTT 40 (71% → 65% with a 3.5bb
  iso) and A-5 MTT 30 (38% → 41% with {5, 9, 14}). No limp vanishes. (Archie MTT 10 did vanish,
  76% → 0%, and is not offered; see below.)
- **The strongest classes' limp % is unchanged (≤9pp) everywhere** except Badacey MTT 40, where pre0
  is 41% shipped and 54–56% in the controls, and pre1 is 18% vs 22–39%.
- The BB's gain from a third iso is ≤0.5 mbb (inside tol) everywhere except A-5 MTT 20 (+1.45,
  tol 1.0), Badeucy MTT 40 (+1.38, tol 1.0) and Badacey MTT 40 (+1.59, tol 1.0). Those small
  residuals are what the contract's two-size limit costs.
- For comparison, under the old {5, 9} lattice, 2-7 MTT 75 pat7 limped 94% and fell to 54% when a
  14bb iso was added. With {5, 14} shipped it is 54%, and adding 9 or 3.5 leaves it at 54%.

**Strongest-class limp vs open.** Below, *gap* is the class-average EV(limp) − EV(open) at the
root (`root_action_ev`, mbb). A class pools several buckets that can each play a pure strategy,
so a mixed class can show a gap of several mbb (2-7 MTT 50 pat8 37% limp at −11, MTT 30 pat8 37% at
−25). The gap shows how strict a 100% trap is; it is not an indifference test for a mix.
- Strict traps (100% limp, large positive gap, unchanged in every control): Badeucy MTT 30 pre0
  (+279), Badacey MTT 30 pre0 (+2308) and pre1 (+300). At its 7.0 open Badacey MTT 30 opens only
  18% of hands, and opening the nuts that large folds out the BB. 2-7 MTT 20 pat8 94% (+57) is
  also strict.
- Mixed strong classes with small gaps: 2-7 MTT 100 pat7 66% (+1.1), pat8 41% (+1.9); MTT 75 pat7
  54% (−2.0), pat8 92% (+3.8); MTT 50 pat7 26% (−0.3); A-5 MTT 100 pat6 78% (−0.9); A-5 MTT 75
  pat6 25% (−0.7), pat7 50% (−2.4); Badeucy MTT 40 pre0 68% (+0.4); Badeucy MTT 30 pre1 42%
  (−0.3); Badacey MTT 40 pre0 41% (−0.3), pre1 18% (−0.1). These mixes are stable in the controls
  (except Badacey MTT 40), but the classes sit close to indifference, so a richer abstraction
  could shift them.

### Limp viability (single-3-bet tree, pre-L; value = EV(limp on) − EV(limp off) at that open)

The limp % in this table are **not** the shipped ones (see "Final production: limp under lattice
L"); the limp values (mbb) and the S / M verdicts were measured here only and were not repeated
under L. Under L, Archie limps 6% in cash 50–200 and 1–14% in MTT 30–100, so the limp is used at
31 spots in 5 games, not 22 in 4.

| game | cash (all depths) | MTT 100 | 75 | 50 | 40 | 30 | 20 | 10 |
|---|---|---|---|---|---|---|---|---|
| deuce | 0% | 74% / +44 · S | 74% / +38 · S | 62% / +25 · S | 49% / +16 · S | 74% / +28 · S | 22% / +1.5 · S | 0% |
| a5 | 0% | 40% / +20 · S | 45% / +18 · S | 26% / +27 · S | 37% / +20 · S | 38% / +14 · S | 55% / +27 · S | 0% |
| high | 0% | 0% | 0% | 0% | 0% | 0% | 0% | 0% |
| badeucy | 0% | 41% / +24 · S | 49% / +38 · S | 56% / +48 · S | 65% / +68 · S | 78% / +67 · S | 0% | 0% |
| badacey | 0% | 32% / +11 · S | 45% / +33 · S | 60% / +33 · S | 71% / +74 · M | 82% / +130 · S | 0% | 0% |
| archie | 0% | 0% | 0% | 0% | 0% | 0% | 0% | **not offered** (artifact) |

`x% / +v` = overall limp % / limp value in mbb. Every limp that is used is worth more than its
tol (1.0–2.8 mbb). 2-7 MTT 20 comes closest: +1.53 against 1.00. **S**: in both 3-iso controls the
limp frequency moves ≤3.1pp and the two strongest classes' limp % moves ≤9pp. **M**: Badacey MTT
40 (frequency 65–71%, pre0 41–56%, pre1 18–39%). Badacey MTT 30's +130 is measured at the 7.0
open. Against the limp-off tree at the old 4.0 open (+0.7989) the limp is still worth +72 mbb.
On this pre-L tree the limp was used at 22 spots in 4 games (31 in 5 on the shipped lattice L): 2-7 MTT 100–20 (6), A-5 MTT 100–20 (6), Badeucy MTT
100–30 (5) and Badacey MTT 100–30 (5).
- **Archie MTT 10: not viable.** The 76% limp (nut class pre0 100%, +3.5 mbb) drops to **0%** once
  the BB may also iso to 3.5bb, and the BB gains exactly that 3.5 mbb from the extra size: the limp
  is an artifact of the iso lattice. Production does not offer it there
  (`recommended_limp_for`); the limp-off size sweep also picks 3.5 (in-band 2.0 costs 64 mbb).
  The file keeps `limp: 0` in its rfi rows, has no limp tables, and keeps the nominal `iso_to`.
- **Cash (pre-L): the limp was offered and unused (0%) in every game at every depth** at the swept opens
  (2-7 used ~4% at the old 2.5 open; at 3.0 it is gone). **5-card high: unused everywhere.**
  Archie: unused except MTT 10 (above). (Shipped, lattice L: Archie limps 6% in cash 50–200
  and 1–14% in MTT 30–100; the other cash spots stay at 0%.)
- **MTT (1.5bb BB ante), pre-L**: used and valuable for 2-7, A-5, Badeucy and Badacey at 30–100bb (26–82%,
  +11 to +130 mbb) and for 2-7 / A-5 at 20bb (22% / 55%). Never at the jam-dominated 10bb, nor
  at Badeucy / Badacey 20bb.
- The ADR-0016 degeneracy (limp → check-down leaf) cannot occur: every limped pot has a draw and a
  post-draw betting round, and limped nuts facing an iso re-raise rather than limp-call.

### Production files (staging `ranges/hu/`, 60,000 iterations = current production)

All 72 files (2-7 `cash_<d>bb.json` / `mtt_<d>bb.json`, variants `<game>_<fmt>_<d>bb.json`, plus
`manifest.json` and `<game>_manifest.json`) were exported by `solve-all` / `solve-variant` with
`MIXWIZ_OUT_DIR`; each reproduces its sweep solve bit-for-bit (same EV and certificate); Archie MTT 10 was re-exported
without the limp (matches its limp-off sweep solve). Raw
exploitability ≤0.062 mbb, purified ≤1.61 mbb.

**BB 3-bet lattice re-export (supersedes the files and the table below)**: all 72 files (and the
6 manifests, unchanged) were re-exported with the 3-bet lattice and the new open table, same
commands, into `staging/ranges/hu/`; the previous 78 files are in `staging/bak_hu-3bet/`. Each
file equals its `hu3bet/full` sweep solve at the pick (same EV, raw and purified exploitability,
60k iterations; checked by `hu3bet/verify_export.py`). Raw exploitability ≤0.20 mbb, purified
≤2.15 mbb. 24 files have a new open; every file has `three_bet_small_to` / `four_bet_small_to`
and all but Archie MTT 10 have `three_bet_jam: true`. At an unchanged open the opener's EV drops
by up to 104 mbb (Archie: the BB's jam), i.e. the single-3-bet files overstated the opener.
The per-file table below is the previous export.

**Iso-fix re-export** (`MIXWIZ_SPOTS=<fmt>:<d>,...` restricts `solve-all` / `solve-variant` to
the listed spots; manifests are rewritten unchanged): the 7 per-spot-big-iso files (2-7 MTT
100/75/30, Badeucy MTT 40/30, Badacey MTT 40/30; each equals its `isofix` probe solve: same EV
and certificate) and the 18 ≤25bb files. In the ≤25bb files only `sizes.iso_big_3bet_to` was
removed (the big iso is the all-in); every other byte of content is identical.

**Quality vs the deployed files** (same 60k iterations): the bigger tree (post-draw betting and
the limp at every depth, two isos, open-jam) converges more slowly. In 33 of the 72 files the
purified exploitability is >0.05 mbb above the deployed file, and in 9 it is >0.5 mbb above. The
largest increases are 5-card high MTT 40 (0.001 → 1.14), A-5 cash 100 (0.52 → 1.47), A-5
cash 200 (0.62 → 1.44) and high MTT 30 (0.0005 → 0.75). Every file is still ≤1.61 mbb purified
and ≤0.062 raw, which is the standard the open-size rule's tol is built on. Iterations were not
raised: that would also move the sweep the sizes were picked from.

| file | open | 3bet/4bet | iso_to | open_jam | limp offered | EV bb | expl raw mbb | expl purified mbb |
|---|---|---|---|---|---|---|---|---|
| cash_200bb.json | 3 | 10.2/22.8 | [3.5, 6.0] | False | True | +0.3810 | 0.0200 | 0.4473 |
| cash_150bb.json | 3 | 10.2/22.8 | [3.5, 6.0] | False | True | +0.3783 | 0.0271 | 0.3994 |
| cash_100bb.json | 3 | 10.2/22.8 | [3.5, 6.0] | False | True | +0.3745 | 0.0065 | 0.2904 |
| cash_50bb.json | 3 | 10.2/22.8 | [3.5, 6.0] | False | True | +0.3692 | 0.0039 | 0.1802 |
| cash_25bb.json | 3 | 10.2/22.8 | [3.5, 25.0] | True | True | +0.3806 | 0.0037 | 0.1166 |
| mtt_100bb.json | 5.5 | 18.7/41.8 | [5.0, 14.0] | False | True | +0.9653 | 0.0167 | 0.6927 |
| mtt_75bb.json | 5.5 | 18.7/41.8 | [5.0, 14.0] | False | True | +0.9608 | 0.0401 | 1.3731 |
| mtt_50bb.json | 5.5 | 18.7/41.8 | [5.0, 9.0] | False | True | +0.9674 | 0.0113 | 0.5182 |
| mtt_40bb.json | 4.5 | 15.3/34.2 | [5.0, 9.0] | False | True | +0.9661 | 0.0218 | 0.5844 |
| mtt_30bb.json | 4 | 13.6/30.4 | [5.0, 14.0] | False | True | +0.9476 | 0.0087 | 0.3928 |
| mtt_20bb.json | 4 | 13.6/30.4 | [5.0, 20.0] | True | True | +0.9782 | 0.0018 | 0.1690 |
| mtt_10bb.json | 2 | 6.8/15.2 | [5.0, 10.0] | True | True | +1.1314 | 0.0001 | 0.0145 |
| a5_cash_200bb.json | 2.75 | 9.3/20.8 | [3.5, 6.0] | False | True | +0.4138 | 0.0170 | 1.4366 |
| a5_cash_150bb.json | 2.75 | 9.3/20.8 | [3.5, 6.0] | False | True | +0.4100 | 0.0236 | 0.8314 |
| a5_cash_100bb.json | 2.75 | 9.3/20.8 | [3.5, 6.0] | False | True | +0.4021 | 0.0111 | 1.4738 |
| a5_cash_50bb.json | 3.5 | 11.9/26.6 | [3.5, 6.0] | False | True | +0.3990 | 0.0027 | 0.8083 |
| a5_cash_25bb.json | 3.5 | 11.9/26.6 | [3.5, 25.0] | True | True | +0.4174 | 0.0013 | 0.0535 |
| a5_mtt_100bb.json | 4.5 | 15.3/34.2 | [5.0, 9.0] | False | True | +1.0014 | 0.0135 | 0.6849 |
| a5_mtt_75bb.json | 4 | 13.6/30.4 | [5.0, 9.0] | False | True | +0.9981 | 0.0093 | 0.6587 |
| a5_mtt_50bb.json | 6.5 | 22.1/49.4 | [5.0, 9.0] | False | True | +1.0102 | 0.0071 | 0.6396 |
| a5_mtt_40bb.json | 5 | 17/38 | [5.0, 9.0] | False | True | +1.0243 | 0.0092 | 0.3626 |
| a5_mtt_30bb.json | 4 | 13.6/30.4 | [5.0, 9.0] | False | True | +1.0232 | 0.0048 | 0.3447 |
| a5_mtt_20bb.json | 3.5 | 11.9/26.6 | [5.0, 20.0] | True | True | +0.9656 | 0.0043 | 0.2480 |
| a5_mtt_10bb.json | 2 | 6.8/15.2 | [5.0, 10.0] | True | True | +1.0791 | 0.0009 | 0.0091 |
| high_cash_200bb.json | 2 | 6.8/15.2 | [3.5, 6.0] | False | True | +0.3973 | 0.0110 | 1.1735 |
| high_cash_150bb.json | 2 | 6.8/15.2 | [3.5, 6.0] | False | True | +0.3962 | 0.0095 | 1.4208 |
| high_cash_100bb.json | 2 | 6.8/15.2 | [3.5, 6.0] | False | True | +0.3952 | 0.0094 | 0.2079 |
| high_cash_50bb.json | 2 | 6.8/15.2 | [3.5, 6.0] | False | True | +0.3997 | 0.0051 | 0.1686 |
| high_cash_25bb.json | 2 | 6.8/15.2 | [3.5, 25.0] | True | True | +0.3951 | 0.0021 | 0.0638 |
| high_mtt_100bb.json | 2.3 | 7.8/17.4 | [5.0, 9.0] | False | True | +1.0594 | 0.0173 | 1.6103 |
| high_mtt_75bb.json | 2.3 | 7.8/17.4 | [5.0, 9.0] | False | True | +1.0606 | 0.0156 | 1.2525 |
| high_mtt_50bb.json | 2.5 | 8.5/19 | [5.0, 9.0] | False | True | +1.0666 | 0.0125 | 0.6205 |
| high_mtt_40bb.json | 2.3 | 7.8/17.4 | [5.0, 9.0] | False | True | +1.0637 | 0.0165 | 1.1379 |
| high_mtt_30bb.json | 2.5 | 8.5/19 | [5.0, 9.0] | False | True | +1.0593 | 0.0049 | 0.7496 |
| high_mtt_20bb.json | 2.5 | 8.5/19 | [5.0, 20.0] | True | True | +1.0677 | 0.0020 | 0.0723 |
| high_mtt_10bb.json | 2.5 | 8.5/19 | [5.0, 10.0] | True | True | +1.0448 | 0.0013 | 0.1056 |
| badeucy_cash_200bb.json | 4 | 13.6/30.4 | [3.5, 6.0] | False | True | +0.3413 | 0.0034 | 0.0913 |
| badeucy_cash_150bb.json | 4 | 13.6/30.4 | [3.5, 6.0] | False | True | +0.3425 | 0.0014 | 0.0439 |
| badeucy_cash_100bb.json | 3 | 10.2/22.8 | [3.5, 6.0] | False | True | +0.3336 | 0.0010 | 0.0283 |
| badeucy_cash_50bb.json | 4 | 13.6/30.4 | [3.5, 6.0] | False | True | +0.3143 | 0.0057 | 0.0280 |
| badeucy_cash_25bb.json | 3.5 | 11.9/26.6 | [3.5, 25.0] | True | True | +0.3231 | 0.0005 | 0.0246 |
| badeucy_mtt_100bb.json | 5 | 17/38 | [5.0, 9.0] | False | True | +0.8829 | 0.0057 | 0.2301 |
| badeucy_mtt_75bb.json | 5 | 17/38 | [5.0, 9.0] | False | True | +0.8808 | 0.0057 | 0.2823 |
| badeucy_mtt_50bb.json | 5 | 17/38 | [5.0, 9.0] | False | True | +0.9015 | 0.0023 | 0.1768 |
| badeucy_mtt_40bb.json | 4.5 | 15.3/34.2 | [5.0, 14.0] | False | True | +0.9032 | 0.0028 | 0.1701 |
| badeucy_mtt_30bb.json | 4.5 | 15.3/34.2 | [5.0, 14.0] | False | True | +0.8619 | 0.0015 | 0.0693 |
| badeucy_mtt_20bb.json | 2 | 6.8/15.2 | [5.0, 20.0] | True | True | +1.1070 | 0.0007 | 0.0007 |
| badeucy_mtt_10bb.json | 2 | 6.8/15.2 | [5.0, 10.0] | True | True | +1.0635 | 0.0000 | 0.0000 |
| badacey_cash_200bb.json | 4 | 13.6/30.4 | [3.5, 6.0] | False | True | +0.3460 | 0.0021 | 0.1855 |
| badacey_cash_150bb.json | 4 | 13.6/30.4 | [3.5, 6.0] | False | True | +0.3470 | 0.0017 | 0.0605 |
| badacey_cash_100bb.json | 4 | 13.6/30.4 | [3.5, 6.0] | False | True | +0.3430 | 0.0257 | 0.5571 |
| badacey_cash_50bb.json | 2.75 | 9.3/20.8 | [3.5, 6.0] | False | True | +0.3300 | 0.0014 | 0.0532 |
| badacey_cash_25bb.json | 3.5 | 11.9/26.6 | [3.5, 25.0] | True | True | +0.3123 | 0.0004 | 0.0217 |
| badacey_mtt_100bb.json | 5 | 17/38 | [5.0, 9.0] | False | True | +0.9086 | 0.0090 | 0.7169 |
| badacey_mtt_75bb.json | 4 | 13.6/30.4 | [5.0, 9.0] | False | True | +0.9087 | 0.0082 | 0.8221 |
| badacey_mtt_50bb.json | 4.5 | 15.3/34.2 | [5.0, 9.0] | False | True | +0.9013 | 0.0025 | 0.1246 |
| badacey_mtt_40bb.json | 4.5 | 15.3/34.2 | [5.0, 14.0] | False | True | +0.9051 | 0.0024 | 0.3650 |
| badacey_mtt_30bb.json | 7 | 23.8/53.2 | [5.0, 14.0] | False | True | +0.8710 | 0.0014 | 0.0805 |
| badacey_mtt_20bb.json | 2 | 6.8/15.2 | [5.0, 20.0] | True | True | +1.1066 | 0.0005 | 0.0005 |
| badacey_mtt_10bb.json | 2 | 6.8/15.2 | [5.0, 10.0] | True | True | +1.0645 | 0.0001 | 0.0329 |
| archie_cash_200bb.json | 2.3 | 7.8/17.4 | [3.5, 6.0] | False | True | +0.4730 | 0.0438 | 0.2255 |
| archie_cash_150bb.json | 2.3 | 7.8/17.4 | [3.5, 6.0] | False | True | +0.4719 | 0.0307 | 0.7743 |
| archie_cash_100bb.json | 2.3 | 7.8/17.4 | [3.5, 6.0] | False | True | +0.4707 | 0.0207 | 0.3190 |
| archie_cash_50bb.json | 2.2 | 7.5/16.8 | [3.5, 6.0] | False | True | +0.4668 | 0.0109 | 0.1812 |
| archie_cash_25bb.json | 2 | 6.8/15.2 | [3.5, 25.0] | True | True | +0.4243 | 0.0057 | 0.0691 |
| archie_mtt_100bb.json | 3.5 | 11.9/26.6 | [5.0, 9.0] | False | True | +1.1033 | 0.0618 | 0.6677 |
| archie_mtt_75bb.json | 3.5 | 11.9/26.6 | [5.0, 9.0] | False | True | +1.1078 | 0.0139 | 0.4686 |
| archie_mtt_50bb.json | 3.5 | 11.9/26.6 | [5.0, 9.0] | False | True | +1.1081 | 0.0151 | 0.4547 |
| archie_mtt_40bb.json | 2.75 | 9.3/20.8 | [5.0, 9.0] | False | True | +1.0549 | 0.0179 | 0.5100 |
| archie_mtt_30bb.json | 3.5 | 11.9/26.6 | [5.0, 9.0] | False | True | +1.0159 | 0.0131 | 0.0394 |
| archie_mtt_20bb.json | 3.5 | 11.9/26.6 | [5.0, 20.0] | True | True | +1.0197 | 0.0042 | 0.0773 |
| archie_mtt_10bb.json | 3.5 | 11.9/26.6 | [5.0, 10.0] | True | False | +0.9879 | 0.0004 | 0.0006 |

### Real-card engine (humc) mirror

`crates/deuce-humc` builds the same tree. `HumcOptions::production(game, spot)` takes
`recommended_sizes_for` (open, the 3-bet / 4-bet scaled to it, both isos, each iso with its own
limper re-raise), open-jam at ≤25bb, post-draw betting at every depth (humc's own single 0.75-pot
bet + jam street), and the limp switch `humc_limp_for`. `HumcOptions::default()` is still the
legacy tree. `humc_batch` defaults to production (`HUMC_TREE=legacy` for the old tree). It also
reads `HUMC_TABLES` (bucket-table dir), `HUMC_THREADS`, `HUMC_SEED_SALT` and
`HUMC_SKIP_EXISTING`, and schedules all spots longest first. The export follows contract A:
`sizes`, rfi `fold/open/limp[/jam]`, `bb_vs_limp` `check/iso/iso_big`,
`opener_vs_iso(_big)`, and `bb_vs_openjam` (renamed from the probe-only `bb_vs_jam`). Tests check
that all 72 production trees match `TreeConfig::recommended_for`, that every terminal sums to the
dead money, and that the export carries the contract-A keys.

**Iterations: 120M per spot** (was 30M). The avg-regret bound grows with the tree, and the deep
trees now have ~2.7× the info-sets (deuce 42k vs 15.8k), so at 30M they would sit ~2× above the
shipped files. The bound decays as ~T^-0.55. At 120M every deep spot is back at its shipped
(30M, old tree) level, within −20%…+11% (e.g. deuce cash 100 542 vs 604, MTT 100 847 vs 776,
a5 MTT 100 1006 vs 903). Archie MTT, now without the limp, is 45–47% below. Short depths, which now have a post-draw street, are at 31–478 mbb, inside
or below the shipped deep range (370–1140). (Pre-L run. The deployed lattice-L files span
42–1261 mbb, deep 329–1261; see "Final production".) Calibration curves for deuce cash 100/200, MTT
100/40/20 and badeucy cash 200 at 7.5/15/30/60/120M are in `limp/humc_prod/calib/`. The full
run took 96 min wall on 6 threads (2.5–5.9 µs/iter).

**Limp in humc** (pre-L run: the iso-fix lattice with one 3-bet size; superseded by the
lattice-L re-solve in "Final production: real-card files". Population limp % at the production
seed; in brackets the two strongest classes' limp %):

| game | MTT 100 | MTT 75 | MTT 50 | MTT 40 | MTT 30 | MTT 20 | MTT 10 | cash 200-25 |
|---|---|---|---|---|---|---|---|---|
| deuce | 33 (31/23) | 30 (36/26) | 25 (10/15) | 23 (12/11) | 29 (28/30) | 34 (62/69) | 0 (0/0) | 1-1 |
| a5 | 47 (84/19) | 31 (77/7) | 41 (13/17) | 35 (47/15) | 37 (32/19) | 42 (86/77) | 2 (33/11) | 2-6 |
| high | 24 (27/56) | 26 (18/65) | 14 (29/50) | 26 (51/77) | 20 (66/74) | 13 (4/3) | 6 (3/2) | 0-1 |
| badeucy | 37 (20/9) | 40 (33/11) | 67 (22/13) | 68 (38/12) | 72 (71/6) | 13 (45/83) | 0 (1/0) | 1-2 |
| badacey | 38 (29/21) | 40 (25/24) | 66 (81/17) | 73 (47/21) | 74 (87/44) | 5 (66/9) | 0 (1/1) | 2-4 |
| archie | off | off | off | off | off | off | off | 0-3 |

How each check came out (pre-L run, not repeated on lattice L; all at 120M; EV from 4M
play-outs; limp value = same-seed limp-on minus limp-off):
- **Cash:** the limp is offered and used 0–6% everywhere. Deuce cash 100 value −1.2 ± 4.7 mbb.
- **Seeds** (production seed vs seed 777, plus 31337 at deuce MTT 100): limp frequency agrees
  within 2.5pp at deuce cash 100/200, MTT 100/40/20 and badeucy cash 200, with rfi weighted TV
  ≤ 2.8pp. The nut split is stable at MTT 40 (pat7 12/12) and cash. It is not stable at
  MTT 100 (pat7 31/72/35 over three seeds) or MTT 20 (62/77).
- **Value:** deuce MTT 100 +15 ± 10, MTT 40 +39 ± 7, MTT 20 +20 ± 6; a5 MTT 40 +25, MTT 20 +8;
  badeucy MTT 40 +56; badacey MTT 30 +100; high MTT 75 +8 ± 6; badeucy MTT 20 +4 ± 5.
- **3-iso controls** ({3.5,5,9} / {5,9,14}; {3.5,5,20} / {5,9,20} at 20bb):
  - Deuce MTT 100: limp 33–34%, pat7 27–29%. Robust.
  - Deuce MTT 20: limp 32–35%, but pat7 35–70%. Composition uncertain.
  - High MTT 75: limp 20–26%, flush/straight 52–65%. Robust to lattice and seed, value small.
  - a5 MTT 20: limp 30%, pat6 78%. Robust.
  - Badeucy MTT 20: limp 11%, nut classes 49/67%. Robust.
- **Archie MTT: not offered** (`humc_limp_for`). The limp is worth nothing at every depth tested:
  +4.1 ± 5.8 (20bb), +3.2 ± 7.0 (30bb), −2.3 ± 7.4 (50bb), +0.9 ± 12 (100bb). With a 3.5bb iso
  added, the limp falls from 15/10/8/9% to 5/4/5/7%, and its strong classes collapse
  (pre2 73→19% at 20bb, 33→8% at 30bb, pre0 30→13% at 50bb). This is the artifact that removed
  Archie MTT 10 from the vector tree; the vector engine also limps 0% there. MTT 40 and 75 were
  not probed and follow the rule. The humc Archie MTT files carry rfi `limp` 0 and no limp tables.

**humc vs the vector engine (the known nut-limp disagreement)** — pre-L numbers; the shipped
comparison is in "Final production: real-card files". The old disagreement was the
open-2.5, single-4.5-iso trees. There the vector/full-hand MTT trees limped pat7–pat10 at 100%,
while humc limped pat7 5–18%. With the pre-L two-iso tree, neither engine limped the nuts at 100%, and
in both the nut split is a near-indifferent, seed- or lattice-sensitive mix. The engines still
disagree on how much:
- Deuce pat7: vector 66/54/26/0/0/0 (after the iso fix; 45/94/26/0/0/0 before) vs humc
  31/36/10/12/28/62 at MTT 100/75/50/40/30/20 (humc at the pre-fix lattice).
  At 20bb the vector engine limps pat8 instead (94%).
- Overall frequency: humc limps about half as much at 40–100bb (deuce 23–33% vs 49–74%).
- High: humc limps 13–26% in MTT, the vector engine 0%.
So the two-iso tree **narrows the disagreement but does not resolve it**. The remaining gap is in
classes that each engine finds close to indifferent. Plausible causes are humc's one-size
post-draw street vs the vector engine's 5-size + raise lattice, and card removal.

**Bucket tables** (this run; superseded: `high_humc_pre.bin` was rebuilt before deployment, see
"Final production"): the `*_humc_pre/post.bin` files were not regenerated. The production run read
a read-only copy, which still matches the originals byte for byte. `high_humc_pre.bin` fails the
loader's spot-check (its 1.34% drift), so every high solve rebuilt the buckets in memory from the
current Rust classifier. The new high files therefore agree with the vector engine and not with
the stale bin. Their class weights differ from the shipped humc high files by 1.34% TV
(low_pair 29.25→27.91%, flush_draw 2.95→3.86%, oesd 2.33→2.76%). The other five games load their
bins unchanged (identical class weights).

## Final production (deployed 2026-12-08)

Everything below is computed from the deployed files (`web/public/ranges/`, mirrored in
`ranges/`). All three HU engines ship the same tree: the open table above, lattice L over the
open (3.4× + 2.5× + jam wherever 3.4× is below the stack), the per-spot iso lattice
({3.5, 6} cash, {5, 9} / {5, 14} MTT, the jam as the big iso at ≤25bb), limp everywhere but
Archie MTT 10, open-jam at ≤25bb and post-draw betting at every depth.

| set | files | iterations | certificate (max over files) |
|---|---|---|---|
| vector RangeFiles | 72 (6 games × 12 depths) | 60,000 CFR+ | raw ≤0.20 mbb (Archie cash 200: 0.2015), purified ≤2.15 mbb (A-5 MTT 100: 2.147) |
| full-hand trees | 42 (6 games × cash 50/100/150/200 + MTT 50/75/100) | 200,000 CFR+ | raw ≤0.03 mbb (Archie cash 200: 0.0252), purified ≤1.91 mbb (A-5 MTT 100: 1.906) |
| real-card (humc) | 72 | 120M MCCFR | abstraction regret bound 42–1261 mbb (deep ≥50bb: 329–1261; short: 42–639) |

### Final production: limp under lattice L

Population limp % of the opener (`rfi.limp` weighted by `class_weights`) and, in brackets, the
two strongest classes' limp %. The full-hand roots (200k iterations) agree with these to 0.1pp at
every depth they cover. "off" = not offered.

| game (top-2 classes) | cash 200 | 150 | 100 | 50 | 25 | MTT 100 | 75 | 50 | 40 | 30 | 20 | 10 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2-7 (pat7/pat8) | 0 | 0 | 0 | 0 | 0 | 73 (36/45) | 72 (40/91) | 45 (0/6) | 70 (58/0) | 88 (0/35) | 32 (100/100) | 0 |
| A-5 (pat6/pat7) | 0 | 0 | 0 | 0 | 0 | 45 (46/30) | 17 (12/22) | 22 (0/0) | 45 (0/0) | 49 (2/2) | 56 (0/0) | 0 |
| 5-card high (quads_fh/flush+straight) | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Badeucy (pre0/pre1) | 0 | 0 | 0 | 0 | 0 | 60 (0/0) | 69 (0/0) | 68 (92/92) | 65 (67/40) | 82 (100/84) | 0 | 0 |
| Badacey (pre0/pre1) | 0 | 0 | 0 | 0 | 0 | 63 (32/11) | 62 (0/0) | 71 (71/92) | 72 (51/32) | 82 (100/100) | 0 | 0 |
| Archie (pre0/pre2) | 6 (0/0) | 6 (0/0) | 6 (0/0) | 6 (0/29) | 0 | 14 (0/61) | 13 (0/30) | 12 (0/29) | 12 (0/50) | 1 (0/2) | 0 | off |

- The limp is used at **31 spots in 5 games**: 2-7 MTT 100–20 (6), A-5 MTT 100–20 (6), Badeucy
  MTT 100–30 (5), Badacey MTT 100–30 (5), and **Archie** cash 200/150/100/50 (4) and MTT
  100–30 (5). Every other spot offers the limp at 0% (no cash spot of 2-7, A-5, 5-card high,
  Badeucy or Badacey limps; 5-card high never limps).
- **Archie limps.** At cash 50–200 the limp is 6% of hands: the made-high draws pre3 / pre4 /
  pre6 (1-card to a 6-low + made high or pair, 2-card to a 6-low + made high) limp 100%. In MTT
  100–40 (12–14%) these limp 100% and are joined by pre10 (weak low + pair, 44–51%) and part of
  pre2 (made 6-low, 29–61%). MTT 30 limps 1%. The pre-L tree had Archie at 0% everywhere except
  MTT 10; the change came with lattice L (the cause was not isolated).
- MTT range: 17–88% at 30–100bb, 32% (2-7) / 56% (A-5) at 20bb. Strict 100% traps in the
  shipped files: 2-7 MTT 20 pat7 and pat8, Badeucy MTT 30 pre0, Badacey MTT 30 pre0 and pre1.
  Several strong classes moved a lot between the pre-L and L trees (2-7 MTT 50 pat7 26% → 0%,
  MTT 40 pat7 0% → 58%, MTT 20 pat7 0% → 100%), which is the near-indifference the pre-L section
  describes, now across lattices.
- **Not repeated under L:** the limp value (EV with vs without the limp), the two 3-iso controls
  and their S / M stability verdicts, and the per-spot big-iso choice at the 24 moved opens. The
  pre-L results are the only evidence for those; read the shipped nut-class mixes as
  lattice-sensitive.

### Final production: real-card files

All 72 humc files were re-solved on lattice L at 120M iterations. Population limp % (two
strongest classes):

| game (top-2 classes) | cash 200 | 150 | 100 | 50 | 25 | MTT 100 | 75 | 50 | 40 | 30 | 20 | 10 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2-7 (pat7/pat8) | 1 (3/2) | 1 (3/1) | 1 (2/1) | 1 (1/1) | 1 (2/1) | 23 (21/12) | 38 (16/15) | 34 (8/8) | 55 (22/14) | 65 (46/27) | 50 (55/78) | 0 |
| A-5 (pat6/pat7) | 2 (4/2) | 2 (3/2) | 1 (3/1) | 1 (2/1) | 1 (1/1) | 28 (43/13) | 27 (44/9) | 33 (15/14) | 34 (16/9) | 39 (10/14) | 49 (70/87) | 2 (46/8) |
| 5-card high | 1 (4/2) | 1 (3/2) | 1 (3/2) | 1 (2/1) | 0 | 23 (37/49) | 19 (15/44) | 12 (20/40) | 26 (50/73) | 17 (61/60) | 13 (4/3) | 8 (2/2) |
| Badeucy (pre0/pre1) | 2 (4/2) | 2 (4/2) | 1 (3/2) | **22** (4/3) | 2 (3/2) | 54 (36/12) | 70 (26/11) | 74 (72/12) | 72 (54/20) | 80 (94/93) | 14 (51/84) | 0 |
| Badacey (pre0/pre1) | 2 (4/2) | 2 (4/3) | 2 (3/2) | **24** (5/2) | 4 (7/5) | 58 (36/5) | 62 (51/10) | 80 (64/59) | 73 (53/30) | 87 (99/99) | 5 (71/11) | 0 |
| Archie (pre0/pre2) | 8 (5/53) | 6 (10/72) | 6 (7/92) | 6 (14/99) | 4 (83/30) | off | off | off | off | off | off | off |

- Cash is no longer "0–6% everywhere": Badeucy and Badacey cash 50 limp 22% / 24%, which the
  vector engine does not (0%).
- Bounds: 42–1261 mbb. The deep spots (329–1261) now exceed the pre-L "shipped deep range
  (370–1140)": the lattice-L tree is larger and the iteration budget was not raised.
- The humc limp values, seed checks and 3-iso controls in "Real-card engine (humc) mirror" were
  measured on the pre-L run and were not repeated.

**Vector vs real-card, shipped (the disagreement the UI discloses, Library › About):**
- 2-7 MTT 100/75/50/40/30/20: vector 73/72/45/70/88/32% vs humc 23/38/34/55/65/50%. Nut
  classes: vector pat7 36/40/0/58/0/100 vs humc 21/16/8/22/46/55.
- 5-card high MTT: vector 0% everywhere vs humc 8–26%.
- Badeucy / Badacey cash 50: vector 0% vs humc 22% / 24%.
- Archie: vector MTT 1–14% vs humc not offered in MTT; cash 4–8% (humc) vs 0–6% (vector), with
  different hands (humc: pre2 53–99% at cash 50–200; vector: pre3 / pre4 / pre6 at 100%).
- So both engines now limp some nut classes at 100% somewhere (vector 2-7 MTT 20 pat7 / pat8,
  Badacey MTT 30; humc Badacey MTT 30 99%), and the two-iso tree plus lattice L does **not**
  resolve the disagreement. Plausible causes are unchanged: humc's single 0.75-pot post-draw bet
  vs the vector engine's 5-size + raise lattice, card removal, and classes near indifference.

### Final production: full-hand files and the bucket table

- **Full-hand:** 42 files at 200,000 iterations on lattice L, covering **7 depths per game**
  (cash 50/100/150/200, MTT 50/75/100), not all 12. Raw ε ≤0.03 mbb, purified ≤1.91 mbb.
- **Off-path reference counts** (deuce cash 100, the tree `web/scripts/verify-reach.ts` and
  `data/derive/derive.test.ts` assert): 7,867 decision nodes; class A 4,424; class B 3,135 with
  class C counted inside B (the app's `data/derive` reports B = 3,128 and C = 7 separately);
  first class-C node 6227; r-c-p → node 618 (B), r-c-p-p → 154 (A), r-c-d2-d3 → 1852 (B). SPEC
  §0.3 quotes the pre-ADR tree (4,849 / 2,459 / 1,882 / C = 1 at 6056).
- **`high_humc_pre.bin` was rebuilt** with the current Rust classifier (both copies,
  `web/public/ranges/` and `ranges/`). `verify-bin` now reports no drift for any game
  (`web/scripts/snapshots/binDrift.json` lists none), so the 1.34% stale-bin note above no
  longer applies to the shipped data.

## Corrections to the 2026-12-06 draft

- "Opening was artificially worse than limping (whose terminals were correct)": wrong — the limp
  line also reached the buggy `o:fold-vjam` terminal (limp → iso → re-raise → jam → fold), so both
  lines carried the ante refund.
- "Legacy is the default and reproduces the deployed files": only for **cash**. The ante fix is on
  in every profile by default, so a legacy **MTT** export differs from the deployed (buggy) files
  unless `DEUCE_HU_ANTE_COMPAT=1`. Recommended is now the default profile anyway.
- The draft kept open 2.5 for 2-7/A-5 and reported "the solver would go larger (2.75–3.0)" from a
  sweep capped at 3.0 with a fixed 8.5 3-bet. With the scaled ladder and the sweep extended until
  EV turns down, the solver's best is 3.0 (2-7 cash) and 4.0–7.0 (MTT), and DECISION 2 ships it.
- The draft's single iso (4.5) made the MTT nut-limp composition an artifact of that one size; the
  two-size lattice replaces it. It also exposed one spot (Archie MTT 10) where the limp itself is a
  lattice artifact and is therefore not offered.
- The draft's limp numbers (2-7 cash 4%, MTT 77–85%) were at open 2.5; at the swept opens the cash
  limp vanishes and MTT limping is 22–74% (2-7).

**Corrections to the first release of this ADR** (same day; fixed by the iso fix):
- It shipped {5, 9} at every MTT spot above 25bb and said a 14bb iso "was not added: contract A
  allows two sizes". That was wrong: replacing 9 with 14 keeps two sizes. The big iso is now chosen
  per spot ({5, 14} at 7 spots, where it gains the BB 3.9–13.8 mbb at the old opens). This moved
  the shipped nut-limp mix (2-7 MTT 75 pat7 94% → 54%, Badacey MTT 30 pre1 51% → 100% at the new
  7.0 open) and two open sizes (2-7 MTT 30 4.5 → 4.0, Badacey MTT 30 4.0 → 7.0).
- It called the moving strong classes "within ±1 mbb of indifferent". The class-average gaps were
  up to +22 mbb (2-7 MTT 100 pat8), and Badeucy MTT 30 pre0 is a strict +274…+340 mbb trap.
- 12 limp-using spots had no lattice control. All now have two 3-iso controls on the shipped
  lattice (see "3-iso controls").
- Counts: the band ships at 19 spots (Archie cash 25 is one of them), and the limp is used at 22
  spots (2-7 6, A-5 6, Badeucy 5, Badacey 5). Archie MTT 10 is not offered.
- `sizes.iso_big_3bet_to` was emitted as a nominal 2.9× depth (72.5 / 58 / 29) at ≤25bb, where
  the big iso is the all-in and no re-raise exists. It is now omitted there.

## Consequences

- **Deployed (2026-12-08):** the 72 vector files, the 72 humc files (120M, lattice L) and the
  42 full-hand files (200k, lattice L, 7 depths per game: cash 50–200, MTT 50–100) are in
  `web/public/ranges/` and `ranges/`, with a rebuilt `high_humc_pre.bin`. "Final production"
  above describes them. The staging directories and the iso-fix humc solves in
  `scratchpad/limp/isofix/humc_out/` are superseded.
- humc takes its sizes from `recommended_sizes_for` and its limp switch from `humc_limp_for`,
  which is `recommended_limp_for` with Archie MTT removed; full-hand and humc both read the
  lattice (including lattice L and the per-spot big iso) from `recommended_sizes_for`, so the
  three engines build the same tree.
- The web must read `sizes` (no hard-coded 2.5 / 8.5 / 19 / 4.5 / 13), the `jam` RFI column,
  `bb_vs_openjam`, `iso` / `iso_big` and `opener_vs_iso_big`. `iso_big_3bet_to` is optional:
  it is present only when the big iso is below the stack (cap it at `depth_bb`; 40.5 is the
  all-in at 30/40bb), and absent when the big iso is the all-in. Rows of zero-weight classes
  (e.g. Archie `pre1`) are all zeros and must be tolerated (this predates the ADR).
- The web must read the new optional keys: `sizes.three_bet_small_to` / `four_bet_small_to` /
  `three_bet_jam`, the `3bet_small` / `3bet_jam` columns of `bb_3bet`, the
  `opener_vs_3bet_small` / `opener_vs_3bet_jam` tables, and (full-hand) the `3bet_small` / `jam`
  actions at `bb-vs-open`. Files without them are single-3-bet trees.
- Not re-checked on the shipped lattice L: the per-spot big iso ({5, 9} vs {5, 14}, chosen under
  the single 3-bet at the old opens; the limp/open mix changes with the open), the limp value,
  the 3-iso controls and their stability verdicts, and the humc seed / value checks. The 4.5×
  3-bet was a study control only (it changed no pick).
- Many offered actions are unused (0%) in the shipped files (the limp in every non-Archie cash
  spot, the sized open at the jam-dominated short MTT depths). Their child spots are off-path:
  Study shows them with the off-path markers, and a drill cannot deal them (the builder blocks
  such a line start and says why).
- Known abstraction limits: three BB 3-bet options over the open (3.4×, 2.5×, jam; a 4.5×
  3-bet changes no pick, BB gain ≤13 mbb), one post-draw street, coarse buckets.
