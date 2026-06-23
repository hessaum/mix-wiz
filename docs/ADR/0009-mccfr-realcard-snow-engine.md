# ADR-0009: Real-card MCCFR heads-up engine (card-removal-aware snowing)

**Status:** accepted · **Date:** 2026-06-21 · Supersedes the card-removal framing of ADR-0008

## Context

ADR-0008 retracted the claim that the production solver doesn't snow: the HU vector-CFR engine
*already* has a post-draw betting round and public-draw-count branching, so it already snows
(IP pats trash ~30% at 100/200bb). The one genuinely missing ingredient was **inter-hand card
removal** — and that is only *partially* representable in vector CFR, whose independent per-player
bucket-reach vectors cannot express "my low cards make villain's made-low buckets less likely"
(range distortion). The user chose to rebuild the heads-up solver on a **sampled-real-hands
(MCCFR)** path so card removal — and therefore blocker-aware snowing — is genuinely representable.

## Decisions

**New crate `deuce-humc`: external-sampling MCCFR over a real shared deck.** Every iteration deals
both hands from one 52-card deck, so card removal is present everywhere: in which (hero, villain)
hand pairs co-occur (range distortion), in the draws (you can't draw a card someone holds), and in
the exact real-card showdown (`Game::strength` / `Game::award`). Linear-weighted CFR+ averaging with
the **traverser-reach (`π_i`) weighting** ES-MCCFR requires.

**Betting tree mirrors `deuce-game::tree_build` exactly** (same raise ladder, same sizes, same
≥50 bb post-draw round), so results are directly comparable to the production vector ranges; the only
intended difference is card removal.

**Strategy abstraction + a blocker dimension.** Strategies are still keyed by the pre/post buckets
(so tables stay small and generalize), but the **draw and post-draw infosets are refined with a
blocker tier** (how many snow-relevant cards the holding contains, per game). Without this the solver
would pick one snow rate for all trash and card removal would only move leaf averages, not strategy.
This refinement is the whole point — it lets blocker-aware snowing be *represented*.

**One-time colex bucket tables, disk-cached, shared via `Arc`.** The expensive draw-enumeration
classifier runs once per game into colex-indexed `pre`/`post` lookup tables (cached to
`ranges/<game>_humc_{pre,post}.bin`), shared across all 12 stack depths. The hot loop does O(1)
lookups.

**Two certificates.** (1) The **average-regret bound** `Σ_I maxₐ R⁺(I,a) / 2T` — bias-free (from the
stored regrets), provably → 0 — certifies convergence to the Nash of the *abstracted* game. This is
the primary, honest certificate. (2) A real-game **Monte-Carlo best response** as a secondary
upper bound, with a decoupled select/evaluate estimator; it remains biased high (see below).

## Bugs fixed during this work (honest record)

1. **colex table mis-index.** The bucket table was built in `all_hands()` iteration order but looked
   up by colex rank; the two orders differ, scrambling ~91% of infoset keys (exploitability blew up
   to 26 bb, snowing collapsed). Caught by a verification test; fixed by scattering `(colex → bucket)`
   so storage and lookup agree by construction.
2. **Hot-loop cost (~120 µs/iter).** Per-node `Vec` allocations (strategy, draw-keep, award) and —
   the big one — calling the draw-enumeration `pre_bucket` classifier at every node. Fixed with stack
   buffers, a fast single-winner showdown, and the cached bucket tables → ~2 µs/iter (~60×).
3. **MC best-response: slow and biased.** It heap-allocated a 40-card deck per draw branch (473 s for
   one spot) and its max-over-sampled-draws was biased *upward* and **flat across iterations**
   (~5 bb regardless of T — impossible as true exploitability when the opener's edge is 0.43 bb).
   Diagnosed as estimator bias, not under-convergence. Mitigated with an allocation-free decoupled
   select/evaluate estimator, and **replaced as the primary certificate** by the regret bound.
4. **Missing `π_i` reach weighting** in the average-strategy accumulation (simple averaging biases
   the average); added.

## Results

Snowing emerges **with** card-removal structure the vector engine cannot show:

- **Conditioned on villain's public draw count**: IP snows trash most against a 1-2 card drawer
  (e.g. `draw3_plus` ~95% vs draw-1/2 at 16 M iters), far less vs a pat villain or a 3-card draw.
- **Blocker-inverse**: snowing concentrates in the *lowest-draw-equity* hands (fewest useful cards),
  not the most blockers — "if drawing can't make you a hand, pat and rep."
- **Credibility differential**: a busted hand bets ~99% *after standing pat* (a snow) vs far less
  after drawing — the engine of snowing.
- **OOP barely snows** (~1-2%): out of position the in-position player realizes the snow cheaply.

Convergence: the avg-regret bound falls ~1/√T (≈1900 → 660 mbb over 1-7 M iters for 100 bb deuce;
short stacks with no post-draw round reach <100 mbb). All 5 games × 12 depths are batch-solved
(`humc_batch`) at 30 M iters and exported to `web/public/ranges/humc_*.json`.

## Verification (adversarial audit) & a documented sharp edge

A 5-agent adversarial workflow audited all 60 solves for GTO-plausibility (RFI gradients, snow
structure, credibility, convergence, EV); a skeptic phase re-checked each finding. 7 of 8 findings
were rejected as expected behavior. One surfaced a genuine sharpness worth recording (not a bug):

**Badacey `pre5` ("med low + weak badugi") RFI discontinuity.** It opens ~95% at every depth with a
post-draw betting round (≥50 bb) and ~2% at every depth without one (<50 bb). On investigation this
is an **abstraction-boundary artifact, not a defect**: (a) the split pre-buckets are ordered
`low_tier × badugi_tier` lexicographically, *not* by combined equity, so `pre5` is uniquely mediocre
on *both* halves of the split — prone to being **quartered** at showdown — while higher-indexed
`pre6/pre7` hold a *made badugi* / draw to both (more all-in equity); (b) `pre5`'s value is dominated
by **post-draw leverage** (it can barrel/semi-bluff a two-way hand), so removing the betting round
(the binary ≥50 bb threshold from ADR-0004) flips it from a profitable open to a quartered fold. Both
regimes are well-converged (short-stack ε ≤ 14 mbb), so each is a real equilibrium of its respective
abstracted game; the jump is between two *different* games (betting on/off), not within one. The
bucket-table test confirms the class mapping is correct, and the snow deliverable (≥50 bb) is
unaffected. (The production vector-CFR badacey RFI is degenerate — it opens 100% of every class,
including trash — so the MCCFR engine's differentiated badacey RFI is strictly more sensible.)

## Honest scope / tradeoff vs the vector engine

The vector-CFR engine remains the source for the standard RFI/3-bet/draw ranges: it reaches ~0 mbb
exploitability **against its own (card-removal-free) abstraction** and converges exactly. The
real-card MCCFR engine is an **approximate Nash of the real game** — it represents card removal and
blocker-aware snowing that the vector engine structurally cannot, at the cost of higher variance on
rare infosets and a regret-bound (not ~0) certificate. Both ship; the new **Snow** view in the
trainer reads the MCCFR solves.
