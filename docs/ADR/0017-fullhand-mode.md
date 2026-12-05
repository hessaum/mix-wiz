# ADR-0017: Full-hand mode (heads-up 2-7 / A-5) — post-draw betting + per-action EV

**Status:** shipped · **Date:** 2026-06-23

## Context

The heads-up trainer only exposed preflop ranges + the draw solution; the post-draw
betting round (which the engine already solved with a single 0.75-pot bet) was not
surfaced. The user wanted a **full-hand** mode: play preflop → see the reaction →
draw → play the post-draw street, with a **solution for check/bet across 5 sizes
(25/50/75/100/150% pot) and the EV of each size**. Preflop mode stays as-is.

## What was built

1. **Engine** (`config` + `tree_build`): the post-draw round now offers the
   **5-size bet lattice** (`POST_DRAW_BET_FRACS`) for both the OOP first-bet and the
   bet-after-check, plus **sized raises** facing a bet (`POST_DRAW_RAISE_MULTS` = 2×/3×
   the bet, capped to all-in; facing a sized raise is fold/call/jam). Sizes cap and
   dedupe so short stacks collapse cleanly. (`BetSizes.post_draw_bet_fracs[2]`=0.75
   keeps the snow engine unchanged.)
2. **Solver** (`deuce-solver`): new `action_values(tree, sol) -> (NodeActionEv,
   NodeReach)` — a pass mirroring `avg_values` that records, at every decision node,
   each action's **EV (bb) per bucket**, normalized by opponent reach (so it reads as
   "play X with this class → net Y bb"). This is the "EV per bet size" capability.
3. **Export** (`fullhand_export.rs`, `deuce fullhand`): serializes the whole
   preflop→draw→post-draw tree into `fullhand_<game>_<fmt>_<depth>bb.json` — every
   decision node with its actions (re-derived kind+size from node labels + the same
   betting formulas), GTO strategy per display class/made-hand tier, and per-action
   EV. Heads-up 2-7 + A-5, **deep depths only** (≥50bb, where post-draw betting
   applies): Cash 200/150/100/50 + MTT 100/75/50 = 14 spots.
4. **Web** (`FullHandWalker` + a Preflop/Full-hand toggle in the Trainer tab):
   a GTO-Wizard-style line walker — click an action to advance; each cell shows the
   GTO frequency and EV for that hand class (pre) or made-hand tier (post).

## Validation

All 14 spots solve to **ε ≈ 0 mbb** (vector CFR+ is exact for the abstraction). EVs
are poker-correct: a post-draw nut bets 75–100% pot (value EV ≫ checking), a busted
hand bluffs 100–150% (bluff EV ≫ giving up). `cargo test --workspace --release` green;
`tsc` + `vite build` clean. The richer post-draw tree (~5–7k nodes/spot) did not break
or hang the suite.

## Errata (Nash-loss audit follow-up, 2026-12)

The metrics audit (ADR-0013 errata) moved purification server-side for the HU range
and variant exports, but `fullhand_export.rs` still serialized the **raw** average mix
and only certified that; the walker purified client-side, so the shipped
`exploitability_mbb` described a different profile than the one displayed. Now:

- The exporter snaps each (node, bucket) row at `PURIFY_THRESHOLD` (0.001) and
  renormalizes **before** aggregation, reach-weights display classes under that
  purified profile, and emits `purified_exploitability_mbb` (exact tree walk). The web
  renders such files as-is; the walker header shows this certificate.
- Classes that never reach a node keep an all-zero row (the walker's "not in range"
  signal) — deliberately no prior-weighted fallback, unlike the HU range tables.
- **Off-path EVs.** `action_values` normalizes by opponent reach, so purification —
  which zeroes the dust actions leading into many post-draw lines — made every EV 0 at
  ~4.3k of ~4.8k decision nodes (cash 100bb) that the walker still lets users enter.
  For nodes where the opponent's purified reach is zero, the exporter keeps the raw
  profile's conditional EVs (vs the opponent's residual range), i.e. what these files
  showed before. Elsewhere EVs are vs the purified opponent: median change 0, p99
  ≤ 0.05 bb; changes > 1 bb are confined to 14–33 rarely-reached post-draw nodes per
  spot where the opponent's range is now only its non-dust holdings.

Re-solved all 42 deep spots (6 games × 7) @ 200k. Purified ε by game (raw ε 0.0002–0.01
mbb throughout; opener EV unchanged; displayed frequencies moved ≤ 0.34 pp everywhere;
node/action structure identical):

| game    | purified ε (mbb) | on-path EV Δ p99 (bb) |
|---------|------------------|-----------------------|
| 2-7     | 0.38–0.76        | ≤ 0.05                |
| A-5     | 0.24–1.15; 2.57 at MTT 100bb | ≤ 0.17; 4.6 at MTT 100bb |
| high    | 0.30–2.00        | ≤ 0.012               |
| badeucy | 0.03–0.18        | ≤ 0.017               |
| badacey | 0.07–0.32        | ≤ 0.031               |
| archie  | 0.04–0.99        | 0.11–6.5              |

Large EV shifts (≫1 bb) are confined to thinly-reached lines whose opponent range was
mostly dust — post-draw raises/jams, and in Archie/Badacey a few preflop lines (e.g.
Archie MTT 100bb open-limp, taken by one class at ≤3.4%; Badacey cash 50bb jam-over-4bet,
≤1.3%). There the conditional EV is now vs the opponent's non-dust holdings only. A-5 MTT
100bb and Archie are the least-converged spots (highest raw ε), hence the most dust; more
iterations would tighten them. Nodes with in-range classes but all-zero EVs (opponent
reach exactly 0 even in the raw mix: up to 85/spot in Badeucy) pre-date this change and
are unchanged. The triple-draw walker (`tdwalk_*`, `purified_exploitability_mbb`
omitted) still ships the raw mix and is purified client-side.
