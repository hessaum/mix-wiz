# ADR-0004: Solver architecture (post design-review)

**Status:** accepted · **Date:** 2026-06-21 · **Supersedes** the naive design in ADR-0001's solver notes.

## Context

An adversarial 3-lens design review (CFR-correctness, 2-7 domain, engineering) of the
initial solver plan found three blocking/major defects: (1) a deterministic draw deletes
the snowing/breaking equilibrium dimension; (2) bucket-*prior* leaf equity ignores the
Bayesian posterior implied by the betting line; (3) collapsing the post-draw round biases
the pre-draw equilibrium, especially deep. This ADR records the revised design.

## Decisions

1. **Two-player Opener(LP)-vs-BB subgame.** One solve yields all three deliverables:
   Opener RFI, BB 3-bet, Opener-vs-3-bet response. v1 RFI is honestly labeled
   *late-position vs BB*, not full-ring positional RFI (multiway tightness deferred).

2. **Draw is a strategic DECISION node** with actions `{pat, draw1, draw2}` (draw3+ folded
   into draw2; rare in these spots). The drawn-card receipt is a CHANCE node resolved by a
   precomputed transition matrix. `recommended_draw` is only a seed/baseline now.

3. **Vector/range CFR+**, exact (full chance enumeration, **no RNG**). Reach-probability
   vectors over buckets are carried down the tree; **leaf value = reach-weighted expectation
   over the joint posterior**, via the equity table — never bucket priors.

4. **Card abstraction:** refined ~15 pre-draw buckets splitting the smooth/rough axis
   (solve granularity), aggregated to the 11 public `HandClass`es for display. ~10 post-draw
   made-strength buckets. **Perfect recall:** the post-draw info-set key extends the pre-draw
   key (pre-draw bucket + draw action + post-draw observation); it is never replaced.

5. **Equity table** keyed `(postBucketHero, postBucketVill)`, computed **exactly over the
   7,462 rank-classes with combo weights** (≈56M class-pairs, deterministic, <1s) — *not* by
   enumerating ~4e12 disjoint hand pairs (infeasible) nor Monte Carlo. Inter-hand card removal
   is dropped for v1 (documented refinement axis). Post-draw hands are made, so showdown is a
   direct rank compare. Antisymmetry `eq[a][b]+eq[b][a]=1` (minus tie mass) is asserted.

6. **Transition matrix** `T[preBucket][drawAction] -> distribution over postBucket`, computed
   once via exact `draw_distribution` enumeration over the bucket's hands.

7. **Post-draw round** is the real abstracted street (check / bet ~0.66-0.75p / raise-or-jam /
   call / fold) for depths >=50bb; the check-down equity leaf is a degraded mode for <=30bb.
   BB-ante modeled as dead money in MTT trees.

8. **Determinism:** flat `Vec` storage indexed by precomputed info-set id; fixed iteration
   count; JSON via `BTreeMap` + 4-decimal rounding + header `{format, depth, spot, iters,
   abstract_exploit_mbb, br_gap_mbb, abstraction_version}`. Byte-diff CI gate.

9. **Reporting:** both abstract-game exploitability and a real-game best-response gap.

10. **v1 prior simplification:** independent pre-draw bucket priors `P(b0)*P(b1)` (deal-time
    card removal dropped); documented, revisit if the BR gap is large.

## Validation plan

Two toy trees with independently known equilibria: a betting-only tree (Kuhn/Leduc-style) and
a tiny game where the draw decision is strategically live (snowing/breaking). Plus poker-truth
regression assertions on the real output (smooth pat-8s never fold to one 3-bet at 100bb; BB
3-bet bluffs concentrate in one-card draws to a 7; etc.).
