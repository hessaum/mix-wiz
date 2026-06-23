# ADR-0015: Repository-wide statistical audit + fixes

**Status:** fixed · **Date:** 2026-06-22 · Trigger: user scrutiny of a High equity number

## Context

A user questioned whether a pat flush/straight's 12% equity vs 3 opponents in 5-card High was
right. It was (confirmed 3 independent ways: 500k Python MC + 80M-sample Rust MC + analytic, all
~0.39/0.20/**0.12**; "vs PAT" = vs three *made* hands, and the class is ~2:1 straights, the weakest
made hand — a pure flush is ~29%, a pure straight ~4%). That prompted a full audit of **every
statistical data point** across all 317 JSON outputs (60 HU, 180 multiway, 60 snow, 5 equity, 12
manifests) via a multi-phase workflow: deterministic invariant sweeps + independent from-scratch
recomputation of all 5 equity tables + solved-range sanity + adversarial verification of every finding.

## What was clean (independently confirmed)

- **All 5 equity tables: 0 code bugs.** ~680 cells re-derived from scratch (own evaluators, no
  deuce-eval) and matched within MC noise (High: bit-exact 132/132; deuce 132/132; a5 144/144;
  badeucy/badacey within 0.007). The 12% etc. are faithfully computed.
- **All 60 HU solved ranges: clean.** Strongest-acts-strongest holds (top-2 classes open ~100%,
  trash folds); sums=1; EV/exploitability sane.
- All probability distributions across all files sum to 1 (one exception, below); manifests match files.

## Confirmed defects, and the fixes applied

1. **(high) 5 legacy orphan multiway files** — `sixmax_{cash_100,cash_50,mtt_10,mtt_20,mtt_40}bb.json`,
   stale pre-rename artifacts (`game=null`, no gap, UTG-opens-73% under-converged old format), not in
   the manifest or loaded by the web. **Deleted** (both dirs).
2. **(medium) multiway certificate was mislabeled.** `nash_gap_bb` (the in-abstraction average-regret
   bound, ~0.03–0.09 bb) was presented as the best-response certificate — the JSON `note` literally
   said "certified by the per-seat best-response gap (nash_gap_bb)", which is self-contradictory. A
   de-biasing experiment (best-response reps r=1→64) showed the regret bound does **not** bound
   real-game exploitability for N>2: the true gap plateaus at **~1–1.5 bb** at deep stacks. **Fixes:**
   renamed `nash_gap_by_seat`→`mc_br_by_seat` (it is the MC best-response per seat, not a nash gap),
   clamped its negative MC-noise entries at 0, rewrote the `note` to state `nash_gap_bb` is
   abstraction-internal (not a real-game ε) and `mc_br_bb` (~1–1.5 bb) is the honest exploitability,
   bumped the estimator to r=16/400 deals to de-bias future exports, and changed the web UI to headline
   the real-game exploitability (`mc_br_bb`) with the regret bound shown as a secondary
   abstraction-internal metric. Shipped 180 JSONs post-processed in place; high's 36 re-solved fresh.
3. **(medium) deuce snow (humc) under-iterated** — 1.5M iters vs 30M for the other four games; 5 deuce
   files exceeded 1 bb (up to 2.43). **Re-solved all 12 deuce humc spots at 30M** → max bound now
   0.45 bb, 0 over 1 bb.
4. **(medium) High keep-policy didn't chase its draws.** `FiveHigh::keep_given_draw` sorted only by
   rank-multiplicity+rank, so `flush_draw`/`oesd`/`gutshot` hands discarded the very draw they were
   classified by (kept high cards instead). **Fixed** to preserve the 4-card flush / straight base when
   drawing one to a no-pair hand (`flush_draw_keep`/`straight_draw_keep`, regression-tested). This
   affects the equity tables and the multiway all-in showdown leaf (not the HU card model, which already
   draws optimally). **Regenerated High equity** (flush_draw vs 1-card-drawer 0.40→0.48, vs pat
   0.03→0.13 — now realistic) **and re-solved all 36 High multiway spots.**
5. **(low) one all-zero strategy row** — `sixmax_badeucy_7max_mtt_20bb` node 19272801 (seat 4): a
   class with reach weight but no visited sub-bucket infoset emitted `[0,0,0]`. **Fixed**
   `aggregate_node_compact` to emit a uniform distribution in that case; post-processed the shipped file.
6. **(medium) Badeucy/Badacey `natural_draw` broke a made half.** `natural_draw_of` (split.rs:200)
   used `(low_tier.max(bad_tier)).clamp(1,3)`, so a hand with a *made* strong 2-7/A-5 low (low_tier=0)
   but a weak badugi drew **2** — ripping apart the made low half, which is poker-unreasonable. **Fixed:**
   when exactly one half is made (tier 0), draw at most **1**; regression-tested
   (`made_half_never_drawn_apart`). Affects equity-research draw/pooling and the multiway showdown leaf
   (not the HU card model). **Regenerated Badeucy + Badacey equity and re-solved all 72 of their
   multiway spots.**

All 18 confirmed audit findings are resolved.

## Documented modeling limitations (not bugs)

- Badeucy/Badacey `keep_given_draw` is suit-blind (inherits `lowest_distinct_base`), so it optimizes
  only the low half, not the badugi half. Split equity reproduces faithfully; a badugi-aware keep +
  re-solve is future work.
- "vs PAT" columns mean "vs a hand that stands pat" (= a made hand), which is narrow/adversarial; the
  numbers are correct but the framing can mislead. Splitting High's `flush/straight` display class and
  clarifying the vs-PAT label are tracked follow-ups.

## Verification

`cargo test --workspace --release` green; `tsc` + `vite build` clean. All 180 multiway files validated
(0 all-zero rows, 0 negative per-seat gaps, `mc_br_by_seat` present, honest note); humc manifest 60
spots @ 30M; High equity/multiway regenerated and synced.
