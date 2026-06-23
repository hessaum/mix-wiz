# ADR-0016: MTT big-blind ante as dead money (BB-defense bug) + limping deferred

**Status:** ante fix shipped · limping deferred · **Date:** 2026-06-23 · Found by user scrutiny

## The bug

In MTT the multiway BB "folded ~88%" of its range vs a single button open — absurd, since antes
*improve* the BB's odds and should *widen* defense. Two compounding faults:

1. **Ante-as-live (the real bug).** `State::root` set `invested[BB] = bb + ante` — the big-blind
   ante was folded into the BB's *live* commit. Against a min-open (to 2.0) the BB was therefore
   already "matched" (`facing = bet_to − invested[BB] = 0`), so its node was **check/raise**, never
   call/fold. A BB ante is **dead money**: in the pot, but not part of the BB's live bet.
2. **Display mislabel.** The `rfi`/`vs_open` summary then mapped that `[check, raise, raise]` node
   onto `[fold, call, 3bet]` labels — so "fold 78%" was really "**check 78%**." The strategy was the
   exact GTO of the *wrong* (ante-as-live) game.

The heads-up (`tree_build`) and snow (`humc`) engines had the same ante-as-live fold-in.

## Fix (shipped)

Model the ante as **dead money posted by the BB**, charged to it at terminals (so folding forfeits
it — which is what makes antes widen defense), and raise it to **1.5bb** per the user:
- Multiway (`deuce-sixmax`): `invested[BB] = bb` (live); `pot += ante`; every terminal charges the BB
  `ante_of(seat)`; `ante = 1.5` (MTT). `ante_of` helper; sum-of-nets stays = external dead (SB),
  constant-sum preserved.
- Heads-up (`tree_build`) + Snow (`humc`): `bb_init = BIG_BLIND` (live), new `bb_ante` term in the
  `Ctx`/`Solver`, charged in `pot`/`showdown`/`fold_nets`/`net`. `BB_ANTE` const 1.0 → 1.5.

**Result (verified):** multiway BB defends **91–99.7%** (audit workflow, 0/105 below 50%, was 6–12%);
HU BB defends 100% at MTT; gradient correct; gate green. Re-solved all 105 MTT multiway + MTT HU
(2-7 + variants) + MTT snow (30M). Cash is unaffected (no ante) and byte-identical.

## Limping: investigated, deferred

The user asked to also allow **open-limping** in MTT. Implemented (relax the open-limp guard in
`legal_actions`, gated by `cfg.allow_limp`; BB pre-counted in the ≤3 showdown cap + decremented on
fold so limped pots stay ≤3-way). It **solved**, but the result is **degenerate** with the all-in
draw-equity leaf: in lowball the *nuts trap-limp* (deuce UTG pat7 limps 60%, a5 pat6 74%) because
raising can't extract value without a post-draw street, so the GTO of *that abstraction* is to limp
everything to keep the field in. `high` was less affected. This is "correct for the abstraction,
wrong for real poker" — the same class as the all-in-leaf BB over-realization.

The user then chose to make limping realistic via **post-draw betting for MTT limp pots**. A
feasibility solve (deuce only, 3 spots, post-draw + limp) **ran ~45 min without finishing one spot**
— the combined preflop-limp + ≤3-way post-draw tree is ~2M+ infosets and MCCFR doesn't reach
trainer-grade convergence at feasible compute (matching ADR-0012). All 105 MTT spots would be
many hours/days with no convergence guarantee.

**Decision:** ship the ante fix; **disable limping** (`allow_limp = false`; `SixMaxConfig::with_limp`
keeps the path available). Re-solved MTT multiway ante-only (raise/call/fold) — UTG **nuts now raise
100%** across all games, BB defends 93–100%. Limping is deferred until a converged multiway post-draw
engine exists (tied to the full-hand-mode post-draw work).

## Verification

`cargo test --workspace --release` green; `tsc` + `vite build` clean. Adversarial verification
workflow on the 105 re-solved spots; cash rechecked (no ante → no bug; gradient + labels correct).
