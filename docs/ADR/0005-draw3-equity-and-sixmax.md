# ADR-0005: Draw-3 action, equity research, and the 6-max preflop solver

**Status:** accepted · **Date:** 2026-06-21

## Context

User requests after the heads-up v1 shipped: (1) solve closer to Nash; (2) expose draw 1/2/3
solutions per stack depth; (3) show a hand's equity vs an opponent's number of draws; (4) extend
to multiway pots up to 4 players; (5) a GTO-Wizard-style UI; (6) ultimately replicate for other
draw variants.

## Decisions

1. **Draw-3 action.** `DrawAction` extended to `{pat, draw1, draw2, draw3}` (abstraction v2). The
   transition matrix is recomputed exactly (one-time ~25-min cached precompute). The draw decision
   nodes now branch 4 ways, so the solver reports a full pat/1/2/3 mix.

2. **Near-Nash convergence.** Default solve raised to 60,000 CFR+ iterations, taking every spot to
   well under 0.1 mbb abstract-game exploitability. (Cheap: all 12 heads-up spots solve in a few
   seconds.)

3. **Draw solutions export.** Each spot's JSON now carries `draws.oop` and `draws.ip`: the solved
   draw strategy per display class in the single-raised pot (OOP = BB; IP = opener, reach-weighted
   over BB's observed draw count, which is public).

4. **Equity research (`deuce-game::analysis`).** Deterministic seeded Monte-Carlo of hero-class
   equity vs K=1..3 opponents each on draw {pat,1,2,3}. K=1 answers the heads-up "equity vs
   opponent draws" ask; K=2,3 answer the multiway (3- and 4-handed) ask. Exported once as
   `equity_research.json` (stack-independent).

5. **6-max preflop solver (`deuce-sixmax`).** A separate external-sampling MCCFR engine over the
   full N≤6 pre-draw betting tree (all action permutations), with an all-in draw-equity leaf.
   Chosen over extending the 2-player vector CFR because N-player full enumeration is intractable;
   MCCFR with sampled real hands handles N players and the multiway showdown naturally. Honestly
   labeled as a strong approximation, not provable Nash (see methodology §7).

6. **UI.** Trainer reorganized into GTO-Wizard-style tabs (Strategy / Draw solution / Equity vs
   draws / Trainer) with an action breadcrumb. Range visualization stays class-based (no 13x13 grid
   exists in draw poker); equity shown as a K×draw-count heat table.

## Not done this iteration (flagged honestly)

- Full GTO-Wizard visual parity and 6-max ranges wired into the web UI.
- A-5, Badeucy, Badacey, 5-Card High Draw variants (each needs a new evaluator + abstraction; the
  CFR/MCCFR engines and UI are largely reusable). These are sequenced as a follow-on.
