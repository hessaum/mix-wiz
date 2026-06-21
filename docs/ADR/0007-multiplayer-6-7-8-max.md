# ADR-0007: Multiplayer 6/7/8-max solver for all games

**Status:** accepted · **Date:** 2026-06-21

## Context

After heads-up + 6-max-2-7, the user asked for 7-max and 8-max solutions **across all
games** (2-7, A-5, High, Badeucy, Badacey), assuming **no more than 3 players see the hand
at once**. This ADR records how `deuce-sixmax` was generalized and the GTO-Wizard-style UI.

## Decisions

**Game-generic multiplayer MCCFR.** `deuce-sixmax` now solves any [`Game`] for any seat count
2..=8. 2-7 runs via a `SevenLow` `Game` impl (its heads-up vector-CFR path is unchanged).
`BucketTable::build_for(game)` builds the colex bucket/draw tables + per-bucket pools for any game;
`position_names(n)` names seats UTG..BB.

**≤3-in-the-pot cap (`max_in`).** `legal_actions` blocks a player from calling/raising once 3
players have voluntarily entered, so every showdown is ≤3-way. This matches the user's assumption
and bounds multiway complexity (and the equity leaf) regardless of table size.

**Generic multiway showdown.** Each active player draws via `Game::keep_given_draw` and the pot is
split by `Game::award` (single-winner default; split-pot override for Badeucy/Badacey awards half
to the best low and half to the best badugi).

**Exact precomputed equity leaf.** The solver's terminal is a deterministic lookup into a
precomputed 2-/3-way bucket-equity table (`eq2`/`eq3`), not a per-visit Monte-Carlo draw. This was
the key fix: the sampled leaf gave the MCCFR high per-iteration variance (poor convergence) and
made the best-response certificate badly **biased upward** (the max-over-noisy-completions
compounds with subtree depth — early positions looked +15 bb exploitable when they were not; 5x
iterations didn't move it, proving it was estimator bias, not under-convergence).

**ε-Nash certificate.** Since CFR has no Nash guarantee for N>2, we *measure* it: `exploitability`
computes each seat's local best-response gain (opponents sampled from the average, exact leaf) →
`nash_gap_bb`. Small ε certifies an approximate equilibrium; it's reported per spot and color-coded
in the UI (green <1 bb, amber <3 bb).

**Linear CFR+** weighting accelerates convergence; stratified traverser-bucket sampling keeps rare
strong classes trained.

## Bugs fixed during this work (honest record)

1. `precompute_equity` **hung**: it re-ran `classify_refined` (the expensive draw-enumeration)
   ~6M times (per dealt hand) and its rejection sampling could loop forever on a bucket whose hands
   all conflict with drawn cards. Fix: take the natural-draw count from the known bucket (no
   re-classification) and bound the rejection loop (skip the rare unfillable combo). One spot:
   infinite hang → ~84 s.
2. The best-response certificate's full opponent-action expansion was exponential; switched to
   sampling opponents (local best response), O(depth) not O(tree).

## Results & honest scope

- All 5 games × {6,7,8} × representative depths solved at 12M MCCFR iters. ε ranges ~0.4 bb (short
  stacks, well-converged) to ~2.5 bb (deep cash, looser). The steal gradient is correct
  (UTG tightest → SB/BTN widest).
- This is an **approximate** multiway equilibrium (certified ε-Nash, not a-priori Nash for N>2),
  over a coarse bucket abstraction with an all-in (no post-draw betting) leaf. The certificate makes
  the quality explicit per spot.

## UI

GTO-Wizard-style multiway view (`SixMaxView`): a top position strip (each seat's action summary,
selected highlighted, all seats clickable), an action-line breadcrumb, the population-weighted
range strip + per-class action bars (the draw-poker stand-in for the 13x13 grid), and a right
"Actions" rail with big colour-coded %+combos boxes and the ε-Nash certificate. Game × table-size ×
stakes selectors. A `TableTrainer` quizzes all positions/lines.
