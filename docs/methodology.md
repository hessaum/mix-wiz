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
opener RFI, the BB 3-bet, and the opener's response to a 3-bet. The production tree
(`TreeConfig::recommended`, ADR-0020; `DEUCE_HU_TREE=legacy` rebuilds the pre-study shape) is,
at **every** depth:

- opener: fold / open (per game and depth, `recommended_open_to_for`, swept — ADR-0020) /
  **limp** (complete to 1bb; all spots but Archie MTT 10) / **open-jam** (≤25bb only);
- vs the open (the BB 3-bet lattice **L**, ADR-0020): BB fold / call / 3-bet to 3.4× the open /
  small 3-bet to 2.5× the open / **3-bet jam** (the jam wherever 3.4× the open is below the stack:
  every spot but Archie MTT 10, where the 3.4× 3-bet is already the all-in). Facing a non-jam
  3-bet the opener folds / calls / 4-bets to 2.235× that 3-bet, then the BB folds / calls / jams
  and the opener folds / calls (8.5 / 19 at an open of 2.5); facing the jam the opener folds /
  calls;
- vs the limp: BB check / **two iso sizes** — ~pot (cash 3.5, MTT 5.0) and a big iso (cash 6.0;
  MTT 9.0, or 14.0 where that is better for the BB — `recommended_big_iso_for`; the all-in at
  ≤25bb); the limper folds / calls / re-raises to ~2.9× that iso; BB
  folds / calls / jams;
- BB draw → opener draw → **one post-draw betting round** (5 pot-fraction bets, 2 raise sizes, then
  jam) → showdown. Post-draw betting now exists at every depth, so a limped pot is never
  checked down to the equity leaf (the ADR-0016 trap-limp artifact).

In MTT the BB posts a 1.5bb ante as its own dead money; every terminal is constant-sum (a unit
test checks every terminal of every production tree, cash and MTT, every line).
**Open sizes** are not a convention but a sweep (ADR-0020): every game × depth was solved at opens
2.0–4.0 (extended while the largest was best); the user's late-position band ships where it is
within `max(1 mbb, 2 × exploitability)` of the solver's best (5-card high cash/most MTT, Archie
cash, and the jam-dominated short MTT spots), otherwise the solver's best ships (2-7 / A-5 /
Badeucy / Badacey prefer 2.75–4.0 in cash and 3.5–7.0 in MTT, where they also limp a lot). The
sweep was re-run under lattice L (847 solves); 24 of 72 picks moved, in both directions.

**Limping** is offered everywhere it is viable — every spot except Archie MTT 10bb, where the limp
appeared only because the BB lacked a small iso and vanished (76% → 0%) when given one. In the
shipped (lattice-L) files it is used at **31 spots in 5 games** and offered but unused (0%)
everywhere else:
- **MTT (BB ante):** 2-7, A-5, Badeucy and Badacey limp 17–88% at 30–100bb (2-7 73 / 72 / 45 /
  70 / 88% at 100 / 75 / 50 / 40 / 30), and 2-7 / A-5 limp 32% / 56% at 20bb. Never at the
  jam-dominated 10bb, nor at Badeucy / Badacey 20bb.
- **Archie** limps in cash too: 6% at cash 50–200 (the made-high draws, 100%) and 12–14% at MTT
  40–100 (1% at MTT 30).
- **No other cash spot limps**, and 5-card high never limps.

Which strong classes limp is lattice-sensitive. Some are strict 100% traps in the shipped files
(2-7 MTT 20 pat7 and pat8, Badeucy MTT 30 pre0, Badacey MTT 30 pre0 / pre1); others moved a lot
between the single-3-bet tree and lattice L (2-7 MTT 50 pat7 26% → 0%, MTT 40 pat7 0% → 58%). The
BB's big iso is chosen per spot ({5, 14} at 2-7 MTT 100/75/30 and Badeucy / Badacey MTT 40/30,
{5, 9} elsewhere), because the iso lattice decides *which* hands limp. **Evidence measured on
the single-3-bet tree only** (ADR-0020, not repeated under L): the limp's value (+1.5 to +130
mbb over the same tree without the limp), and two 3-iso controls per limp spot (a smaller 3.5bb
iso added; {5, 9, 14}) in which the limp frequency moved ≤3pp and the two strongest classes ≤9pp
everywhere except Badacey MTT 40. The real-card engine disagrees with these limp frequencies and
compositions at many spots (ADR-0020, "Final production: real-card files").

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
spot carries its own certificate (`exploitability_mbb` in the JSON): with the ADR-0020 tree the
60k-iteration HU solves are ≤0.20 mbb raw and ≤2.15 mbb purified (see per-file values; the deeper the tree,
the more iterations the fixed budget must stretch across). This ε certifies the **raw average
mix** of the abstracted game; the web display purifies rows (< threshold snapped to 0), so the
exporter also re-certifies that purified profile (`purified_exploitability_mbb`). The full-hand
walker files (`fullhand_*.json`) follow the same contract: strategies and reach weights come from
the purified profile and carry their own `purified_exploitability_mbb` (42 files, all six games
at 7 depths — cash 50/100/150/200, MTT 50/75/100 — at 200k iters: 0.02–1.91 mbb purified, vs
≤0.03 mbb raw; ADR-0020 "Final production"). Their per-action EVs are computed under the purified
profile too, except at nodes the opponent never reaches once dust actions are snapped away — there
the raw profile's conditional EV is kept (see ADR-0017 errata). The
*abstraction* error (deterministic-discard within a draw count, coarse buckets, dropped card
removal, single post-draw street) is a separate, disclosed quantity that neither gap captures.

## 6. Equity research (`deuce-game::analysis`)

Deterministic Monte-Carlo (seeded) over real hands: the equity (pot share) of each hand class
versus **K = 1, 2, 3 opponents** (heads-up through 4-handed) each on a given number of draws
(`pat / draw1 / draw2 / draw3`). Hero draws optimally; opponents keep their best low base and draw.
This is the "theoretical strength vs opponent draws" tool and the multiway research.

## 7. Multiway preflop (`deuce-sixmax`, ADR-0021)

A separate **external-sampling MCCFR** solver for the full N≤8 pre-draw betting tree (every seat
acts; fold / call / raise with a capped ladder, so all preflop action permutations are covered;
≤3 players to the draw). 223 files: 5 variant games × 6/7/8-max × 12 depths, plus 2-7 6/7/8-max
cash, 6/7-max MTT and 3/4/5-max MTT.

- **Open sizes: two in-band sizes per seat** (`production_config`, `seat_band`): deep cash EP
  2.5 / 3.0, MP 2.3 / 2.7, LP and SB 2.0 / 2.3; cash 50 EP 2.3 / 2.5, MP 2.2 / 2.4, LP 2.0 / 2.3;
  MTT ≥40bb EP 2.3 / 2.5, MP 2.2 / 2.4, LP 2.2 / 2.3; below 40bb 2.0 / 2.2 plus the open-jam
  (offered at ≤30bb). The short band is "2.0 + jam": **2.2 is outside it**, added only so every
  seat keeps two raise sizes, so read it as an extra candidate the solver may use, not a
  recommended size. 3-bets ×2.5 / ×3.5, 4-bet ×2.5, 5-bet jam (unchanged).
- **SB complete (limp), cash only, gated per spot (V1f).** Where shipped, the SB may complete
  when folded to, and **every blind-vs-blind pot, limped or raised, continues into a draw and one
  heads-up post-draw betting round** (0.75-pot bet, one 3× raise); every other pot (3+ players,
  or a non-blind seat in it) is settled at the all-in draw-equity leaf. A spot ships the limp
  only if it passes the gate (monotone regret bound, a flat limp trajectory over the last half of
  the run in two seeds, ≥80M iterations, no artifact trap of the nut classes): **42 of 90 cash
  spots** (2-7 14, Badeucy 15, Badacey 11, Archie 2; A-5 and 5-card high none, their limp was
  still drifting). The others ship the leaf-only solve. Read the shipped SB limp frequencies as
  ±0.05.
- **No MTT limping and no limp by a seat before the SB.** Every-seat limping with the equity leaf
  made the nuts trap-limp (no value street); post-draw betting only in the limped pot did the same;
  every-seat open-limping with post-draw in limped pots was degenerate and did not converge; the SB complete at MTT
  depths kept drifting (50 / 20bb) or trap-limped the nuts (10bb). ADR-0021 §3 has the numbers.

**Honest caveats (important):**
- CFR in >2 players converges to a strong, low-regret profile but is **not a provable Nash**
  equilibrium (multiplayer games can lack a unique value / can cycle). Treat multiway ranges as a
  strong approximation, not certified GTO. The abstraction regret bound certifies only that the
  bucketed game converged.
- `mc_br_bb` (sampled best response) is reported per spot and seat. **In the 42 V1f files it is
  not a certificate**: through the post-draw round the sampled best response is clairvoyant (it
  fixes the opponents' cards per deal and effectively sees their made hand), so it is biased high
  by several bb and does not shrink with iterations. It is also inflated for the first seat's
  jam-or-fold decisions at short MTT depths.
- The all-in-equity leaf omits post-draw betting in every pot it settles — high fidelity at short
  stacks, approximate deep.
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

So at a glance you see what a hold'em 13×13 grid conveys — *what fraction of my whole
range takes each action, and which holdings drive it* — but correctly adapted to draw poker's
class structure. It renders identically for every variant (2-7, A-5, High, Badeucy, Badacey) and in
the 6-max view (one strip per position). The classic per-class bars sit directly beneath it for the
exact frequencies. Implemented by the Study view's strength profile (`web/src/kit/StrengthProfile/`, strategy mode:
each bar as wide as its share of the range, stacked by the solved action mix).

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
- A unique nut-limp composition in HU MTT: which near-indifferent strong classes limp vs open
  moves with the BB's iso lattice and moved with the 3-bet lattice (ADR-0020); the real-card
  engine limps different amounts and hands.
- That the swept HU open sizes are robust to every BB response lattice: they were re-swept under
  lattice L (3.4× + 2.5× + jam). A 4.5× 3-bet was tested as a control only (it changed no pick),
  and the per-spot big iso was chosen under the single 3-bet and not re-checked at the 24 moved
  opens (ADR-0020).
- Multi-street post-draw betting trees (one abstracted street; deep stacks approximate).
- Badeucy / Badacey split-pot games (need two evaluators + split-pot equity; the `Game` trait
  would extend to a vector-strength/expected-share form). 5-Card High game impl + ranges.
