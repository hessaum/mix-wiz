# ADR-0003: Draw analysis and hand-class taxonomy

**Status:** accepted · **Date:** 2026-06-21

## Context

Pre-draw decisions depend on what a holding can become after the single draw, and
there is no 13x13 grid to bucket hands. We need (a) exact draw outcome analysis,
(b) a deterministic draw policy so the solver need not branch on the draw, and
(c) a strategic hand taxonomy shared by solver and UI.

## Decisions

**Draw analysis** (`draw.rs`): `draw_distribution` enumerates *every* completion
exactly (no sampling) and returns outcome stats (P(beat benchmark), P(7/8/9-low),
P(made low), mean rank). `recommended_draw` tries every discard of size `0..=5`
and maximizes P(beating a benchmark hand), tie-breaking toward fewer cards drawn
then a lower mean rank.

**Benchmark** = a representative no-pair nine `9-7-5-4-2`. Picking a *no-pair* low
matters: `9-8-7-6-5` would be a straight, which every low beats, so it would make
everything stand pat. With a nine benchmark, made 8-or-better stands pat, smooth
nines stand, rough nines and tens break — matching expert play.

**Taxonomy** (`taxonomy.rs`): 11 ordered `HandClass`es. Genuine made lows of
10-high-or-better are pat classes (`Pat7..PatTen`); everything else (including
J-high "made lows", pairs, straights, flushes) is classified by its best one- then
two-card draw (`Draw1To7..Draw3Plus`). Classification computes the best achievable
no-pair high card per draw size by exact enumeration, short-circuiting once a 7 is
found and only computing the two-card draw when the one-card draw is junk.

## Consequences

- The draw policy is an explicit heuristic abstraction; genuine strategy comes from
  the betting-tree solve, not this policy. Documented as such.
- 11 classes is a coarse but interpretable card abstraction; the architecture allows
  splitting classes (smooth/rough) later without changing consumers.
- All draw math is exact and deterministic (no RNG in the core), so solves are
  reproducible.
