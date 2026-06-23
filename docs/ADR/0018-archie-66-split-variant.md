# ADR-0018: Archie 66 split-pot variant (qualifiers + non-factorizing equity)

**Status:** accepted · **Date:** 2026-06-24

## Context

The user asked to add **Archie 66** as a sixth game alongside 2-7, A-5, High, Badeucy, and
Badacey. Archie is a split-pot draw game: half the pot to the best **qualifying low** (a
six-or-better A-5 low — five distinct ace-low ranks all ≤ 6) and half to the best **qualifying
high** (a pair of sixes or better). An unqualified half **rolls into** the other; if neither half
qualifies, the best high hand scoops.

## Decisions

**Evaluator primitives** (`deuce-eval::variants`): `archie_low_qualifies`, `archie_high_qualifies`,
and `archie_award` (the multiway half-low / half-high award with roll-over). The first two are
rank-only (low) / `high_strength`-derived (high); `archie_award` reuses `a5_low_strength` and
`high_strength`.

**One trait, sixth game.** `deuce_game::games::archie::Archie` implements the `Game` trait. Joint
buckets: post = `low_dim(3: wheel / 6-low / none) × high_dim(5: straight+ / trips / two-pair /
pair-66+ / none)` = 15; pre = `low_tier(4: made / 1-draw / 2-draw / weak) × high_tier(3: made-qual
/ pair / none)` = 12. `post_score` rewards making **either** qualifier (dual objective, like the
badugi split games). Multiway showdown overrides `award` to call `archie_award` directly.

**Equity does NOT factorize.** Unlike Badeucy/Badacey — where heads-up split equity is
`0.5·low_share + 0.5·badugi_share` because the halves are judged independently — Archie's halves are
**coupled by the qualifier roll-over**: a hand that scoops because the opponent misses *both*
qualifiers is not the average of two independent single-winner tables. So we build the exact
heads-up post-bucket equity table directly.

**Exact-yet-cheap trick.** A heads-up Archie showdown is a pure function of each hand's
`(low_qualifies, low_strength, high_qualifies, high_strength)`, and **all four are determined by the
hand's `high_strength` equivalence class** — within one `high_strength` value the rank multiset is
fixed, and the A-5 low and both qualifiers are rank-only. There are ≤ 7462 such classes, so an
exact O(C²) pass over them computes the full 15×15 equity table in well under a second (vs. the
naïve 2.6M² pair enumeration). A unit test cross-checks the strength-level `hu_share` against the
tested `archie_award` over a battery of hand pairs, and asserts the table is zero-sum.

**CLI / web.** `archie` is registered in `game_by_slug` / `mp_game_by_slug` and the
`equity` / `class-examples` / `sixmax` / `sixmax-postdraw` game lists. `deuce solve-variant archie`
caches `ranges/archie_card_model.json` and exports the per-depth heads-up JSON + equity research;
`deuce sixmax … archie` adds the 6/7/8-max preflop spots. The web `VARIANTS` / `MP_GAME_LABEL`
entries and the variant selector make Archie selectable; every panel works unchanged.

## Quality / honesty

- The heads-up equity table is **exact** given the bucketing (no Monte-Carlo): every distinct
  outcome class is enumerated with its exact combination weight.
- The pre/post abstraction is a reasonable heuristic for a triple-draw game modeled in the shared
  single-draw `{pat, draw1, draw2, draw3}` decision; as with the other split games the bucketing is
  coarser than the single-winner lowball games, so a small abstraction gap remains. The reported
  exploitability is the avg-regret bound **inside** the abstraction.
- `Game::strength` for Archie is only an ordering proxy for "worst playable example" selection
  (scoop-capable first, then by high strength); the showdown never uses it.
