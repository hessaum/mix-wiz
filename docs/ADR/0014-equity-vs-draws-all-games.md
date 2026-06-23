# ADR-0014: Equity-vs-draws research generalized to all five games

**Status:** shipped · **Date:** 2026-06-22

## Context

The "Equity vs draws" trainer tab — hero hand-class equity (pot share) versus K=1..3
opponents who are each on 0..3 draws, hero drawing optimally — was computed for **2-7 only**
(`analysis::equity_research`, hardwired to `HandClass` + ace-high `quick_keep` + lowest-wins
`eval5().code()`). The other four variants (A-5, 5-Card High, Badeucy, Badacey) showed a
placeholder. The user asked to build equity-vs-draws for all games.

## Decision

Add a **Game-trait-generic** equity engine and wire it through CLI + web, *without* disturbing
the verified 2-7 numbers.

- `analysis::equity_research_for(game: &dyn Game, samples, base_seed)` + `equity_cell_generic`:
  hero pools by `pre_to_display(pre_bucket(h))`, opponent pools by `natural_draw(pre).min(3)`;
  draws use the game's own `keep_given_draw`; the showdown uses **`Game::award`** and takes
  `shares[0]` as hero equity — so high/low/**split-pot** scoring are all correct (Badeucy/Badacey
  award ½ low + ½ badugi, giving the expected ~0.50 equity vs a pat opponent). Pool partition is
  parallelized over fixed-order chunks (split `pre_bucket` is heavy), concatenated in chunk order
  so element ordering — hence the seeded sampling — is byte-identical to a sequential build.
- **2-7 stays on its dedicated path** (`equity_research`): the default `keep_given_draw` is
  ace-*low* (`lowest_distinct_base`), correct for A-5 but wrong for 2-7 where the ace plays high.
  `quick_keep` (ace-high) is more accurate for 2-7, and reusing it avoids a multiway re-solve
  (the all-in showdown shares `keep_given_draw`). SevenLow's `display_classes()` are the same
  `HandClass` slugs, so the web renders 2-7 unchanged.
- CLI: `deuce equity <slug|all> [outdir]` computes + writes `equity_research.json` (2-7) and
  `<slug>_equity_research.json` (others) **without** building a card model or re-solving — equity
  research only needs the `Game` trait. `solve-variant` also emits the file as part of a full solve.
- Web: `loadEquityResearch(prefix)` per variant; `App` reloads research on game change and
  **ungates `EquityPanel`** for every variant (keyed by `variant.slug` so the class selector
  resets). The typed-hand lookup uses the 2-7 classifier, so it is gated to 2-7 (`handLookup`);
  the class-dropdown path works for all games. Verified every variant's `range.classes` slugs
  resolve to an equity-table row.

40,000 MC samples/cell, deterministic per-cell seeds. Files are ~4.5 KB each.

## Known limitation (High)

`FiveHigh::keep_given_draw` keeps by pair-count then high rank and **does not chase
flush/straight draws** (an existing FiveHigh draw-abstraction simplification shared with the
solver). So High's draw-classes (e.g. `flush_draw`) reflect "keep the high cards, draw" rather
than "keep the four-flush," which reads low. The equity is *consistent with the solved model*,
not wrong relative to it; fixing it would mean upgrading the High draw policy + re-solving High,
which is out of scope here. High's across-draw non-monotonicity is otherwise correct: a 2-card
draw in high = trips, which legitimately beats two pair.

## Verification

`cargo test --workspace --release` green (0 failed; debug mode is impractically slow on the
pre-existing `factorized_equity_invariants` all-hands test, so the suite is gated in release).
`tsc --noEmit` + `vite build` clean. Spot-checked sanity per game: 2-7 pat-7 ~0.91 vs a pat
opponent, ~0.99 vs draws; A-5 made-9 beats draws; split games ~0.50 vs pat (half-pot); best
class > worst class everywhere.
