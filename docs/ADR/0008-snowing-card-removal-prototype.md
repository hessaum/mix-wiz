# ADR-0008: Snowing — card-removal prototype & the public-draw-count mechanism

**Status:** accepted (prototype) · **Date:** 2026-06-21 · **Superseded in part by ADR-0009**

> **Correction (see ADR-0009).** This ADR was written on the belief that the production HU solver
> produces 0% snowing "by construction." **That premise was wrong.** On inspection, the production
> HU tree *already* has a post-draw betting round (`build_post_draw`, depths ≥50bb) *and* already
> branches post-draw play on the public draw counts — so it **already snows**: IP pats trash
> (`draw3_plus`) ~30% at 200/100bb and bluff-bets it. The prototype re-derived behavior the
> production engine already exhibits; it did not expose a missing feature. The genuinely missing
> piece is *inter-hand card removal* in the showdown leaf (the ADR-0004 deferral), and even that is
> only **partially** representable in the HU vector-CFR engine (see ADR-0009 for why). The mechanism
> analysis below is still valid; the "production = 0% snow" framing is retracted.

## Context

"Snowing" is standing **pat with a hand you would normally draw to**, representing a made hand and
betting it as a bluff. We built a throwaway heads-up prototype, `deuce-snow`, to study whether
snowing is a real equilibrium feature and what drives it, using an explicit shared deck so card
removal is present.

## What the prototype models

- **Shared 52-card deck** dealt to IP + OOP (real card removal).
- IP chooses **draw vs pat** (a strategic node, keyed by hand class × blocker tier).
- A **post-draw betting round**: IP checks or bets (0.75-pot); OOP calls or folds; then showdown.
- Reach-weighted recursive CFR+ (alternating, counterfactual reach threading `p_ip`/`p_oop`).

## Two fixes were required before snowing appeared

1. **Reach weighting.** The first cut updated OOP's call node unconditionally instead of weighting
   by IP's bet reach, so OOP over-called (≈100% with losing hands) and IP never bluffed → false
   "no snowing." Fixing the counterfactual reach weighting made bluffing appear (busted bet-rate
   0% → 35%), but **patting-to-snow stayed 0%**: IP's best line for trash was "draw, then bluff the
   bust," never "pat and rep."

2. **Public draw count.** In single draw the **number of cards drawn is face-up**. The second cut
   keyed OOP's calling infoset *only* on its own hand, so a bet after drawing 3 was as credible as a
   bet after standing pat — and with equal credibility, drawing strictly dominates patting (you keep
   the chance to actually make a hand **plus** the same bluff option). Keying both betting infosets
   on the public draw count (`C:<oop_bucket>:d<n>`, `B:<ip_bucket>:d<n>`) gave the pat its
   credibility, and **snowing emerged**.

## Result (1.5M iters)

The credibility differential is explicit and IP exploits it:

```
OOP FOLD% vs a bet:        vs PAT    vs DREW      IP BET% on busted:   after PAT   after DREW
  jack-high+                 77%       46%           paired/busted        100%        33%
  paired/busted              98%       99%
```

OOP folds marginal hands far more vs a pat than vs a draw; IP therefore bluffs busted hands 100%
*when pat* (a real snow) and only 33% when it merely drew and busted (no credibility). Snow rates:
`draw2_weak` 65% and `draw3_plus` 9% at the zero-low-card tier.

## Honest correction to the prior hypothesis

We expected snowing to concentrate in **high-blocker** hands. It actually concentrates in
**zero-low-card** hands (`blk0`) — those with no realistic draw equity. The equilibrium logic is
cleaner than the blocker story: *if drawing can't make you a hand, pat and rep instead.* Blockers
contribute only a small secondary bump (the `blk4+` ~5% tail). In **heads-up vs a made-hand-heavy
range, draw-equity dominates blocker effects**; the pure blocker intuition is more of a multiway
phenomenon and remains to be tested there.

## Consequences

The prototype crate stays in-tree as a reference model / regression oracle. Its value turned out to
be diagnostic rather than enabling: it forced the inspection that revealed production already snows
(both ingredients — post-draw betting and public-draw-count branching — were already present in the
HU tree). See **ADR-0009** for the corrected production work that followed: surfacing the already-
solved post-draw (snow) strategy in the export + trainer, and the honest scope of card removal in
the HU vector-CFR engine.
