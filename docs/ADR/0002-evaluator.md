# ADR-0002: 2-7 lowball evaluator design and validation

**Status:** accepted · **Date:** 2026-06-21

## Context

Every EV in the solver bottoms out in showdown comparisons, so the evaluator must be both
fast and provably correct. 2-7 ranking is the inverse of standard high poker with one
twist: the ace is **strictly high**, so `A-2-3-4-5` is *not* a straight.

## Decision

`LowballRank` is a packed `u32`: 4 bits of category followed by five 4-bit rank nibbles
holding the high-poker tiebreak ranks in priority order (zero padded). Because every rank
value (`2..=14`) fits in a nibble, plain ascending integer comparison reproduces the
lowball order exactly. **Smaller `LowballRank` = better (lower) hand**; `beats()` and the
"minimum wins" convention make direction explicit. Categories are ordered
`HighCard(0) < OnePair < … < StraightFlush(8)`.

Straight detection requires five distinct ranks with `max - min == 4`; with the ace at 14
this naturally excludes the wheel. The wheel rank pattern therefore classifies as high
card (offsuit) or flush (suited).

## Validation (proof-grade)

`tests/exhaustive.rs` enumerates all C(52,5) = 2,598,960 hands once and asserts:

- total = 2,598,960;
- per-category **combination** counts (e.g. straights 9,180; flushes 5,112; straight
  flushes 36) — derived from textbook standard-poker counts shifted by the wheel move;
- per-category distinct **class** counts and the grand total of **7,462** classes;
- `7-5-4-3-2` offsuit is the unique global minimum (1,020 suit arrangements);
- the ace-high straight flush is the unique global maximum (4 suits).

Curated unit tests pin the lowball direction at every category boundary and within
categories (lower pair/kicker/low-card wins; flush worse than its offsuit twin; 6-high is
the lowest straight; `A-2-3-4-5` is high card not a straight).

## Consequences

The evaluator is treated as ground truth by all downstream crates. The packed `u32` is
cheap to store and compare inside hot CFR loops.
