# Methodology & honest scope

This document describes how the solver works and, importantly, where it is exact versus
approximate. Read it before trusting any number as "GTO."

## 1. Hand evaluation (`deuce-eval`)

Exact 2-7 (Deuce-to-Seven) lowball: ace strictly high (no wheel straight), straights and
flushes count against you, best hand is `7-5-4-3-2`. The evaluator is **proof-grade**: it is
validated over all 2,598,960 five-card hands, asserting per-category combination counts, the
per-category and total (7,462) distinct-class counts, the unique global minimum (the wheel) and
maximum (ace-high straight flush). `LowballRank` is a packed `u32` where smaller = better.

## 2. Card abstraction (`deuce-game::abstraction`)

- **Pre-draw solve buckets (13):** `Pat7, Pat8 smooth/rough, Pat9 smooth/rough, PatTen,
  Draw1To7/8/9/Rough, Draw2 Strong/Weak, Draw3Plus`. The smooth/rough split (does the made hand
  contain the card just below its top) is the strategically decisive axis. These 13 are
  aggregated (reach-weighted — each bucket by its probability of actually arriving at the node
  under the solved profile) to **11 display classes** for the trainer. The heads-up 2-7 and all
  single-winner/split variants (range tables and the full-hand walker) use this reach weighting;
  the 6-max (`sixmax`) display summaries
  still aggregate prior-weighted (a documented follow-up — its MCCFR engine has no reach vector).
- **Post-draw buckets (10):** made-strength bins (`wheel, 7-low, smooth/rough 8, 9, 10, jack-high,
  queen+ high, one pair, two-pair-or-worse`).

## 3. Draw model (`deuce-abstract` + `deuce-game::precompute`)

The draw is a **strategic decision** (`{pat, draw1, draw2, draw3}`), not a fixed heuristic, so the
solver discovers snowing (patting a weak hand) and breaking. The card receipt is a chance node
fed by a **transition matrix** `T[preBucket][drawAction] -> distribution over postBucket`,
computed **exactly** by enumerating every completion for the best discard of each size over all
2.6M hands (a one-time ~25-min precompute, cached as a ~9 KB JSON).

## 4. Showdown equity table (`deuce-game::equity_table`)

Post-draw hands are made, so a showdown is a direct rank compare. The `(postBucket, postBucket)`
equity table is computed **exactly** over the 7,462 rank-classes weighted by combination counts
(antisymmetric and monotone by construction). Inter-hand card removal is dropped for v1 (a
documented refinement axis).

## 5. Heads-up solver (`deuce-solver`)

A **deterministic vector CFR+** engine (alternating updates, full chance enumeration, no RNG)
over a generic game tree. Reach-probability vectors are carried down the tree and leaves are
evaluated as the **reach-weighted expectation over the opponent's posterior** (never bucket
priors); the draw's `pre -> post` bucket transition is applied as a matrix on the way down and its
transpose on the way up. Validated on toy trees with hand-computed equilibria (polarized bluff
game value 0.25; bluff/call 50%) before trusting 2-7 numbers.

The two-player Opener(late-position)-vs-BB game yields all three deliverables in one solve: the
opener RFI, the BB 3-bet, and the opener's response to a 3-bet. The tree is: capped pre-draw raise
ladder → BB draw → opener draw → one post-draw betting round (depths ≥50bb) or a check-down
equity leaf (≤40bb) → showdown.

**Convergence (Nash floor).** Exploitability = NashConv/2 = the most an optimal counter-strategy
can beat ours by, i.e. the distance from Nash. CFR+ drives it to zero; `deuce converge cash 100`
shows the plateau:

| iters | Nash gap (mbb) | opener EV |
|------:|---------------:|----------:|
| 500 | 25.13 | +0.3571 |
| 2,000 | 3.25 | +0.3585 |
| 8,000 | 0.41 | +0.3583 |
| 30,000 | 0.047 | +0.3582 |
| 120,000 | 0.0037 | +0.3582 |
| 400,000 | 0.0004 | +0.3582 |

(Regenerated after the metrics audit — the earlier table predated the colex-index fix, ADR-0013.)

The gap drives to ~0 and plateaus while EV is stable: the CFR+ average strategy is the **exact
equilibrium of the abstracted game** — the lowest achievable BB loss within Nash. Every exported
spot carries its own certificate (`exploitability_mbb` in the JSON): most shipped spots are
≤0.02 mbb, worst case 0.07 mbb at the deepest stacks (see per-file values; the deeper the tree,
the more iterations the fixed budget must stretch across). This ε certifies the **raw average
mix** of the abstracted game; the web display purifies rows (< threshold snapped to 0), so the
exporter also re-certifies that purified profile (`purified_exploitability_mbb`). The full-hand
walker files (`fullhand_*.json`) follow the same contract: strategies and reach weights come from
the purified profile and carry their own `purified_exploitability_mbb` (all six games' deep spots
at 200k iters: 0.03–2.6 mbb, vs ≤0.01 mbb raw; per-game table in ADR-0017). Their per-action EVs are computed under the purified
profile too, except at nodes the opponent never reaches once dust actions are snapped away — there
the raw profile's conditional EV is kept (see ADR-0017 errata). The
*abstraction* error (deterministic-discard within a draw count, coarse buckets, dropped card
removal, single post-draw street) is a separate, disclosed quantity that neither gap captures.

## 6. Equity research (`deuce-game::analysis`)

Deterministic Monte-Carlo (seeded) over real hands: the equity (pot share) of each hand class
versus **K = 1, 2, 3 opponents** (heads-up through 4-handed) each on a given number of draws
(`pat / draw1 / draw2 / draw3`). Hero draws optimally; opponents keep their best low base and draw.
This is the "theoretical strength vs opponent draws" tool and the multiway research.

## 7. Multiway 6-max preflop (`deuce-sixmax`)

A separate **external-sampling MCCFR** solver for the full N≤6 pre-draw betting tree (every seat
acts; fold/call/raise with a capped ladder, so all preflop action permutations are covered). The
pot is settled with an all-in draw-equity leaf.

**Honest caveats (important):**
- CFR in >2 players converges to a strong, low-regret profile but is **not a provable Nash**
  equilibrium (multiplayer games can lack a unique value / can cycle). Treat 6-max ranges as a
  strong approximation, not certified GTO.
- The all-in-equity leaf omits post-draw betting — high fidelity at short stacks, approximate deep.
- Reproducible for a fixed `(config, iterations, seed)`.

## 7b. Range visualization (the population-weighted strip)

Hold'em trainers show a 13×13 starting-hand grid. **Draw poker has no such grid** — hands are
five cards, and the strategically relevant object is the *hand class* (pat 7, 1-card draw to 7, …),
of which there are ~11. A list of class→action bars is the obvious display, but it hides *how much
of your actual range* each class is, because classes differ enormously in frequency (a pat 7 is
0.16% of deals; trash is a large chunk).

The **population-weighted range strip** is our answer, and it is the unique visualization:

- One horizontal bar = 100% of dealt hands.
- Each hand class is a **column whose width = how often that class is dealt** (its combinatorial
  weight, `class_weights` in the JSON), so strong classes are thin slivers on the left and trash is
  a wide block on the right.
- Each column is **vertically filled by that class's solved action mix** (e.g. open green / fold
  grey), and the header shows the **range-level totals** ("Open 49.7% of range / Fold 50.3%").

So at a glance you see what GTO Wizard's grid conveys for hold'em — *what fraction of my whole
range takes each action, and which holdings drive it* — but correctly adapted to draw poker's
class structure. It renders identically for every variant (2-7, A-5, High, Badeucy, Badacey) and in
the 6-max view (one strip per position). The classic per-class bars sit directly beneath it for the
exact frequencies. Implemented in `web/src/components/RangeStrip.tsx` (and `SixMaxView`'s `Strip`).

## 8. Multi-variant architecture (`Game` trait)

The solver is variant-generic behind one trait, `deuce_game::Game`. A draw-poker
variant is fully specified by:
- `strength(hand) -> u32` (higher = wins the pot),
- pre-draw and post-draw **bucketings** (its strategic hand classes / made-strength bins),
- the **draw rules** (`best_draw_post_dist`, `natural_draw`, `max_draw`).

Given a `Game`, `build_card_model` computes the priors, draw-transition matrix, and
showdown-equity table by exact enumeration — the same `CardModel` the (game-agnostic) CFR
engine and tree builder already consume. So adding a variant is implementing the trait, not
touching the solver. The CLI `solve-variant <slug>` caches the variant model and exports its
ranges in the identical JSON shape the web app renders for every game.

Implemented:
- **2-7 Single Draw** — the original, on its dedicated byte-stable path.
- **A-5 (Ace-to-Five) Single Draw** — `games::a5::FiveLow`: ace low; straights/flushes do not
  count; 12 pre / 10 post buckets. Full solve + export + web view.

Evaluators ready (game impls pending): **5-Card High Draw** (`high_strength`: standard ranking,
wheel straight, royal nuts).

## 9. What is *not* claimed

- Full-ring multiway *betting* GTO to true equilibrium (intractable; 6-max is a strong MCCFR
  approximation, not provable Nash for N>2).
- Exact card-removal/blocker effects at showdown (dropped for v1).
- Multi-street post-draw betting trees (one abstracted street; deep stacks approximate).
- Badeucy / Badacey split-pot games (need two evaluators + split-pot equity; the `Game` trait
  would extend to a vector-strength/expected-share form). 5-Card High game impl + ranges.
