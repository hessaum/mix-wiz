# ADR-0012: Multiway post-draw subgame (draw + ≤3-way betting) — narrow scope

**Status:** engine accepted; **output NOT shipped** (under-converged) · **Date:** 2026-06-22

> **Outcome update.** The post-draw subgame engine works and is validated structurally, but its
> combined preflop+post-draw tree is ~2.0M infosets and does **not converge at feasible compute**:
> at 4M iters the *preflop* ranges were garbage (UTG opened ~100%, ε≈3.6 bb); 20M iters timed out at
> hours. So the post-draw solves were **reverted** — multiway ships the converged multi-size *preflop*
> solve (all-in equity leaf), which is accurate (UTG 11-17%, correct steal gradient). The engine +
> `deuce sixmax-postdraw` command remain in-tree for a future run with far more iterations (or a
> coarser post-draw abstraction). The honest-scope footnote reflects this.

## Context

The multiway engine stopped at the preflop "betting closed" point and used an all-in equity leaf —
no post-draw ("post-flop") play. The user asked for real post-draw decisions in the multiway
solutions (IP's GTO decision + OOP responses) to the end of the tree. Full multiway post-draw across
all 180 configs is days-to-weeks of compute with poor convergence and huge files, so we agreed to do
the **real engine, narrow scope first** (6-max, deep depths, all 5 games), then expand.

## Decisions

**Post-draw subgame in `deuce-sixmax`, gated by `post_draw` (deep stacks only).** When preflop
betting closes with ≥2 players in and none all-in (so no side pots), the all-in leaf is replaced by a
real subgame: each active player makes a **draw decision** {pat,1,2,3} (public, keyed by pre-bucket),
then a **≤3-way post-draw betting round** (check / bet `0.75·pot` / call / raise-jam / fold, keyed by
the made-hand post-bucket), then a **real-card showdown** via `game.award`. The deck's remaining
cards are threaded from the deal as the draw stock, so draws and the showdown are card-removal-aware.
`es_post` runs external-sampling MCCFR over this subgame, sharing the solver's node table; the deep-
stack gate (≥50 bb, no all-in) bounds the complexity.

**Certificate.** Post-draw solves report the bias-free **average-regret bound** (covers all nodes,
preflop + post-draw, → 0 with iterations); the sampled best-response through the post-draw subgame is
impractical.

**Reach-guided export.** The full post-draw tree is huge (~1.2 M nodes for 6-max cash 100). Naively
enumerating then pruning was too slow and memory-heavy, and a post-hoc reach pass mis-dropped the
post-draw nodes. Replaced by `enumerate_pruned`: a reach-guided walk that emits each node with all its
action buttons but only **descends into children whose public-line reach ≥ 0.0012** (mix supplied by
the solved strategy). This yields a small, correct tree (only realistic lines), with the size-agnostic
`rfi`/`vs_open`/`vs_3bet` summaries computed directly from the solver (decoupled from pruning).

**UI.** The walker renders post-draw nodes generically: draw-decision nodes show pat/draw1/2/3; post-
draw betting nodes show check/bet/call/fold and key their strategy rows on **made-hand tiers**
(`post_classes`, best→worst) rather than pre-draw classes. Clicking advances through the draw and the
post-draw betting to showdown, just like the preflop rotation.

## Honest scope

Post-draw is solved for **6-max, deep depths (cash 100/50, mtt 100), all 5 games** — a real draw +
betting solve, not the all-in leaf. Other seat counts / shorter depths keep the all-in-equity leaf
(the preflop multi-size solve). The ≤3-way post-draw betting uses a single bet size + jam to bound the
tree; convergence is reported per spot via the regret bound. Coverage expands in later runs.
