# ADR-0011: Multi-size bet lattice, full depths, reach-pruned export (multiway)

**Status:** accepted · **Date:** 2026-06-22

## Context

The 6/7/8-max solver used a single open size and a single geometric re-raise, and only 5 stack
depths. The user asked for **multiple open and raise sizes** (so each seat can respond to *different*
opponent sizes) and **more stack depths**.

## Decisions

**Multi-size action model (`deuce-sixmax`).** Raises are now a *menu* of sizes rather than one action.
`raise_targets(cfg, raises, bet_to)` returns the legal "to" amounts at a node: opens use an absolute
`open_to` lattice; 3-bets/4-bets multiply the current bet level; the 5-bet is a jam. Each size **caps
to all-in** and duplicates collapse, so short stacks naturally reduce to a single jam. `legal_actions`
emits one `RAISE0+j` action per legal size; `apply` resolves the size by index. The history encoding
radix widened from 4 to 8 (`history*RADIX + action+1`) to fit the extra actions. All three traversals
(`es`, `br_value`, `avg_value`) are generic over `legal_actions`/`apply`, so they needed no change.

**Lattice chosen: 2 opens + 2 three-bets + single 4-bet** (`open_to=[2.0,3.0]`,
`threebet_mult=[2.5,3.5]`, `fourbet_mult=[2.5]`). See the honest-cost note for why not the maximal
3×2×2.

**Full 12 depths** for multiway (cash 200/150/100/50/25 + MTT 100/75/50/40/30/20/10), matching the
heads-up set. Short stacks solve fast (sizes collapse to jams).

**Reach-pruned export.** The full tree is large with multiple sizes, so the exporter keeps only nodes
whose **public-line probability ≥ 0.12%** (`REACH_THR`), computed by propagating the population-
weighted action mix from the root. This focuses the walker on real lines and keeps files small. The
threshold is deliberately low so **3-bet-pot lines survive** (an open ≈0.1 × a 3-bet-size ≈0.025 ≈
0.25% reach) — those are exactly the size-vs-size spots the feature is for. Deeper 4-bet/5-bet
branches fall away. Pruned/terminal children both surface a "line ends here" panel in the walker.

**Size-collapsed summaries.** The flattened `rfi`/`vs_open`/`vs_3bet` (used by the Browse + Trainer
views) are derived from the full tree by summing all raise sizes into a single open/3-bet/4-bet
bucket; their histories use the **canonical (first) size**. So those views stay size-agnostic and
correct while the **walker** shows full per-size detail (each size is its own action row/button — no
UI change needed; the walker was already generic).

## Honest cost (measured before choosing the lattice)

The maximal **3×2×2** lattice was measured on 8-max 100 bb and rejected as impractical: **396 k
infosets**, **10.7 MB** export per spot (≈0.8 GB for all 180 spots — unloadable in the web app), and
ε ≈ 9 bb at 3 M iters (good convergence would need ~50–100 M iters → many hours *per deep spot*,
days total). The chosen **2×2×1** lattice with reach-pruning measures at **~154 k infosets**,
**~0.12 MB** per spot (~227 nodes, 116 in 3-bet+ pots), a feasible background batch at 18 M iters.

**Convergence tradeoff:** the multi-size tree is ~4× the single-size tree, so at a feasible iteration
budget its ε is higher than the single-size solves (~3–5 bb vs ~1–2.5 bb for 8-max). That is the
inherent price of size variety; the per-seat best-response gap is reported per spot so quality is
explicit. UI: the `Bet sizing` legend and Trainer prior-action labels were updated to the new lattice.
