# ADR-0006: Multi-variant suite (A-5, 5-Card High, Badeucy, Badacey)

**Status:** accepted · **Date:** 2026-06-21

## Context

After the 2-7 solver shipped, the user asked for "the same solutions" for A-5 Single Draw,
5-Card High Draw, Badeucy, and Badacey. ADR-0005 introduced the `Game` trait; this ADR records
how each variant is realized on it.

## Decisions

**One trait, five games.** Each variant implements `deuce_game::Game`: a `strength` function
(higher = wins the pot), pre/post bucketings, a `post_score` draw objective, and `natural_draw`.
`build_card_model(game)` computes priors + transition + equity generically; `tree_build` and the
CFR engine are unchanged. The 2-7 game keeps its dedicated, byte-stable path.

**Evaluators** (`deuce-eval::variants`, all unified to "higher = stronger"):
- `a5_low_strength` — ace low, no straight/flush penalty, nut `5-4-3-2-A`.
- `high_strength` — standard ranking, `A-2-3-4-5` is the 5-high straight, royal nuts.
- `badugi_strength` — best `<=4`-card badugi (distinct ranks + suits; bigger beats smaller; lower
  wins; ace low) by enumerating all 31 subsets of the holding.

**Split-pot games (Badeucy/Badacey)** use the key insight that heads-up split equity
**factorizes**: `share = 0.5*low_share + 0.5*badugi_share`. So the post-bucket is the 2D pair
`(low_bin, badugi_bin)` and `build_equity` averages two independent single-winner tables (each
from the shared `single_winner_equity`). `SplitDraw` is parameterized by `LowKind` (2-7 vs A-5).

**Performance.** The generic builder precomputes a **colex-indexed post-bucket lookup table** so
the draw enumeration (~4.5e11 completions) does O(1) lookups instead of re-running the evaluator.
Each variant model is a one-time cached precompute (~9 min) reused across all 12 depths.

**CLI / web.** `deuce solve-variant <slug>` caches the model and exports per-depth JSON in the
identical shape the web app renders. The trainer has a game selector (probes which variant data is
present); every panel (ranges, range strip, draw solution, hand lookup) works for any variant.

## Quality / honesty

- Single-winner variants (A-5, High) solve to the same Nash floor as 2-7, with a per-spot ε
  certificate in each exported JSON. Measured across the shipped depth suite: High ≤0.021 mbb,
  A-5 ≤0.018 mbb at cash depths but up to 0.067 mbb at MTT 100bb (2-7 itself peaks at 0.059 mbb
  at cash 200bb). The earlier blanket `<=0.02 mbb` claim was too rosy for the deepest spots —
  trust the per-spot certificate, not this line.
- Split games: the factorized equity is exact for the heads-up showdown given the bucketing; the
  abstraction (5 low bins x 4 badugi bins, joint draw objective) is coarser than the lowball games
  and the joint draw policy is heuristic. Labeled accordingly.
- Equity-vs-draws research and 6-max remain 2-7-only for now.

## Validation

Per-game unit tests (classification + evaluator ordering + split-equity invariants), plus an
adversarial multi-agent correctness audit of the evaluators and taxonomies.
