# ADR-0021: Multiway in-band per-seat open sizes + SB-complete limping in cash (V1f)

**Status:** accepted and deployed (the 223 re-solved files shipped 2026-12-08) · **Date:** 2026-12-07 ·
**Supersedes:** the multiway `open_to = [2.0, 3.0]` lattice of ADR-0011 and the single-size
`sixmax-deploy` sizes; the multiway part of ADR-0016's "limping deferred" (for cash SB
completes only). **Relates to:** ADR-0012 (post-draw subgame), ADR-0020 (HU limp/open sizes).

## Context

The user decided (binding):

- **Open sizes (decision 3).** Ship an *in-band* per-seat lattice: two in-band sizes per seat per
  depth, plus the jam where it is gated in. Bands: deep (100+) EP 2.5-3.0, LP 2.0-2.3; medium
  (40-60) EP 2.3-2.5, LP 2.0-2.3; 75bb spans deep/medium; short (<40) 2.0 + jam; MTT (1.5bb BB
  ante) 2.2-2.5 adjusted by position; MP interpolates; the SB uses the LP band.
- **Limping (decisions 1 and 4).** Ship SB-complete limping only in **cash**, as variant **V1f**: the
  SB may complete when everyone folds to it, and *every* blind-vs-blind (BvB) pot, limped or raised,
  continues into the real draw + post-draw betting subgame (ADR-0012 shapes), so the limp and raise
  branches are compared fairly. Ship it per (game, seats, cash depth) only where it converges
  (regret-bound trajectory, flat limp trajectory, seed agreement, ≥80M iterations) and passes the
  no-artifact-trap check. No MTT limping and no limping by seats before the SB.

Before this ADR every multiway spot (223 files: 5 variant games × 6/7/8-max × 12 depths, plus
2-7 6/7/8-max cash, 6/7-max MTT and 3/4/5-max MTT) used `open_to = [2.0, 3.0]` for every seat,
no limping, and the all-in draw-equity leaf for every pot, solved at 20M iterations.

## Decision

### 1. In-band per-seat open lattice (all games, all seat counts, all depths)

`deuce_sixmax::production_config(format, seats, depth, sb_complete)` builds the production tree;
`seat_band` and `band_sizes` (moved from the probe into the engine) are the single source of the
bands. Seat bands: EP = the first round(non-blind seats / 3) seats, LP = the last two non-blind
seats (CO, BTN), MP = in between, SB uses LP. So 6-max: UTG = EP, HJ = MP; 7-max: UTG1/UTG2 = EP,
HJ = MP; 8-max: UTG/UTG1 = EP, UTG2/HJ = MP; 5-max: HJ = EP; 3/4-max: every opener is LP.

| depth | EP | MP | LP (CO, BTN) and SB |
|---|---|---|---|
| cash 200 / 150 / 100 | 2.5, 3.0 | 2.3, 2.7 | 2.0, 2.3 |
| cash 50 (medium) | 2.3, 2.5 | 2.2, 2.4 | 2.0, 2.3 |
| MTT 100 / 75 / 60 / 50 / 40 (1.5bb BB ante) | 2.3, 2.5 | 2.2, 2.4 | 2.2, 2.3 |
| < 40bb, any format (cash 25; MTT 30 / 20 / 10 / 5) | 2.0, 2.2 + open-jam | same | same |

**Departure from the user's short band (stated explicitly).** Decision 3 says "short (<40) 2.0 + jam".
The shipped short lattice offers **2.2 as well**: 2.2 is *outside* the user's short band. It was added
only so that every seat keeps two raise candidates at every depth (same tree shape as the deep
lattice); it is not a solver finding. Shipping 2.0 + jam only would mean re-solving every file below
40bb (cash 25 and MTT 30/20/10/5); that was not done in this round. Where it matters for a reader, the
2.2 row of a short-stack file should be read as "an extra candidate the solver may use", not as a
recommended size.

- For MTT, "2.2-2.5 adjusted by position" is applied at every ante depth ≥40bb: EP takes the top
  of the band, LP/SB take the HU late-position MTT band 2.2-2.3. "75bb spans deep/medium" therefore
  only matters for cash, which has no 75bb depth.
- The open-jam stays gated at ≤30bb (`open_jam_max_bb`, unchanged). "Shove-or-fold <25" is
  implemented as *offering* the jam next to 2.0/2.2 (an interpretation: jam offered, not forced). The
  solver then mostly jams at 10bb (70-99% of opens) and mixes at 20-30bb. No size is forced.
- Unchanged: 3-bet ×2.5/×3.5 and 4-bet ×2.5 of the current bet; 5-bet = jam; ≤3 entrants. The
  BB's iso-raise over an SB complete uses the default `open_to + 1bb per limper` = 3bb / 4bb.
- The in-band lattice has the **same tree size as the old 2.0/3.0 lattice** (2 sizes per seat),
  so production cost and the regret bound are unchanged.

### 2. SB-complete limping (V1f), cash only, gated per spot

`production_config(..., sb_complete = true)` sets `sb_limp_only` + `post_draw_bvb` (post-draw bet
0.75 pot, raise 3x the bet, at most bet + raise; `post_raise_mult = 3`). Every cash spot was solved
at **80M iterations** with **two seeds**. Checkpoints at 20/40/60/80M come from the *same* continuous
run (`SixMaxSolver::solve_with_checkpoints`; Linear-CFR weights depend only on the iteration index,
so the run is identical to `solve`, which a unit test checks). The trap check uses
counterfactual action values at the SB first-in node: 30k deals per bucket, common random numbers
across actions, SE reported.

A spot ships with the limp only if **all** of these hold:

- **C1 (regret bound).** The bound falls monotonically over 20/40/60/80M in both seeds, and
  bound(80M)/bound(40M) ≤ 0.76 (still falling at least like T^-0.4, no stall).
- **C2 (flat limp trajectory).** In both seeds the SB limp frequency moves ≤ 0.04 **and ≤ 15% of
  its own value** between T/2 and T (40M→80M, or 80M→160M in the second pass). If the trajectory
  moves in the same direction at *every* checkpoint step in *both* seeds (a sustained trend, not
  noise), the late move must be ≤ 10% of the value in both seeds. The first checkpoint is burn-in.
  (The two relative clauses are a review revision; see below.)
- **C3 (seed agreement).** The SB limp frequency of the two seeds differs by ≤ 0.05 at 80M, and the
  limp frequency of each of the two strongest classes differs by ≤ 0.15.
- **T (no artifact trap).** In both seeds the strongest class limps < 50%. Neither of the two
  strongest classes may limp ≥ 25% while Q(limp) − Q(best raise) > 2 SE. The "strongest" classes are
  the two display classes with the highest best-action value at the SB first-in node. That rule is
  game-agnostic (2-7: pat7/pat8; A-5: pat6/pat7; ...). **Scope limit:** T only looks at the two
  strongest classes. Heavier limping by the 3rd-5th strongest class is *not* gated; it is listed
  below ("Trap check across the shipped spots") with a reason for each case.

*Threshold revision (stated honestly).* Before any data, C2 was "≤ 0.03 between 40M and 80M" and C3
was "≤ 0.03 between seeds". The first three spots (2-7 6-max cash 200/150/100) showed trend-free
checkpoint noise of ±0.02-0.03. For example, 200bb seed 1 read 0.327 / 0.350 / 0.339 / 0.318 at
20/40/60/80M, so the original thresholds rejected flat trajectories on noise. Both thresholds were
widened once, before the rest of the matrix was evaluated, to 0.04 and 0.05. The class-level C3
(0.15) and C1/T were not changed.

*Review revision of C2 (post hoc, after the whole matrix was decided).* The absolute-only C2 above
was **wrong for low-frequency spots**. Every high and A-5 trajectory fell overall. In 12 of 15 high
and 13 of 15 A-5 spots it fell at every checkpoint in both seeds; the rest had one flat step. The
worse seed's late drift was 17-50% (high) and 12-31% (A-5) of the frequency per doubling. Many of
these passed only because 0.022-0.038 per doubling is under 0.04 in absolute terms: 33 of the 136
passing seed trajectories (68 spots × 2 seeds) moved monotonically by ≥ 15% of the frequency over
the last doubling. Independent single-threaded re-runs
past the shipped point show that the decline continues:

| spot | shipped (iters) | 160M | 240M | 320M |
|---|---|---|---|---|
| high 6-max cash 50 | 0.0898 (80M) | 0.0665 | 0.0603 | 0.0513 |
| high 6-max cash 200 | 0.0745 (160M) | — | 0.0611 | 0.0563 |
| A-5 6-max cash 25 | 0.1695 (160M) | — | — | 0.1533 |

A power-law fit to the high 6-max cash 50 run (drift 0.023 → 0.015 per doubling, α ≈ 0.6) puts its
limit near 0.02-0.03. So the shipped high frequencies (7-18%) sat **well above the asymptote**, and
the A-5 ones (15-20%) above it too. Because the absolute rule could not tell "noise of ±0.02-0.03
around 0.3" from "a steady 25% fall from 0.1", C2 now also has the two relative clauses. With them,
all 10 A-5 and all 14 high spots that had shipped with the limp fail C2. No deuce, badeucy, badacey or
archie spot changes (their late drifts are ≤ 10% of the frequency, or trend-free). These spots now
ship **without** limp. This is stated as a revision, not as the original rule. The bar for "converged"
was raised after the data was seen, and it was raised in the conservative direction.
Non-convergence is otherwise easy to separate: the rejected MTT V1f drifted 0.05-0.10 per doubling
(MTT 50: 0.52 → 0.62 → 0.72 at 5/20/80M).

**Longer runs (review follow-up, seed 1, 320M, checkpoints 80/160/240M).** Five spots were extended
to test whether the gate's "converged" verdict holds past the deciding run. Four of them shipped with
the limp, and two of those have a sustained trend in both seeds at 80M. The fifth is a borderline
A-5 spot.

| spot (shipped value, run) | 80M | 160M | 240M | 320M | 160M→320M | verdict at 320M |
|---|---|---|---|---|---|---|
| deuce 8-max cash 100 (0.351, 80M) | 0.351 | 0.349 | 0.329 | 0.300 | −0.050 (17%) | **fails C2** |
| badacey 7-max cash 25 (0.414, 80M) | 0.415 | 0.435 | 0.475 | 0.491 | +0.056 (11%, monotone) | **fails C2** |
| badacey 6-max cash 150 (0.371, 80M) | 0.372 | 0.380 | 0.389 | 0.403 | +0.023 (6%, monotone) | passes |
| badeucy 8-max cash 25 (0.339, 80M) | 0.339 | 0.359 | 0.352 | 0.365 | +0.006 (2%) | passes |
| A-5 8-max cash 25 (not shipped) | 0.219 | 0.198 | 0.188 | 0.180 | −0.017 (10%, monotone) | (already no limp) |

The regret bound kept falling in all five (for example deuce 8-max cash 100: 1.08 → 0.73 → 0.59 →
0.50). Rule used: **a longer run can only demote a spot, never promote it**. The same per-seed C2 test
is applied to 160M→320M. So deuce 8-max cash 100 and badacey 7-max cash 25 now ship **without** limp,
and their notes say why. What this shows about the other 40 shipped spots, which were not extended:
- In 2 of the 4 shipped spots tested, the limp frequency moved by more than the C2 tolerance after
  the deciding run. One of them (deuce 8-max cash 100) had looked flat at 80M (0.328 / 0.329 /
  0.342 / 0.351).
- From the shipped 80M value to 320M the four shipped spots moved by 0.03-0.08: deuce 8-max 100
  −0.051, badacey 7-max 25 +0.077, badacey 6-max 150 +0.032, badeucy 8-max 25 +0.026. The two that
  moved most are now demoted. The shipped SB limp frequencies of 2-7, badeucy, badacey and archie
  should therefore be read as **about ±0.05 absolute (≈ ±15%)**, not as converged to the C2 tolerance.
  Every file's note says so.
- The limp stays clearly in use in every one of these runs (0.30-0.49). What is uncertain is the
  exact frequency, not whether the solver limps.
- This fits the earlier probe finding that the SB's limp option is worth ≈ 0 EV
  (−0.005 ± 0.005bb). With limp and raise nearly indifferent for many hands, the frequency is only
  weakly pinned and wanders while the bound keeps falling.
- A-5 8-max cash 25 slowed to 10% per doubling by 320M (0.198 → 0.180). The short-stack A-5 spots
  might pass a two-seed 320M re-run; that was not done.

**Second pass at 160M.** Spots that failed at 80M on convergence (C1-C3) and not on the trap check
were re-solved at **160M** with both seeds (checkpoints 40/80/120/160M) and judged by the same rules,
with 80M→160M as the late segment. The 160M result replaces the 80M one for that spot.
- **A-5, all 15 spots.** Every A-5 trajectory drifted *down* (≈ 0.29 → 0.25 → 0.21 → 0.19 at
  20/40/60/80M), and 9 of 15 failed C2. The 6 that passed did so just under the 0.04 limit, so all
  15 A-5 spots were re-solved at 160M and decided there. At 160M the A-5 SB limp is ≈ 0.15-0.20, and
  it is still falling (at every checkpoint in both seeds in 13 of 15 spots), by 12-31% of its value
  per doubling in the worse seed. Under the revised C2
  **all 15 A-5 spots fail**, so A-5 ships no limp.
- **High, all 15 spots.** High was not re-run beyond 80M/160M. Its SB limp (0.07-0.20) falls at every
  checkpoint in both seeds in 12 of 15 spots, by 17-50% (worse seed) per doubling.
  Under the revised C2 **all 15 high spots fail**, so high ships no limp. Re-running them at 320M was
  not useful: the independent 320M re-runs above were still falling by 20-30% per doubling.
- **Archie 7/8-max: skipped to bound compute.** All 15 Archie spots failed at 80M, with seed gaps up
  to 0.15 and drifts of ±0.05-0.10 in both directions. Only Archie 6-max (5 spots) was re-run at
  160M, as the test; its 7/8-max reruns were skipped: archie_7max_cash_100bb, archie_7max_cash_150bb, archie_7max_cash_200bb, archie_7max_cash_25bb, archie_7max_cash_50bb, archie_8max_cash_100bb, archie_8max_cash_150bb, archie_8max_cash_200bb, archie_8max_cash_25bb, archie_8max_cash_50bb. At 160M, Archie 6-max
  passed in 2 of 5 spots (150bb, 25bb), so some 7/8-max Archie spots might pass at 160M too. They
  ship **without** limp because they were *not tested* beyond 80M, not because 160M failed. Open
  follow-up: about 20 more 160M solves, ≈ 1h wall at 6 parallel.

Spots that still fail ship **without** limp: the leaf-only in-band config at 20M, exactly like MTT,
with `limp.sb_complete = false`. Each of those files' `note` now states the per-spot reason (the
failed criterion with its numbers, and whether the spot was re-tested at 160M). One spot (`badacey`
8-max cash 25) failed the **trap** check: class `pre3` limps 53% in seed 2, and limping beats raising
by +0.16 ± 0.06bb. It was not re-run.

**Trap check across the 42 shipped spots.**
- The strongest class limps 7-41%. The maximum is `badacey` 6-max cash 50, `pre0`, 41%, where
  Q(limp) − Q(best raise) = +0.03 ± 0.08.
- Limp is ahead of raise in 39 of 168 checks (strongest two classes × seed). None of them has a class
  limping ≥ 25% with an advantage above 2 SE.
- The closest calls are:
  - 2-7 7-max cash 50: pat7 limps 27% at +0.13 ± 0.07 (1.9 SE);
  - badacey 6-max cash 150: pre3 limps 49% at +0.30 ± 0.16 (1.8 SE).
- In most shipped spots raising is better than limping for the strongest class.

**Classes outside T's scope (disclosed, not gated).** T looks only at the two strongest classes. In 14
of the 42 shipped spots a *weaker* positive-value class limps heavily while limping beats raising by
more than 2 SE:
- **`pre2` "strong low + weak badugi"**, the 4th-strongest class in badeucy/badacey (0.12-0.15% of
  hands). It limps 76-90% at +0.15 to +0.49bb (2.0-4.9 SE) in 13 spots: badeucy 6-max 100/150/200,
  7-max 100/150/200, 8-max 100/150/200; badacey 6-max 100, 7-max 100/150, 8-max 150. Across all
  badeucy/badacey shipped spots, pre2 limps 2-90%: it limps heavily only at 100-200bb and raises at
  25-50bb (down to −7 SE).
- **`pre6` "2-card to 6-low + made high"** in archie 6-max cash 150 (5th strongest, 4.7% of hands).
  It limps 70% at +0.14 ± 0.07 (2.0 SE), seed 1 only.

Why these are *not* treated as the abstraction artifact that T is meant to catch:
1. The ADR-0016/V1 artifact was structural: only the limped pot had a value street, so the nuts limped
   to reach it. In V1f every BvB pot, limped or raised, has the same draw + post-draw street, so that
   cause is gone.
2. All of these classes are **half-pot hands** in split games: a lock or near-lock on one half and
   little on the other. For such a hand, each extra bb that both players put in comes back only about
   half, so building the pot preflop gains little. Building it also risks being quartered or
   scooped. Keeping the pot small is the textbook play with such hands, and the depth pattern
   (limp deep, raise short) fits that explanation.
3. The strongest class in these games, the scoop hand `pre0` ("strong low + badugi"), limps at most
   41% in any shipped spot and seed, and raising beats limping for it in most of them.

By the same reasoning, the one T rejection (`badacey` 8-max cash 25, `pre3` "med low + badugi",
also a half-pot hand) is probably conservative. It stays rejected under the pre-registered rule,
which was not loosened after the data was seen. A gate that covered every class would remove the limp
from those 14 spots. That alternative was considered and not adopted, for the reasons above; a reader
who disagrees should treat these 14 spots' pre2/pre6 limp rows as unverified.

#### Result per (game, seats, cash depth)

| game | limp shipped | no limp |
|---|---|---|
| deuce | 14/15: 6max 100bb, 6max 150bb, 6max 200bb, 6max 25bb, 6max 50bb, 7max 100bb, 7max 150bb, 7max 200bb, 7max 25bb, 7max 50bb, 8max 150bb, 8max 200bb, 8max 25bb, 8max 50bb | 1/15: 8max 100bb |
| a5 | 0/15: — | 15/15: 6max 100bb, 6max 150bb, 6max 200bb, 6max 25bb, 6max 50bb, 7max 100bb, 7max 150bb, 7max 200bb, 7max 25bb, 7max 50bb, 8max 100bb, 8max 150bb, 8max 200bb, 8max 25bb, 8max 50bb |
| high | 0/15: — | 15/15: 6max 100bb, 6max 150bb, 6max 200bb, 6max 25bb, 6max 50bb, 7max 100bb, 7max 150bb, 7max 200bb, 7max 25bb, 7max 50bb, 8max 100bb, 8max 150bb, 8max 200bb, 8max 25bb, 8max 50bb |
| badeucy | 15/15: 6max 100bb, 6max 150bb, 6max 200bb, 6max 25bb, 6max 50bb, 7max 100bb, 7max 150bb, 7max 200bb, 7max 25bb, 7max 50bb, 8max 100bb, 8max 150bb, 8max 200bb, 8max 25bb, 8max 50bb | 0/15: — |
| badacey | 11/15: 6max 100bb, 6max 150bb, 6max 200bb, 6max 50bb, 7max 100bb, 7max 150bb, 7max 200bb, 7max 50bb, 8max 100bb, 8max 150bb, 8max 50bb | 4/15: 6max 25bb, 7max 25bb, 8max 200bb, 8max 25bb |
| archie | 2/15: 6max 150bb, 6max 25bb | 13/15: 6max 100bb, 6max 200bb, 6max 50bb, 7max 100bb, 7max 150bb, 7max 200bb, 7max 25bb, 7max 50bb, 8max 100bb, 8max 150bb, 8max 200bb, 8max 25bb, 8max 50bb |

**42 of 90 cash spots ship the SB complete; 48 ship without limp.** All 133 MTT spots ship without limp (policy). The review revision moved 26 spots from "limp" to "no limp": all 10 remaining A-5 and all 14 remaining high spots (relative C2), plus badacey_7max_cash_25bb, deuce_8max_cash_100bb (failed C2 in the 320M seed-1 extension, see "Longer runs"). No other spot changed.

#### Per-spot evidence (seed 1 unless noted; the run that decided: 80M or 160M)

| spot | iters | SB limp s1 / s2 | SB limp trajectory s1 (4 checkpoints) | late drift s1/s2 (share of limp) | bound first→last s1 | bound(T)/bound(T/2) s1/s2 | strongest classes (s1): limp, Q(limp)−Q(best raise) ± se | BB checks vs limp | verdict |
|---|---|---|---|---|---|---|---|---|---|
| deuce_6max_cash_100bb | 80M | 0.366 / 0.359 | 0.364 0.344 0.337 0.366 | 0.022 (6%) / 0.011 (3%) | 2.06→0.94 | 0.68/0.68 | pat7 0.09, -0.23±0.11; pat8 0.34, -0.07±0.09 | 0.60 | limp |
| deuce_6max_cash_150bb | 80M | 0.325 / 0.354 | 0.314 0.321 0.340 0.325 | 0.004 (1%) / 0.006 (2%) | 2.42→1.10 | 0.68/0.68 | pat7 0.11, -0.24±0.16; pat8 0.39, -0.09±0.12 | 0.61 | limp |
| deuce_6max_cash_200bb | 80M | 0.318 / 0.334 | 0.327 0.350 0.339 0.318 | 0.032 (10%) / 0.005 (2%) | 2.70→1.19 | 0.67/0.67 | pat7 0.07, -0.44±0.18; pat8 0.36, -0.28±0.15 | 0.61 | limp |
| deuce_6max_cash_25bb | 160M | 0.278 / 0.277 | 0.281 0.288 0.281 0.278 | 0.010 (3%) / 0.013 (5%) | 0.50→0.24 | 0.69/0.69 | pat7 0.12, -0.12±0.04; pat8 0.30, -0.02±0.03 | 0.58 | limp (80M: failed C3:) |
| deuce_6max_cash_50bb | 80M | 0.335 / 0.358 | 0.321 0.328 0.320 0.335 | 0.007 (2%) / 0.008 (2%) | 1.33→0.64 | 0.69/0.69 | pat7 0.32, +0.02±0.07; pat8 0.30, +0.02±0.05 | 0.60 | limp |
| deuce_7max_cash_100bb | 80M | 0.344 / 0.344 | 0.321 0.342 0.359 0.344 | 0.002 (0%) / 0.015 (4%) | 2.19→1.01 | 0.68/0.68 | pat7 0.09, -0.24±0.12; pat8 0.34, -0.11±0.09 | 0.62 | limp |
| deuce_7max_cash_150bb | 80M | 0.337 / 0.325 | 0.324 0.325 0.332 0.337 | 0.012 (4%) / 0.038 (12%) | 2.67→1.19 | 0.67/0.68 | pat7 0.09, -0.64±0.16; pat8 0.31, -0.05±0.13 | 0.62 | limp |
| deuce_7max_cash_200bb | 80M | 0.341 / 0.344 | 0.315 0.305 0.341 0.341 | 0.035 (10%) / 0.001 (0%) | 2.97→1.32 | 0.67/0.66 | pat7 0.09, -0.82±0.22; pat8 0.37, +0.07±0.17 | 0.62 | limp |
| deuce_7max_cash_25bb | 80M | 0.270 / 0.262 | 0.267 0.277 0.262 0.270 | 0.007 (3%) / 0.001 (0%) | 0.74→0.36 | 0.70/0.70 | pat7 0.19, -0.13±0.04; pat8 0.30, -0.07±0.03 | 0.61 | limp |
| deuce_7max_cash_50bb | 80M | 0.356 / 0.355 | 0.293 0.346 0.360 0.356 | 0.009 (3%) / 0.021 (6%) | 1.40→0.66 | 0.69/0.69 | pat7 0.27, +0.13±0.07; pat8 0.42, -0.01±0.05 | 0.61 | limp |
| deuce_8max_cash_100bb | 80M | 0.351 / 0.353 | 0.328 0.329 0.342 0.351 | 0.022 (6%) / 0.019 (5%) | 2.43→1.08 | 0.67/0.67 | pat7 0.10, -0.36±0.12; pat8 0.37, -0.14±0.09 | 0.64 | no limp: C2 320M s1: SB limp drift 160M->320M 0.349->0.299 (17% of limp, monotone; 0.351 0.349 0.329 0.299 at 80/160/240/320M) [shipped with limp before the 320M extension] |
| deuce_8max_cash_150bb | 80M | 0.322 / 0.331 | 0.317 0.330 0.314 0.322 | 0.008 (3%) / 0.001 (0%) | 2.94→1.30 | 0.67/0.67 | pat7 0.10, -0.65±0.17; pat8 0.34, -0.32±0.14 | 0.64 | limp |
| deuce_8max_cash_200bb | 80M | 0.327 / 0.330 | 0.324 0.319 0.321 0.327 | 0.008 (2%) / 0.002 (1%) | 3.35→1.46 | 0.66/0.66 | pat7 0.09, -0.24±0.21; pat8 0.31, +0.03±0.18 | 0.63 | limp |
| deuce_8max_cash_25bb | 80M | 0.276 / 0.269 | 0.249 0.269 0.268 0.276 | 0.007 (2%) / 0.009 (3%) | 0.80→0.38 | 0.69/0.69 | pat7 0.24, -0.01±0.05; pat8 0.40, -0.05±0.04 | 0.62 | limp |
| deuce_8max_cash_50bb | 80M | 0.355 / 0.321 | 0.335 0.337 0.359 0.355 | 0.018 (5%) / 0.030 (9%) | 1.51→0.70 | 0.68/0.69 | pat7 0.36, -0.12±0.07; pat8 0.34, +0.01±0.06 | 0.62 | limp |
| a5_6max_cash_100bb | 160M | 0.167 / 0.170 | 0.216 0.194 0.169 0.167 | 0.027 (16%) / 0.024 (14%) | 1.39→0.66 | 0.69/0.69 | pat6 0.05, -0.28±0.10; pat7 0.15, -0.08±0.11 | 0.63 | no limp: C2 s1: SB limp drift 80M->160M 0.194->0.167 (16% of limp; 0.216 0.194 0.169 0.167); C2 trend s2: SB limp falls at every checkpoint in both seeds and still moves 14% of itself per doubling (0.251 0.194 0.174 0.170) (80M: failed C2) [was "limp" under the absolute-only C2] |
| a5_6max_cash_150bb | 160M | 0.153 / 0.149 | 0.235 0.186 0.166 0.153 | 0.033 (22%) / 0.046 (31%) | 1.60→0.75 | 0.68/0.68 | pat6 0.05, -0.38±0.15; pat7 0.14, -0.15±0.14 | 0.62 | no limp: C2 s1: SB limp drift 80M->160M 0.186->0.153 (22% of limp; 0.235 0.186 0.166 0.153); C2 s2: SB limp drift 80M->160M 0.195->0.149 (31% of limp; 0.226 0.195 0.167 0.149) (80M: failed C2) |
| a5_6max_cash_200bb | 160M | 0.148 / 0.151 | 0.223 0.183 0.153 0.148 | 0.035 (23%) / 0.042 (28%) | 1.76→0.81 | 0.68/0.68 | pat6 0.06, -0.28±0.18; pat7 0.13, -0.35±0.20 | 0.62 | no limp: C2 s1: SB limp drift 80M->160M 0.183->0.148 (23% of limp; 0.223 0.183 0.153 0.148); C2 s2: SB limp drift 80M->160M 0.193->0.151 (28% of limp; 0.211 0.193 0.161 0.151) (80M: failed C2) |
| a5_6max_cash_25bb | 160M | 0.170 / 0.167 | 0.205 0.190 0.179 0.170 | 0.020 (12%) / 0.021 (12%) | 0.54→0.27 | 0.70/0.70 | pat6 0.08, -0.13±0.04; pat7 0.13, -0.12±0.04 | 0.59 | no limp: C2 trend s1: SB limp falls at every checkpoint in both seeds and still moves 12% of itself per doubling (0.205 0.190 0.179 0.170); C2 trend s2: SB limp falls at every checkpoint in both seeds and still moves 12% of itself per doubling (0.207 0.188 0.179 0.167) (80M: failed C2) [was "limp" under the absolute-only C2] |
| a5_6max_cash_50bb | 160M | 0.170 / 0.174 | 0.234 0.187 0.173 0.170 | 0.017 (10%) / 0.024 (14%) | 0.94→0.46 | 0.69/0.70 | pat6 0.09, -0.13±0.06; pat7 0.13, -0.10±0.06 | 0.61 | no limp: C2 trend s2: SB limp falls at every checkpoint in both seeds and still moves 14% of itself per doubling (0.240 0.198 0.184 0.174) (80M: failed C2) [was "limp" under the absolute-only C2] |
| a5_7max_cash_100bb | 160M | 0.181 / 0.167 | 0.240 0.213 0.194 0.181 | 0.032 (18%) / 0.032 (19%) | 1.48→0.69 | 0.68/0.69 | pat6 0.05, -0.36±0.11; pat7 0.18, -0.20±0.11 | 0.63 | no limp: C2 s1: SB limp drift 80M->160M 0.213->0.181 (18% of limp; 0.240 0.213 0.194 0.181); C2 s2: SB limp drift 80M->160M 0.199->0.167 (19% of limp; 0.246 0.199 0.186 0.167) (80M: failed C2) [was "limp" under the absolute-only C2] |
| a5_7max_cash_150bb | 160M | 0.172 / 0.163 | 0.232 0.219 0.188 0.172 | 0.047 (28%) / 0.023 (14%) | 1.75→0.79 | 0.68/0.68 | pat6 0.04, -0.88±0.15; pat7 0.16, -0.16±0.15 | 0.63 | no limp: C2 s1: SB limp drift 80M->160M 0.219->0.172 (28% of limp; 0.232 0.219 0.188 0.172); C2 trend s2: SB limp falls at every checkpoint in both seeds and still moves 14% of itself per doubling (0.236 0.186 0.168 0.163) (80M: failed C2) |
| a5_7max_cash_200bb | 160M | 0.157 / 0.162 | 0.226 0.182 0.166 0.157 | 0.025 (16%) / 0.030 (19%) | 1.93→0.87 | 0.68/0.67 | pat6 0.06, -0.27±0.21; pat7 0.14, +0.13±0.20 | 0.63 | no limp: C2 s1: SB limp drift 80M->160M 0.182->0.157 (16% of limp; 0.226 0.182 0.166 0.157); C2 s2: SB limp drift 80M->160M 0.193->0.162 (19% of limp; 0.220 0.193 0.175 0.162) (80M: failed C2) [was "limp" under the absolute-only C2] |
| a5_7max_cash_25bb | 160M | 0.181 / 0.182 | 0.227 0.203 0.183 0.181 | 0.021 (12%) / 0.011 (6%) | 0.56→0.27 | 0.69/0.70 | pat6 0.10, -0.06±0.05; pat7 0.18, -0.02±0.05 | 0.60 | no limp: C2 trend s1: SB limp falls at every checkpoint in both seeds and still moves 12% of itself per doubling (0.227 0.203 0.183 0.181) (80M: failed C2) [was "limp" under the absolute-only C2] |
| a5_7max_cash_50bb | 160M | 0.184 / 0.195 | 0.247 0.198 0.192 0.184 | 0.014 (8%) / 0.041 (21%) | 0.97→0.46 | 0.69/0.69 | pat6 0.10, -0.18±0.06; pat7 0.13, -0.06±0.07 | 0.62 | no limp: C2 s2: SB limp drift 80M->160M 0.236->0.195 (21% of limp; 0.247 0.236 0.213 0.195) (80M: failed C2) |
| a5_8max_cash_100bb | 160M | 0.185 / 0.184 | 0.249 0.229 0.207 0.185 | 0.044 (24%) / 0.041 (22%) | 1.58→0.73 | 0.68/0.68 | pat6 0.05, -0.20±0.11; pat7 0.18, -0.05±0.12 | 0.64 | no limp: C2 s1: SB limp drift 80M->160M 0.229->0.185 (24% of limp; 0.249 0.229 0.207 0.185); C2 s2: SB limp drift 80M->160M 0.225->0.184 (22% of limp; 0.267 0.225 0.215 0.184) (80M: failed C2) |
| a5_8max_cash_150bb | 160M | 0.194 / 0.176 | 0.231 0.230 0.191 0.194 | 0.036 (19%) / 0.032 (18%) | 1.90→0.86 | 0.68/0.68 | pat6 0.06, -0.48±0.15; pat7 0.20, -0.13±0.16 | 0.64 | no limp: C2 s1: SB limp drift 80M->160M 0.230->0.194 (19% of limp; 0.231 0.230 0.191 0.194); C2 s2: SB limp drift 80M->160M 0.208->0.176 (18% of limp; 0.237 0.208 0.180 0.176) [was "limp" under the absolute-only C2] |
| a5_8max_cash_200bb | 160M | 0.176 / 0.172 | 0.254 0.211 0.196 0.176 | 0.035 (20%) / 0.036 (21%) | 2.14→0.95 | 0.67/0.67 | pat6 0.07, -0.54±0.19; pat7 0.15, -0.35±0.22 | 0.64 | no limp: C2 s1: SB limp drift 80M->160M 0.211->0.176 (20% of limp; 0.254 0.211 0.196 0.176); C2 s2: SB limp drift 80M->160M 0.208->0.172 (21% of limp; 0.280 0.208 0.195 0.172) (80M: failed C2) [was "limp" under the absolute-only C2] |
| a5_8max_cash_25bb | 160M | 0.198 / 0.196 | 0.217 0.218 0.204 0.198 | 0.021 (11%) / 0.030 (15%) | 0.57→0.28 | 0.70/0.70 | pat6 0.12, -0.06±0.05; pat7 0.21, -0.01±0.05 | 0.60 | no limp: C2 s2: SB limp drift 80M->160M 0.226->0.196 (15% of limp; 0.226 0.226 0.209 0.196) [was "limp" under the absolute-only C2] |
| a5_8max_cash_50bb | 160M | 0.202 / 0.199 | 0.243 0.237 0.218 0.202 | 0.036 (18%) / 0.034 (17%) | 1.02→0.48 | 0.69/0.69 | pat6 0.11, -0.22±0.06; pat7 0.13, -0.22±0.07 | 0.63 | no limp: C2 s1: SB limp drift 80M->160M 0.237->0.202 (18% of limp; 0.243 0.237 0.218 0.202); C2 s2: SB limp drift 80M->160M 0.234->0.199 (17% of limp; 0.247 0.234 0.209 0.199) [was "limp" under the absolute-only C2] |
| high_6max_cash_100bb | 80M | 0.107 / 0.096 | 0.176 0.138 0.108 0.107 | 0.031 (29%) / 0.034 (36%) | 1.71→0.79 | 0.68/0.68 | quads_fh 0.04, -0.73±0.11; pat_flush_straight 0.25, -0.07±0.12 | 0.64 | no limp: C2 s1: SB limp drift 40M->80M 0.138->0.107 (29% of limp; 0.176 0.138 0.108 0.107); C2 s2: SB limp drift 40M->80M 0.131->0.096 (36% of limp; 0.140 0.131 0.109 0.096) [was "limp" under the absolute-only C2] |
| high_6max_cash_150bb | 80M | 0.098 / 0.113 | 0.170 0.131 0.118 0.098 | 0.033 (33%) / 0.028 (25%) | 1.98→0.89 | 0.68/0.67 | quads_fh 0.04, -0.92±0.16; pat_flush_straight 0.17, -0.19±0.15 | 0.65 | no limp: C2 s1: SB limp drift 40M->80M 0.131->0.098 (33% of limp; 0.170 0.131 0.118 0.098); C2 s2: SB limp drift 40M->80M 0.141->0.113 (25% of limp; 0.161 0.141 0.118 0.113) [was "limp" under the absolute-only C2] |
| high_6max_cash_200bb | 160M | 0.074 / 0.074 | 0.146 0.112 0.088 0.074 | 0.037 (50%) / 0.027 (36%) | 1.43→0.65 | 0.68/0.68 | quads_fh 0.03, -1.01±0.19; pat_flush_straight 0.11, -0.09±0.18 | 0.64 | no limp: C2 s1: SB limp drift 80M->160M 0.112->0.074 (50% of limp; 0.146 0.112 0.088 0.074); C2 s2: SB limp drift 80M->160M 0.101->0.074 (36% of limp; 0.149 0.101 0.080 0.074) (80M: failed C2) [was "limp" under the absolute-only C2] |
| high_6max_cash_25bb | 80M | 0.148 / 0.149 | 0.223 0.168 0.151 0.148 | 0.020 (14%) / 0.033 (22%) | 0.69→0.34 | 0.70/0.70 | quads_fh 0.26, -0.12±0.05; pat_flush_straight 0.20, +0.00±0.06 | 0.65 | no limp: C2 s2: SB limp drift 40M->80M 0.181->0.149 (22% of limp; 0.234 0.181 0.168 0.149); C2 trend s1: SB limp falls at every checkpoint in both seeds and still moves 14% of itself per doubling (0.223 0.168 0.151 0.148) [was "limp" under the absolute-only C2] |
| high_6max_cash_50bb | 80M | 0.090 / 0.085 | 0.147 0.116 0.098 0.090 | 0.026 (29%) / 0.038 (44%) | 1.21→0.58 | 0.69/0.69 | quads_fh 0.06, -0.30±0.08; pat_flush_straight 0.19, -0.08±0.08 | 0.64 | no limp: C2 s1: SB limp drift 40M->80M 0.116->0.090 (29% of limp; 0.147 0.116 0.098 0.090); C2 s2: SB limp drift 40M->80M 0.122->0.085 (44% of limp; 0.143 0.122 0.108 0.085) [was "limp" under the absolute-only C2] |
| high_7max_cash_100bb | 80M | 0.102 / 0.112 | 0.192 0.128 0.114 0.102 | 0.026 (25%) / 0.038 (34%) | 1.88→0.85 | 0.68/0.67 | quads_fh 0.04, -0.67±0.14; pat_flush_straight 0.20, -0.05±0.13 | 0.65 | no limp: C2 s1: SB limp drift 40M->80M 0.128->0.102 (25% of limp; 0.192 0.128 0.114 0.102); C2 s2: SB limp drift 40M->80M 0.150->0.112 (34% of limp; 0.161 0.150 0.131 0.112) [was "limp" under the absolute-only C2] |
| high_7max_cash_150bb | 80M | 0.114 / 0.108 | 0.192 0.149 0.128 0.114 | 0.036 (32%) / 0.021 (19%) | 2.18→0.98 | 0.67/0.67 | quads_fh 0.05, -0.91±0.16; pat_flush_straight 0.20, -0.18±0.17 | 0.66 | no limp: C2 s1: SB limp drift 40M->80M 0.149->0.114 (32% of limp; 0.192 0.149 0.128 0.114); C2 s2: SB limp drift 40M->80M 0.129->0.108 (19% of limp; 0.162 0.129 0.133 0.108) [was "limp" under the absolute-only C2] |
| high_7max_cash_200bb | 80M | 0.118 / 0.108 | 0.207 0.145 0.126 0.118 | 0.027 (23%) / 0.037 (34%) | 2.43→1.07 | 0.67/0.66 | quads_fh 0.06, -0.91±0.22; pat_flush_straight 0.17, -0.13±0.21 | 0.65 | no limp: C2 s1: SB limp drift 40M->80M 0.145->0.118 (23% of limp; 0.207 0.145 0.126 0.118); C2 s2: SB limp drift 40M->80M 0.145->0.108 (34% of limp; 0.173 0.145 0.133 0.108) [was "limp" under the absolute-only C2] |
| high_7max_cash_25bb | 160M | 0.136 / 0.126 | 0.200 0.176 0.152 0.136 | 0.041 (30%) / 0.038 (30%) | 0.50→0.25 | 0.69/0.69 | quads_fh 0.33, -0.04±0.06; pat_flush_straight 0.26, -0.01±0.05 | 0.65 | no limp: C2 s1: SB limp drift 80M->160M 0.176->0.136 (30% of limp; 0.200 0.176 0.152 0.136); C2 s2: SB limp drift 80M->160M 0.164->0.126 (30% of limp; 0.211 0.164 0.137 0.126) (80M: failed C2) |
| high_7max_cash_50bb | 80M | 0.095 / 0.115 | 0.167 0.130 0.118 0.095 | 0.035 (36%) / 0.015 (13%) | 1.29→0.60 | 0.69/0.69 | quads_fh 0.07, -0.57±0.08; pat_flush_straight 0.19, -0.17±0.08 | 0.65 | no limp: C2 s1: SB limp drift 40M->80M 0.130->0.095 (36% of limp; 0.167 0.130 0.118 0.095); C2 trend s2: SB limp falls at every checkpoint in both seeds and still moves 13% of itself per doubling (0.149 0.130 0.117 0.115) [was "limp" under the absolute-only C2] |
| high_8max_cash_100bb | 160M | 0.093 / 0.090 | 0.157 0.115 0.095 0.093 | 0.022 (24%) / 0.030 (34%) | 1.40→0.63 | 0.68/0.67 | quads_fh 0.04, -0.68±0.13; pat_flush_straight 0.20, -0.33±0.12 | 0.64 | no limp: C2 s1: SB limp drift 80M->160M 0.115->0.093 (24% of limp; 0.157 0.115 0.095 0.093); C2 s2: SB limp drift 80M->160M 0.120->0.090 (34% of limp; 0.149 0.120 0.106 0.090) (80M: failed C2) [was "limp" under the absolute-only C2] |
| high_8max_cash_150bb | 80M | 0.120 / 0.138 | 0.175 0.144 0.134 0.120 | 0.024 (20%) / 0.004 (3%) | 2.47→1.08 | 0.66/0.66 | quads_fh 0.07, -0.91±0.18; pat_flush_straight 0.21, +0.02±0.16 | 0.66 | no limp: C2 s1: SB limp drift 40M->80M 0.144->0.120 (20% of limp; 0.175 0.144 0.134 0.120) [was "limp" under the absolute-only C2] |
| high_8max_cash_200bb | 160M | 0.089 / 0.097 | 0.157 0.116 0.105 0.089 | 0.027 (31%) / 0.027 (28%) | 1.81→0.80 | 0.66/0.66 | quads_fh 0.05, -0.34±0.22; pat_flush_straight 0.11, -0.11±0.21 | 0.65 | no limp: C2 s1: SB limp drift 80M->160M 0.116->0.089 (31% of limp; 0.157 0.116 0.105 0.089); C2 s2: SB limp drift 80M->160M 0.123->0.097 (28% of limp; 0.163 0.123 0.107 0.097) (80M: failed C2) [was "limp" under the absolute-only C2] |
| high_8max_cash_25bb | 80M | 0.180 / 0.198 | 0.238 0.211 0.199 0.180 | 0.031 (17%) / 0.024 (12%) | 0.79→0.38 | 0.69/0.69 | quads_fh 0.27, +0.01±0.06; pat_flush_straight 0.31, -0.00±0.05 | 0.66 | no limp: C2 s1: SB limp drift 40M->80M 0.211->0.180 (17% of limp; 0.238 0.211 0.199 0.180); C2 trend s2: SB limp falls at every checkpoint in both seeds and still moves 12% of itself per doubling (0.242 0.222 0.219 0.198) [was "limp" under the absolute-only C2] |
| high_8max_cash_50bb | 80M | 0.112 / 0.115 | 0.167 0.145 0.133 0.112 | 0.033 (29%) / 0.012 (10%) | 1.39→0.65 | 0.68/0.69 | quads_fh 0.11, -0.19±0.09; pat_flush_straight 0.17, -0.13±0.09 | 0.64 | no limp: C2 s1: SB limp drift 40M->80M 0.145->0.112 (29% of limp; 0.167 0.145 0.133 0.112) [was "limp" under the absolute-only C2] |
| badeucy_6max_cash_100bb | 80M | 0.268 / 0.258 | 0.265 0.272 0.268 0.268 | 0.004 (1%) / 0.010 (4%) | 1.22→0.56 | 0.68/0.67 | pre0 0.08, -0.72±0.10; pre3 0.32, -0.08±0.10 | 0.57 | limp |
| badeucy_6max_cash_150bb | 80M | 0.274 / 0.267 | 0.267 0.259 0.266 0.274 | 0.015 (6%) / 0.004 (2%) | 1.43→0.66 | 0.68/0.68 | pre0 0.11, -0.50±0.14; pre3 0.31, +0.20±0.15 | 0.59 | limp |
| badeucy_6max_cash_200bb | 160M | 0.266 / 0.280 | 0.267 0.271 0.269 0.266 | 0.006 (2%) / 0.014 (5%) | 1.07→0.49 | 0.68/0.68 | pre0 0.27, -0.10±0.17; pre1 0.19, -0.08±0.12 | 0.57 | limp (80M: failed C3:) |
| badeucy_6max_cash_25bb | 80M | 0.345 / 0.346 | 0.313 0.332 0.344 0.345 | 0.013 (4%) / 0.011 (3%) | 0.37→0.18 | 0.69/0.69 | pre0 0.16, -0.17±0.05; pre3 0.24, +0.04±0.05 | 0.61 | limp |
| badeucy_6max_cash_50bb | 80M | 0.277 / 0.267 | 0.277 0.269 0.271 0.277 | 0.008 (3%) / 0.003 (1%) | 0.77→0.36 | 0.69/0.69 | pre0 0.20, -0.12±0.07; pre3 0.32, +0.03±0.07 | 0.57 | limp |
| badeucy_7max_cash_100bb | 80M | 0.271 / 0.268 | 0.289 0.276 0.273 0.271 | 0.004 (2%) / 0.014 (5%) | 1.20→0.55 | 0.67/0.67 | pre0 0.11, -0.56±0.13; pre1 0.23, -0.26±0.09 | 0.57 | limp |
| badeucy_7max_cash_150bb | 80M | 0.265 / 0.262 | 0.261 0.274 0.266 0.265 | 0.008 (3%) / 0.009 (3%) | 1.49→0.66 | 0.67/0.67 | pre0 0.15, -0.08±0.16; pre3 0.29, -0.29±0.18 | 0.59 | limp |
| badeucy_7max_cash_200bb | 80M | 0.270 / 0.275 | 0.277 0.275 0.276 0.270 | 0.005 (2%) / 0.006 (2%) | 1.67→0.75 | 0.67/0.67 | pre0 0.14, -0.61±0.19; pre3 0.28, -0.57±0.19 | 0.59 | limp |
| badeucy_7max_cash_25bb | 80M | 0.353 / 0.343 | 0.319 0.349 0.345 0.353 | 0.004 (1%) / 0.033 (10%) | 0.35→0.17 | 0.69/0.68 | pre0 0.15, -0.19±0.06; pre3 0.26, +0.07±0.06 | 0.62 | limp |
| badeucy_7max_cash_50bb | 80M | 0.263 / 0.270 | 0.280 0.261 0.274 0.263 | 0.002 (1%) / 0.013 (5%) | 0.73→0.34 | 0.68/0.68 | pre0 0.27, -0.26±0.08; pre3 0.29, -0.04±0.09 | 0.58 | limp |
| badeucy_8max_cash_100bb | 80M | 0.274 / 0.273 | 0.288 0.280 0.287 0.274 | 0.007 (2%) / 0.020 (7%) | 1.27→0.55 | 0.67/0.67 | pre0 0.12, -0.25±0.15; pre3 0.30, -0.31±0.16 | 0.58 | limp |
| badeucy_8max_cash_150bb | 80M | 0.276 / 0.262 | 0.289 0.275 0.278 0.276 | 0.001 (0%) / 0.009 (4%) | 1.57→0.68 | 0.67/0.66 | pre0 0.14, -0.76±0.19; pre3 0.27, -0.07±0.19 | 0.60 | limp |
| badeucy_8max_cash_200bb | 80M | 0.289 / 0.265 | 0.268 0.272 0.285 0.289 | 0.017 (6%) / 0.001 (1%) | 1.87→0.79 | 0.66/0.65 | pre0 0.16, -0.72±0.25; pre3 0.32, -0.30±0.24 | 0.59 | limp |
| badeucy_8max_cash_25bb | 80M | 0.339 / 0.325 | 0.285 0.312 0.339 0.339 | 0.027 (8%) / 0.016 (5%) | 0.35→0.16 | 0.69/0.68 | pre0 0.12, -0.24±0.06; pre3 0.29, +0.04±0.07 | 0.62 | limp |
| badeucy_8max_cash_50bb | 80M | 0.264 / 0.292 | 0.308 0.270 0.262 0.264 | 0.006 (2%) / 0.010 (4%) | 0.74→0.34 | 0.67/0.68 | pre0 0.23, -0.45±0.10; pre3 0.27, +0.12±0.10 | 0.59 | limp |
| badacey_6max_cash_100bb | 80M | 0.372 / 0.359 | 0.321 0.356 0.353 0.372 | 0.016 (4%) / 0.002 (1%) | 1.43→0.65 | 0.69/0.68 | pre0 0.17, -0.27±0.11; pre1 0.35, -0.02±0.08 | 0.61 | limp |
| badacey_6max_cash_150bb | 80M | 0.371 / 0.359 | 0.321 0.341 0.359 0.371 | 0.031 (8%) / 0.035 (10%) | 1.67→0.77 | 0.68/0.69 | pre0 0.25, -0.21±0.14; pre3 0.49, +0.30±0.16 | 0.62 | limp |
| badacey_6max_cash_200bb | 160M | 0.370 / 0.373 | 0.309 0.350 0.373 0.370 | 0.020 (5%) / 0.005 (1%) | 1.24→0.57 | 0.69/0.68 | pre0 0.29, -0.38±0.17; pre1 0.34, +0.04±0.12 | 0.61 | limp (80M: failed C2, C3:) |
| badacey_6max_cash_25bb | 160M | 0.473 / 0.480 | 0.379 0.424 0.454 0.473 | 0.049 (10%) / 0.032 (7%) | 0.31→0.15 | 0.69/0.68 | pre0 0.12, -0.14±0.05; pre3 0.58, +0.01±0.05 | 0.63 | no limp: C2 s1: SB limp drift 80M->160M 0.424->0.473 (10% of limp; 0.379 0.424 0.454 0.473) (80M: failed C2) |
| badacey_6max_cash_50bb | 80M | 0.343 / 0.352 | 0.317 0.334 0.347 0.343 | 0.009 (3%) / 0.001 (0%) | 0.91→0.43 | 0.68/0.69 | pre0 0.33, -0.13±0.08; pre3 0.44, -0.01±0.08 | 0.61 | limp |
| badacey_7max_cash_100bb | 80M | 0.352 / 0.370 | 0.342 0.374 0.341 0.352 | 0.022 (6%) / 0.027 (7%) | 1.46→0.66 | 0.67/0.68 | pre0 0.20, -0.28±0.12; pre1 0.26, +0.08±0.09 | 0.62 | limp |
| badacey_7max_cash_150bb | 80M | 0.359 / 0.367 | 0.320 0.338 0.344 0.359 | 0.021 (6%) / 0.026 (7%) | 1.77→0.79 | 0.67/0.67 | pre0 0.29, -0.30±0.15; pre1 0.25, +0.03±0.11 | 0.62 | limp |
| badacey_7max_cash_200bb | 160M | 0.381 / 0.378 | 0.302 0.354 0.372 0.381 | 0.027 (7%) / 0.032 (8%) | 1.33→0.60 | 0.68/0.68 | pre0 0.27, -0.27±0.18; pre1 0.38, -0.08±0.12 | 0.61 | limp (80M: failed C2) |
| badacey_7max_cash_25bb | 80M | 0.414 / 0.429 | 0.332 0.382 0.413 0.414 | 0.032 (8%) / 0.031 (7%) | 0.44→0.21 | 0.69/0.69 | pre0 0.11, -0.23±0.05; pre3 0.53, +0.01±0.06 | 0.63 | no limp: C2 320M s1: SB limp drift 160M->320M 0.435->0.491 (11% of limp, monotone; 0.414 0.435 0.475 0.491 at 80/160/240/320M) [shipped with limp before the 320M extension] |
| badacey_7max_cash_50bb | 80M | 0.339 / 0.339 | 0.336 0.318 0.308 0.339 | 0.022 (6%) / 0.015 (5%) | 0.91→0.42 | 0.69/0.68 | pre0 0.28, -0.21±0.08; pre3 0.48, +0.03±0.09 | 0.62 | limp |
| badacey_8max_cash_100bb | 80M | 0.327 / 0.352 | 0.296 0.347 0.351 0.327 | 0.021 (6%) / 0.015 (4%) | 1.55→0.68 | 0.66/0.68 | pre0 0.22, -0.22±0.13; pre1 0.23, +0.00±0.10 | 0.62 | limp |
| badacey_8max_cash_150bb | 80M | 0.330 / 0.340 | 0.268 0.325 0.322 0.330 | 0.005 (1%) / 0.016 (5%) | 1.92→0.83 | 0.67/0.66 | pre0 0.17, -0.31±0.16; pre3 0.43, +0.10±0.18 | 0.63 | limp |
| badacey_8max_cash_200bb | 160M | 0.357 / 0.382 | 0.306 0.353 0.341 0.357 | 0.004 (1%) / 0.062 (16%) | 1.43→0.63 | 0.67/0.68 | pre0 0.26, -0.23±0.19; pre1 0.31, -0.18±0.15 | 0.62 | no limp: C2 s2: SB limp drift 80M->160M 0.320->0.382 (16% of limp; 0.319 0.320 0.368 0.382) (80M: failed C2) |
| badacey_8max_cash_25bb | 80M | 0.390 / 0.395 | 0.332 0.381 0.378 0.390 | 0.009 (2%) / 0.030 (8%) | 0.45→0.22 | 0.69/0.69 | pre0 0.26, -0.10±0.06; pre3 0.49, +0.11±0.06 | 0.63 | no limp: T s2: pre3 limps 0.53 and limp beats raise by +0.163±0.064 |
| badacey_8max_cash_50bb | 80M | 0.335 / 0.356 | 0.324 0.326 0.340 0.335 | 0.009 (3%) / 0.018 (5%) | 0.94→0.43 | 0.68/0.68 | pre0 0.28, +0.03±0.09; pre1 0.28, -0.07±0.07 | 0.63 | limp |
| archie_6max_cash_100bb | 160M | 0.366 / 0.320 | 0.381 0.428 0.421 0.366 | 0.062 (17%) / 0.037 (12%) | 0.66→0.33 | 0.69/0.70 | pre0 0.17, -4.15±0.26; pre2 0.24, -0.27±0.11 | 0.63 | no limp: C2 s1: SB limp drift 80M->160M 0.428->0.366 (17% of limp; 0.381 0.428 0.421 0.366) (80M: failed C2, C3:) |
| archie_6max_cash_150bb | 160M | 0.329 / 0.377 | 0.344 0.355 0.367 0.329 | 0.026 (8%) / 0.017 (4%) | 0.94→0.46 | 0.69/0.69 | pre0 0.15, -6.43±0.49; pre2 0.29, -0.12±0.12 | 0.62 | limp (80M: failed C2) |
| archie_6max_cash_200bb | 160M | 0.365 / 0.313 | 0.318 0.375 0.390 0.365 | 0.009 (3%) / 0.112 (36%) | 1.16→0.59 | 0.70/0.78 | pre0 0.38, -6.54±0.52; pre2 0.29, -0.17±0.18 | 0.66 | no limp: C1 s2: bound(160M)/bound(80M)=0.78 > 0.76 (stalled); C2 s2: SB limp drift 80M->160M 0.425->0.313 (36% of limp; 0.355 0.425 0.298 0.313); C3: seeds disagree on SB limp 0.365 vs 0.313 (80M: failed C2) |
| archie_6max_cash_25bb | 160M | 0.297 / 0.282 | 0.328 0.333 0.302 0.297 | 0.036 (12%) / 0.007 (2%) | 0.19→0.10 | 0.69/0.71 | pre0 0.18, -0.32±0.07; pre2 0.29, +0.03±0.04 | 0.61 | limp (80M: failed C3:) |
| archie_6max_cash_50bb | 160M | 0.334 / 0.365 | 0.375 0.356 0.353 0.334 | 0.022 (7%) / 0.062 (17%) | 0.41→0.20 | 0.69/0.72 | pre0 0.14, -1.57±0.15; pre2 0.28, -0.10±0.07 | 0.61 | no limp: C2 s2: SB limp drift 80M->160M 0.303->0.365 (17% of limp; 0.305 0.303 0.384 0.365) (80M: failed C3:) |
| archie_7max_cash_100bb | 80M | 0.337 / 0.411 | 0.273 0.352 0.345 0.337 | 0.015 (4%) / 0.045 (11%) | 0.85→0.42 | 0.68/0.65 | pre0 0.04, -7.34±0.41; pre2 0.28, -0.02±0.14 | 0.70 | no limp: C2 s2: SB limp drift 40M->80M 0.366->0.411 (11% of limp; 0.331 0.366 0.426 0.411); C3: seeds disagree on SB limp 0.337 vs 0.411 |
| archie_7max_cash_150bb | 80M | 0.306 / 0.366 | 0.327 0.304 0.329 0.306 | 0.002 (1%) / 0.041 (11%) | 1.20→0.58 | 0.69/0.71 | pre0 0.29, -4.36±0.47; pre2 0.31, -0.10±0.21 | 0.69 | no limp: C2 s2: SB limp drift 40M->80M 0.325->0.366 (11% of limp; 0.388 0.325 0.364 0.366); C3: seeds disagree on SB limp 0.306 vs 0.366; C3: seeds disagree on pre0 limp 0.29 vs 0.11 |
| archie_7max_cash_200bb | 80M | 0.346 / 0.320 | 0.314 0.379 0.341 0.346 | 0.033 (10%) / 0.069 (22%) | 1.37→0.73 | 0.71/0.74 | pre0 0.29, -10.54±0.77; pre2 0.37, -0.29±0.21 | 0.71 | no limp: C2 s2: SB limp drift 40M->80M 0.389->0.320 (22% of limp; 0.310 0.389 0.330 0.320) |
| archie_7max_cash_25bb | 80M | 0.315 / 0.238 | 0.224 0.264 0.329 0.315 | 0.051 (16%) / 0.031 (13%) | 0.23→0.12 | 0.71/0.70 | pre0 0.20, -0.61±0.12; pre2 0.13, -0.13±0.05 | 0.65 | no limp: C2 s1: SB limp drift 40M->80M 0.264->0.315 (16% of limp; 0.224 0.264 0.329 0.315); C3: seeds disagree on SB limp 0.315 vs 0.238 |
| archie_7max_cash_50bb | 80M | 0.277 / 0.398 | 0.311 0.323 0.264 0.277 | 0.046 (17%) / 0.078 (20%) | 0.48→0.24 | 0.71/0.70 | pre0 0.19, -2.42±0.23; pre2 0.24, -0.08±0.09 | 0.66 | no limp: C2 s1: SB limp drift 40M->80M 0.323->0.277 (17% of limp; 0.311 0.323 0.264 0.277); C2 s2: SB limp drift 40M->80M 0.320->0.398 (20% of limp; 0.288 0.320 0.395 0.398); C3: seeds disagree on SB limp 0.277 vs 0.398 |
| archie_8max_cash_100bb | 80M | 0.333 / 0.342 | 0.232 0.391 0.302 0.333 | 0.058 (17%) / 0.050 (15%) | 0.79→0.39 | 0.74/0.74 | pre0 0.20, -3.49±0.46; pre2 0.35, -0.25±0.19 | 0.69 | no limp: C2 s1: SB limp drift 40M->80M 0.391->0.333 (17% of limp; 0.232 0.391 0.302 0.333); C2 s2: SB limp drift 40M->80M 0.292->0.342 (15% of limp; 0.247 0.292 0.310 0.342); C3: seeds disagree on pre2 limp 0.35 vs 0.53 |
| archie_8max_cash_150bb | 80M | 0.329 / 0.293 | 0.194 0.284 0.320 0.329 | 0.045 (14%) / 0.104 (35%) | 1.01→0.50 | 0.65/0.72 | pre0 0.06, -21.16±1.18; pre2 0.37, -0.04±0.25 | 0.71 | no limp: C2 s1: SB limp drift 40M->80M 0.284->0.329 (14% of limp; 0.194 0.284 0.320 0.329); C2 s2: SB limp drift 40M->80M 0.397->0.293 (35% of limp; 0.363 0.397 0.322 0.293); C3: seeds disagree on pre0 limp 0.06 vs 0.23 |
| archie_8max_cash_200bb | 80M | 0.293 / 0.447 | 0.378 0.314 0.326 0.293 | 0.021 (7%) / 0.071 (16%) | 1.25→0.66 | 0.72/0.71 | pre0 0.43, -5.95±1.04; pre9 0.25, +0.05±0.97 | 0.68 | no limp: C2 s2: SB limp drift 40M->80M 0.376->0.447 (16% of limp; 0.276 0.376 0.378 0.447); C3: seeds disagree on SB limp 0.293 vs 0.447; C3: seeds disagree on pre9 limp 0.25 vs 0.43 |
| archie_8max_cash_25bb | 80M | 0.276 / 0.262 | 0.220 0.252 0.261 0.276 | 0.024 (9%) / 0.040 (15%) | 0.20→0.10 | 0.71/0.71 | pre0 0.26, -0.54±0.16; pre9 0.23, -0.30±0.18 | 0.66 | no limp: C2 s2: SB limp drift 40M->80M 0.222->0.262 (15% of limp; 0.192 0.222 0.256 0.262) |
| archie_8max_cash_50bb | 80M | 0.342 / 0.336 | 0.245 0.241 0.345 0.342 | 0.101 (30%) / 0.018 (5%) | 0.42→0.21 | 0.70/0.66 | pre0 0.23, -1.17±0.23; pre2 0.20, -0.12±0.13 | 0.67 | no limp: C2 s1: SB limp drift 40M->80M 0.241->0.342 (30% of limp; 0.245 0.241 0.345 0.342) |

### 3. What was rejected, with numbers (probe, 2-7, `crates/deuce-cli/src/sixmax_probe.rs`)

| variant | verdict | numbers |
|---|---|---|
| **V0**: all seats may limp, equity leaf (ADR-0016 shape) | degenerate | Converged and seed-stable, but the nuts trap-limp. SB pat7/pat8 limp 80/73% (MTT 10) and 85/84% (MTT 20); UTG pat7 48% at MTT 20; cash 100 SB pat8 62%. Raising cannot get value without a post-draw street. |
| **V1**: SB complete, post-draw only in the *limped* pot | degenerate (structural) | Converged (bound ≈ baseline, 0.506 vs 0.493 at cash 100; seeds ±0.03), but pat7/pat8 limp 35/63% (cash 100), 62/75% (cash 25), 78/83% (MTT 50), 94/92% (MTT 20), 91/88% (MTT 10). Limp − best raise is +0.05…+0.18bb, limp-weighted. Only the limped pot has a value street, so the nuts limp to reach it. |
| **V2**: every seat may open-limp, post-draw only in limped pots | degenerate and unconverged | UTG pat7 limps 55-97%. 257-387k infosets (3-7× baseline); bound 0.7-1.7bb (3-15× baseline), still falling at 20M. |
| **V1f at MTT** (1.5bb BB ante) | unconverged (MTT 50/20) or trap-weighted (MTT 10) | SB limp 0.52 → 0.62 → 0.72 (MTT 50) and 0.31 → 0.46 → 0.64 (MTT 20) at 5/20/80M, still drifting. MTT 10 is stable (0.14/0.14/0.15), but pat7 limps 75% and pat8 62%, and limp beats raise by +0.12 ± 0.03bb for pat7: fails T. The option was worth +0.002 ± 0.004 to +0.03bb to the SB. |
| **V1f in cash** | **viable** (this ADR) | Earlier probe (default 2/3 lattice): SB limps 26-34% and is stable over 20→80M and across seeds. The limp range is mostly draws; pat7 limps 7-14%, and raising beats limping for pat7 by 0.15-0.39bb (≥ 4 SE). The option is worth −0.005 ± 0.005bb (cash 100) and +0.002 ± 0.004bb (cash 25) to the SB: real but ~0 EV. It is shipped because the user asked for limping wherever it is GTO-viable, not because it gains. |

V0/V1/V2/MTT-V1f are not shipped and remain available only as probe flags
(`with_limp`, `with_sb_limp`, `with_post_draw_limped`, `with_post_draw_bvb`).

### 4. Viability of the in-band lattice (task-2 probes)

Two solves per spot at 20M: `inband` (production) and `control` (in-band ∪ {2.0, 3.0} ∪ jam, i.e. the
old sizes stay available). Measures:
1. **One-shot loss:** EV lost per *opened* hand if a seat must use its best in-band size against
   the control equilibrium (common random numbers, SE).
2. **Equilibrium ΔEV:** seat EV in the `inband` re-solve minus the `control` solve (4M deals,
   SE ≈ 0.002).

The earlier probe (2-7 6/8-max, cash 100/50/25, MTT 75/40/20) found |ΔEV| ≤ 0.036 bb/hand.
This round covers the other games and the new MTT bands.

**Probe scope (limitation).** Every lattice probe, the earlier round and this one, ran
`limp=none` with the leaf-only tree: no SB complete and no BvB post-draw. That is the shipped tree
for MTT and for the 48 no-limp cash files. For the **42 cash spots that ship V1f** (limp + BvB
post-draw), the in-band lattice cost was **not measured on the shipped tree**. The no-limp
measurement is used as a proxy. Three of the probed cash spots below ship V1f: badacey/badeucy 6-max
cash 100 and deuce 6-max cash 200.

| spot | regret bound in-band / control | worst seat EV(in-band)−EV(control) bb/hand (±se) | max one-shot loss per open bb (seat) | mean in-band share of control opens |
|---|---|---|---|---|
| a5_6max_cash_100bb | 0.463 / 0.668 | -0.007 (±0.002) HJ | 0.021 (UTG2) | 0.54 |
| a5_6max_mtt_20bb | 0.171 / 0.215 | -0.006 (±0.002) BTN | 0.032 (BTN) | 0.65 |
| archie_6max_cash_100bb | 0.119 / 0.169 | -0.006 (±0.001) UTG2 | 0.029 (UTG2) | 0.63 |
| archie_6max_mtt_20bb | 0.030 / 0.038 | -0.009 (±0.001) SB | 0.051 (SB) | 0.78 |
| badacey_6max_cash_100bb | 0.241 / 0.351 | -0.013 (±0.001) BTN | 0.051 (BTN) | 0.38 |
| badacey_6max_mtt_20bb | 0.068 / 0.087 | -0.005 (±0.001) UTG2 | 0.000 () | 0.98 |
| badeucy_6max_cash_100bb | 0.199 / 0.291 | -0.012 (±0.001) CO | 0.065 (BTN) | 0.34 |
| badeucy_6max_mtt_20bb | 0.048 / 0.063 | +0.014 (±0.002) SB | 0.000 () | 0.98 |
| deuce_3max_mtt_30bb | 0.054 / 0.067 | -0.023 (±0.002) BTN | 0.034 (BTN) | 0.61 |
| deuce_4max_mtt_10bb | 0.021 / 0.028 | +0.003 (±0.002) SB | 0.000 () | 0.99 |
| deuce_5max_mtt_20bb | 0.113 / 0.142 | +0.008 (±0.002) SB | 0.008 (BTN) | 0.75 |
| deuce_5max_mtt_60bb | 0.280 / 0.458 | -0.018 (±0.002) BTN | 0.024 (BTN) | 0.31 |
| deuce_6max_cash_200bb | 0.749 / 1.067 | -0.010 (±0.003) BTN | 0.039 (BTN) | 0.48 |
| deuce_6max_mtt_100bb | 0.555 / 0.926 | -0.024 (±0.002) UTG2 | 0.025 (BTN) | 0.38 |
| deuce_6max_mtt_10bb | 0.053 / 0.067 | +0.002 (±0.002) SB | 0.001 (UTG2) | 0.95 |
| deuce_6max_mtt_30bb | 0.248 / 0.331 | -0.011 (±0.002) BTN | 0.021 (BTN) | 0.63 |
| deuce_6max_mtt_50bb | 0.368 / 0.612 | -0.015 (±0.002) UTG2 | 0.029 (BTN) | 0.36 |
| high_6max_cash_100bb | 0.463 / 0.668 | -0.012 (±0.002) UTG2 | 0.049 (UTG2) | 0.62 |
| high_6max_mtt_20bb | 0.178 / 0.225 | -0.009 (±0.002) CO | 0.017 (BTN) | 0.71 |

**Verdict: viable everywhere probed.** The worst seat loses 0.024 bb/hand (2-7 6-max MTT 100 UTG).
That is ≤ 5% of each solve's own regret bound and ≪ its mc-BR. As before, the solver is close to
indifferent between sizes but leans to 3x at LP/SB in deep cash (BTN 55-88% of control opens in the
badugi games). That makes "2.0-2.3 late" cheap but not preferred: it costs 0.03-0.065bb per *open*
at the BTN, and 0.010-0.013 bb/hand at equilibrium.

### 5. Export contract (sixmax files; web and engine agree)

- New top-level `"limp": {"sb_complete": bool, "post_draw_bvb": bool}` and
  `"open_sizes_by_seat": {"<POS>": [lo, hi]}` (nominal "to" sizes; the gated open-jam is an `allin`
  action in the tree, not listed here).
- Tree: the SB complete is a node action with `"kind": "limp"`, `size_bb` 1 (it is no longer exported
  as `"call"`). An unraised non-BB call is labelled `limp` in the tree walks and in `label_actions`.
  Per-seat open sizes are visible as `raise` actions with their "to" amount.
- `rfi[SB]` rows carry `limp` next to `fold` / `open` (and the legacy `call: 0`). Other seats are
  unchanged: `{call: 0, fold, open}`.
- With `post_draw_bvb`, BvB pots (limped or raised, nobody all-in) continue past preflop:
  - draw-decision nodes (`pat` / `draw1` / `draw2` / `draw3`, `post: false`, rows keyed by `classes`);
  - post-draw betting nodes (`check` / `bet` / `call` / `raise` / `fold`, `post: true`, rows keyed by
    `post_classes`, best → worst).
  Pots stay heads-up; `post_draw: true`, `post_classes` filled. Leaf-only files keep
  `post_draw: false` and an empty `post_classes`.
- **Reach-pruned continuations (`pruned: true`, review fix).** The export walk keeps only lines with
  reach ≥ 0.03% preflop / 0.002% post-draw. Before this fix, a low-reach line that the engine plays on
  looked exactly like a hand-ending terminal: its `to` child was simply absent. Every V1f file has
  such BvB closing calls (e.g. 2-7 6-max cash 100: SB 2.0, BB 3-bet to 5, SB 4-bet to 12.5, BB call).
  Tree actions now carry `"pruned": true` when the child is a real continuation that was not
  exported: a decision node, or a closed BvB pot that enters the draw. The key is omitted
  otherwise. **Rule for readers: an action whose `to` is absent from `tree` ends the hand (fold
  win, showdown, all-in equity leaf) unless it has `pruned: true`.** The web must not draw a
  `pruned` action as an equity leaf. The note says this in every file.
  - Set in the engine walk (`PreflopAction::pruned`, `enumerate_pruned`) for new exports.
  - Applied to the staged files without re-solving by `deuce sixmax-annotate file=…`. It rebuilds
    `production_config` from the file, replays the same walk following exactly the exported
    children, **checks that it reproduces every node and every action (kind, size, child) of the
    file**, and lists the pruned actions. All 223 files reproduced exactly; the flags were then
    written by the assembly script. That is 134,771 flagged actions (31% of all tree actions; mostly
    low-reach raises and calls).
- `nash_gap_bb`, `mc_br_bb`, `mc_br_by_seat`, `note` stay. The note now states the limp scope and,
  for V1f files, that **`mc_br_bb` is not a valid certificate through the post-draw subgame**:
  - The sampled BR fixes the opponents' cards per deal and, through the post-draw betting round,
    effectively sees the opponent's made hand.
  - In the no-limp BvB control the SB/BB "BR gain" was 5-6bb at cash 100 and stayed flat from 20M to
    80M while the bound halved.
  - The 42 shipped V1f files show `mc_br_bb` 0.93-7.27bb (median 3.28), almost all of it from the SB/BB
    seats (0.65-7.27bb). The non-blind seats' BR gap is 0.054-1.86bb.
  - Their convergence evidence is C1-C3. Leaf-only files say that their mc-BR is partly clairvoyant
    and biased high.
- The post-draw BR now uses the same 400 deals × 16 reps as the preflop path (the post-draw inner
  reps are capped at 2 since the probe patch), instead of 80 × 2.

## Consequences

- Production: 223 files re-solved and deployed (`web/public/ranges/sixmax_*.json` and `ranges/`,
  with the multiway manifest), replacing the 2.0/3.0 leaf-only files:
  - every MTT spot and every cash spot that failed the gate: leaf-only, in-band lattice, 20M
    iterations;
  - every cash spot that passed: V1f, 80M (or 160M) iterations.
  Same spot list and manifest. The 42 V1f files are 241-774 KB (median 612) after the `pruned`
  flags, with 493-1596 tree nodes, 46-79% of them draw or post-draw nodes. Leaf files are 16-456 KB.
- The 26 cash spots demoted in review (24 A-5/high by the C2 revision, plus 2 by the 320M runs)
  ship the leaf-only 20M solve. Those solves
  already existed from the same run (every cash spot had a leaf solve as its fallback), so no new
  solve was needed.
- `nash_gap_bb` of the deuce 3/4/5-max MTT files rises by about ×seats against the files they
  replace. Those older files predate the `regret_bound_mbb` normalization fix (they divided by
  `W·seats`). This is not a regression.
- **`mc_br_bb` also rose for the short-handed short-stack MTT files**, and this is *not* a
  normalization effect. The preflop BR settings (400 deals × 16 reps, same seed formula) are
  unchanged from the old exporter. Old → new:
  - 3-max MTT 10/20/30: 0.62/0.99/1.25 → 0.95/1.53/1.92;
  - 4-max MTT 10: 0.69 → 1.22; 4-max MTT 20: 1.20 → 1.62;
  - 5-max MTT 10: 0.60 → 1.05; 5-max MTT 20: 1.13 → 1.76.

  The increase sits on the first seat to act (4-max CO 0.69 → 1.22). At ≥ 40bb, where no jam is
  offered, mc_br fell instead (for example 5-max MTT 50: 1.55 → 1.17). The old files offered fold /
  2.0 / 3.0 with no open-jam; the new ones offer 2.0 / 2.2 / jam. Solving longer does not remove it.
Re-solving at 80M instead of 20M halved the regret bound but left mc_br flat:
  - 4-max MTT 10: 1.22 → 1.23 (bound 0.022 → 0.010);
  - 3-max MTT 20: 1.53 → 1.60 (bound 0.034 → 0.016);
  - 5-max MTT 20: 1.76 → 1.90 (bound 0.112 → 0.053).

  So the 20M files were kept. The likely cause is the BR's clairvoyance: it fixes the opponents' hands per deal, so
  the first seat's best response knows whether anyone behind can call the jam. That bias is largest
  for a jam-or-fold decision. These files remain "strong approximation, not certified"; their
  regret bound is 0.008-0.17bb.
- Cost (this machine, single-threaded solves, machine load 9-15):
  - leaf-only 20M solve: 24-100s;
  - V1f at 80M: 261-525s (6/7/8-max medians 412/419/448s);
  - V1f at 160M: 509-1021s;
  - export: ~2-5s.
  The whole run took ≈ 6.6 h wall at 6 parallel solves: 90 × 2 V1f at 80M, 27 × 2 at 160M, 223 leaf
  solves and 38 lattice probes.
- The web must:
  - render the `limp` action kind and the `rfi` `limp` column;
  - walk post-draw nodes in BvB pots;
  - derive opens per seat from `open_sizes_by_seat` / the tree instead of the 2/3bb assumption
    (ADR-0011's legend);
  - treat `mc_br_bb` of V1f files as not a certificate.
- ADR-0016's statement "multiway limping deferred" now reads: cash SB completes are shipped (V1f)
  in 42 of 90 cash spots: 2-7 14/15, badeucy 15/15, badacey 11/15, archie 2/15. A-5 and high cash
  ship no limp (C2, unconverged). Open-limps by other seats and all MTT limping remain rejected for the reasons
  in §3.
- **Known limitations of the shipped limp frequencies.**
  - The SB limp of the 42 V1f spots passed C2 at the deciding run (late drift ≤ 0.04 and ≤ 15% of
    the value, ≤ 10% where it trends in both seeds). The 320M extensions show that this does not
    guarantee stability: 2 of the 4 shipped spots tested moved by more than that afterwards. Read the
    shipped frequencies as ±0.05 absolute.
  - Three badacey spots still rise at every checkpoint in both seeds: 6-max 150 and 7-max 150/200,
    with late drifts of 6-10% of the value. 6-max 150 was still rising at 320M (0.371 shipped,
    0.403 at 320M).
  - The A-5 and high limps, which are no longer shipped, were still falling. They would have been
    overstated: the high limp was about 0.05 at 320M against the 0.07-0.18 that had been shipped.
  - Some 7/8-max archie spots might pass at 160M (not run).

## Code

- `crates/deuce-sixmax/src/lib.rs`:
  - `seat_band`, `band_sizes`, `production_config`, `open_lattice_of`;
  - `SixMaxSolver::solve_with_checkpoints`;
  - tree walks label the unraised call `limp`;
  - `PreflopAction::pruned`, set by `enumerate_pruned` for low-reach continuations
    (`pre_continues` / `enters_post` / `post_continues`);
  - tests `production_lattice_and_limp_labels`, `checkpointed_solve_matches_plain_solve`,
    `pruned_flags_mark_low_reach_continuations`.
- `crates/deuce-cli/src/sixmax_export.rs`:
  - `export_from_solver` / `export_seed`;
  - `LimpInfo`, `open_sizes_by_seat`, the rfi `limp` column;
  - honest per-spot note (`sixmax_note`, now including the `pruned` rule, `PRUNED_SENTENCE`);
  - `TreeAction::pruned` (serialized only when true).
- `crates/deuce-cli/src/sixmax_annotate.rs`: `deuce sixmax-annotate file=…` (read-only check +
  pruned-action listing for existing exports).
- Assembly (`scratchpad/mw_runs/aggregate.py`, not in the repo): the gate (C1-C3, T, and the
  revised relative C2), the per-spot no-limp reason in the note, and writing the `pruned` flags.
- `crates/deuce-cli/src/sixmax_prod.rs`: `deuce sixmax-prod key=value…`. It runs the production solve
  of one spot with checkpointed diagnostics (trajectory, SB limp by class, trap action values,
  BB-vs-limp mix) and exports into a configurable `outdir`. It never writes `ranges/` or
  `web/public/ranges/`.
- `crates/deuce-cli/src/sixmax_probe.rs` now uses the engine's band functions.
