# ADR-0010: Interactive preflop action-rotation walker (multiway)

**Status:** accepted · **Date:** 2026-06-21

## Context

The multiway view showed three fixed read-outs (RFI, vs-one-open, vs-3-bet). The user wants the
GTO-Wizard "solution library" UX: **pick an action for the acting seat and advance the rotation**,
seeing each next seat's GTO solution *conditioned on the exact line so far* (call / raise / shove
given prior actions), for an arbitrary path through the preflop tree.

## Decision

**Export the full reachable preflop decision tree.** The MCCFR solver already stored the average
strategy per `(history, bucket)` for *every* node (history is a base-4 action encoding); only the
export flattened it to three node types. Added `enumerate_preflop_tree(cfg)` to `deuce-sixmax`: a DFS
over the real state machine (legal actions under the raise cap and ≤`max_in` cap) that emits every
reachable decision node with its acting seat and legal actions (kind, "to" size in bb, child-history
pointer). The exporter attaches each node's per-class strategy.

**Compact, minified JSON.** Each node's strategy is a `strategy[classIndex][actionIndex]` matrix
(class order from the top-level `classes`), not a verbose `{class:{action:freq}}` map, and the
sixmax files are written minified (`to_string`, not `to_string_pretty`). This keeps the worst case
(8-max 100 bb, 3087 nodes) at ~1 MB; short stacks are far smaller (jams collapse the tree). Files
load one-at-a-time in the trainer.

**UI: `TreeWalk`** — the default multiway view ("Walk the action ▸"), with the action selector built
**into each position's container**, exactly like GTO Wizard's solution library. State is the visited
history path. Each seat container renders its **action menu** (fold/call/raise/all-in, each with the
range-aggregate GTO %); the chosen action is highlighted, the seat currently to act is blue-bordered,
folded seats are dimmed, not-yet-reached seats read "yet to act". Clicking an action in a seat's
container sets its line and **advances the rotation to the next live seat**; clicking a *different*
action on an already-acted seat **re-roots the line from there** (truncate path to that node, take the
new action). Below the strip: the acting seat's **range strip + per-class action bars**; a right rail
shows the read-only **Actions summary** (big %+combos boxes) for the acting seat, plus the ε-Nash
gap. **Back / Reset** + a line breadcrumb. A "Browse positions" tab keeps the original static
per-position read-out; "Trainer" is unchanged. The view defaults to the walker when tree data exists.

## Notes

- Multiway sizing is **geometric** (open 2.5 bb, each subsequent raise ≈2.5× the prior "to", so
  3-bet ≈6.25, 4-bet ≈15.6), distinct from the heads-up engine's fixed 8.5 / 19 lattice. This is now
  surfaced by the in-app **Bet sizing** legend (mode-accurate) and the static `describeLine` text was
  corrected (it had shown the HU 8.5 by mistake).
- No solver change was needed for correctness — the strategies already existed per node; this is an
  export + visualization feature. All 75 multiway spots were re-exported (20 M MCCFR iters) to carry
  the tree.
- Honest scope unchanged: multiway is an MCCFR ε-Nash approximation (certified by the per-seat
  best-response gap), not an a-priori Nash for N>2.
