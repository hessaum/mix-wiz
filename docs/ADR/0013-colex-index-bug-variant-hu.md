# ADR-0013: colex-vs-lex index bug corrupted all non-2-7 heads-up solves

**Status:** fixed · **Date:** 2026-06-22 · Found by the adversarial audit workflow

## The bug

`deuce_game::all_hands()` enumerates the 2,598,960 hands in **lexicographic** order (nested
`a<b<c<d<e`). But `build_card_model` (the generic per-game model builder used by A-5, High, Badeucy,
Badacey) built `post_table` in that lex order and then **looked it up by `colex5(...)` (the
colexicographic rank)** inside `best_draw_dist_fast`. Lex index ≠ colex rank for ~every hand
(verified: 51/52 sampled differ; lex[2]=01236 has colex rank 6), so each lookup returned a
*different hand's* post-bucket — scrambling the entire pre→post **draw-transition matrix**.

Because the pre-bucketing and the showdown equity table were both computed correctly (per-hand, no
colex), the transition was *inconsistent* with them: e.g. a pat-6 standing pat mapped to a garbage
post-bucket distribution (pair/queen-high) instead of "6-low", so the solver thought pat-6 was weak.
Result: **A-5/High/Badeucy/Badacey heads-up ranges were anti-correlated with hand strength** — the
nuts folded 100% and trash opened 100% — while exploitability still read ~0 (it was the exact
equilibrium of a *corrupted* abstracted game). The 2-7 path (`precompute.rs`, evaluates each hand
directly) was unaffected and correct.

## Why multiway looked fine

`deuce-sixmax`'s `BucketTable` had the *same* scrambled lookup (`bucket_of`), but there it was a
**harmless consistent relabel**: the scrambled bucket keyed *both* the strategy and the showdown
equity leaf, so per-bucket (hence per-class) output stayed correct (a5 multiway RFI was provably
monotone). Only a per-specific-real-hand lookup would be wrong. Caught it anyway and fixed it too.

## Fix

Scatter the precomputed tables **by colex rank** so storage and lookup agree (the same fix already
applied to `deuce-humc`):
- `build_card_model`: `post_table[colex5(h)] = post_bucket(h)`.
- `deuce-sixmax::BucketTable`: scatter `bucket`/`draw_n` by `colex_rank(h)`; build `pools` from the
  true per-hand `pre_bucket`. Added a `bucket_of == pre_bucket` regression test.
All three colex-indexed tables (game.rs, deuce-sixmax, deuce-humc) now scatter-build and look up by
colex consistently — audited exhaustively.

## Aftermath

Deleted the 4 corrupt cached variant card models and re-solved the variant heads-up ranges at 1M
vector-CFR iters: best hands now open ~100%, trash folds, exploitability ~0.0001-0.0004 mbb. The
multiway files were already correct (consistent-relabel) and did not need re-solving. **Lesson
(memory): index a precomputed per-hand table by the SAME enumeration order it was built in — and
sanity-check that the strongest class acts strongest before shipping.** Credit: the bug was surfaced
by the post-resolve adversarial audit workflow, not by the deterministic invariant checks.
