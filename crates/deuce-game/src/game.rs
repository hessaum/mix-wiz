//! The `Game` trait: the single seam that makes the solver multi-variant.
//!
//! Every single-winner draw-poker variant is captured by:
//! - a **strength** function (higher = wins the pot),
//! - a **pre-draw bucketing** (the strategic hand classes before the draw),
//! - a **post-draw bucketing** (made-strength bins for showdown), and
//! - the draw rules (max cards drawn; how a discard's outcome distributes over
//!   post-buckets).
//!
//! Given a `Game`, [`build_card_model`] computes the priors, the draw transition
//! matrix, and the showdown equity table by exact enumeration — exactly the
//! `CardModel` the (game-agnostic) CFR engine and tree builder already consume.
//! Adding a variant therefore means implementing this trait, not touching the
//! solver.

use deuce_eval::Card;

/// A draw-poker variant.
pub trait Game: Sync {
    fn name(&self) -> &str;
    fn slug(&self) -> &str;

    /// Pot-winning strength of a five-card hand (**higher = stronger**).
    fn strength(&self, hand: [Card; 5]) -> u32;

    /// Number of pre-draw solve buckets and post-draw buckets.
    fn num_pre(&self) -> usize;
    fn num_post(&self) -> usize;

    /// Classify a five-card holding into its pre-draw solve bucket `0..num_pre`.
    fn pre_bucket(&self, hand: [Card; 5]) -> usize;
    /// Classify a (made) five-card hand into its post-draw bucket `0..num_post`.
    fn post_bucket(&self, hand: [Card; 5]) -> usize;

    /// Display classes (slug, label) shown in the UI, best-first.
    fn display_classes(&self) -> Vec<(String, String)>;
    /// Map a pre-bucket to its display-class index.
    fn pre_to_display(&self, pre: usize) -> usize;
    /// Label for a pre-bucket (for terminal inspection).
    fn pre_label(&self, pre: usize) -> String;

    /// Maximum number of cards a player may draw (typically 3 in our abstraction).
    fn max_draw(&self) -> usize {
        3
    }

    /// The "natural" number of cards a pre-bucket draws (for equity research).
    fn natural_draw(&self, pre: usize) -> usize;

    /// Draw objective: a small score for finishing in `post` (higher = more
    /// desirable). The best discard maximizes the expected score over completions.
    /// Default rewards better (lower-index) post-buckets. Games override to encode
    /// e.g. "make an 8-or-better low" or a split-pot dual objective.
    fn post_score(&self, post: usize) -> u32 {
        (self.num_post() - post) as u32
    }

    /// Cards to keep when drawing exactly `num_draw` cards, under the game's
    /// natural policy (used by the multiplayer all-in showdown). Default keeps the
    /// lowest distinct-rank base (correct for lowball + a fair proxy for split
    /// games); games override for different objectives (e.g. high draw).
    fn keep_given_draw(&self, hand: [Card; 5], num_draw: usize) -> Vec<Card> {
        lowest_distinct_base(hand, 5 - num_draw)
    }

    /// Cards to keep and how many to draw under the natural policy.
    fn keep_for_draw(&self, hand: [Card; 5]) -> (Vec<Card>, usize) {
        let n = self.natural_draw(self.pre_bucket(hand));
        (self.keep_given_draw(hand, n), n)
    }

    /// Pot fractions for the active players given their FINAL (post-draw) hands.
    /// Default: single-winner — split equally among the max-`strength` hands.
    /// Split-pot games (Badeucy/Badacey) override to award each half separately.
    fn award(&self, finals: &[[Card; 5]]) -> Vec<f64> {
        let s: Vec<u32> = finals.iter().map(|&h| self.strength(h)).collect();
        let best = *s.iter().max().unwrap();
        let w = s.iter().filter(|&&x| x == best).count() as f64;
        s.iter().map(|&x| if x == best { 1.0 / w } else { 0.0 }).collect()
    }

    /// Build the post-bucket showdown equity table. Default: a single-winner table
    /// from [`strength`](Self::strength). Split-pot games (Badeucy/Badacey) override
    /// this to average two independent single-winner tables (low + badugi).
    fn build_equity(&self) -> Vec<Vec<f64>> {
        single_winner_equity(self.num_post(), |h| self.strength(h), |h| self.post_bucket(h))
    }
}

/// Keep the lowest `num_keep` distinct-rank cards (ace-low), the standard lowball
/// draw base; falls back to filling from remaining lowest cards if needed.
pub fn lowest_distinct_base(hand: [Card; 5], num_keep: usize) -> Vec<Card> {
    let mut sorted = hand;
    // ace-low ordering for the base
    sorted.sort_by_key(|c| if c.rank() == 14 { 1 } else { c.rank() });
    let mut kept: Vec<Card> = Vec::with_capacity(num_keep);
    let mut seen = [false; 15];
    for &c in &sorted {
        if kept.len() == num_keep {
            break;
        }
        let v = if c.rank() == 14 { 1 } else { c.rank() } as usize;
        if !seen[v] {
            seen[v] = true;
            kept.push(c);
        }
    }
    for &c in &sorted {
        if kept.len() == num_keep {
            break;
        }
        if !kept.contains(&c) {
            kept.push(c);
        }
    }
    kept
}

/// Keep the lowest `num_keep` distinct-rank cards treating the ACE AS HIGH (the
/// worst card), the correct draw base for 2-7 (deuce) lowball where straights and
/// flushes count and the ace is high — so an ace is the first card pitched. Mirror
/// of [`lowest_distinct_base`] but with ace-high ordering. Falls back to filling
/// from the remaining lowest cards if fewer than `num_keep` distinct ranks exist.
pub fn lowest_distinct_base_ace_high(hand: [Card; 5], num_keep: usize) -> Vec<Card> {
    let mut sorted = hand;
    // ace-high ordering: rank() already returns 14 for the ace, so a plain
    // ascending sort puts the ace last (discarded first).
    sorted.sort_by_key(|c| c.rank());
    let mut kept: Vec<Card> = Vec::with_capacity(num_keep);
    let mut seen = [false; 15];
    for &c in &sorted {
        if kept.len() == num_keep {
            break;
        }
        let v = c.rank() as usize;
        if !seen[v] {
            seen[v] = true;
            kept.push(c);
        }
    }
    for &c in &sorted {
        if kept.len() == num_keep {
            break;
        }
        if !kept.contains(&c) {
            kept.push(c);
        }
    }
    kept
}

/// Build a single-winner post-bucket equity table from a strength function and a
/// post-bucketing, grouping hands into strength-classes for an exact O(C^2) pass.
pub fn single_winner_equity(
    num_post: usize,
    strength: impl Fn([Card; 5]) -> u32 + Sync,
    post: impl Fn([Card; 5]) -> usize + Sync,
) -> Vec<Vec<f64>> {
    let hands = crate::all_hands();
    let pairs: Vec<(u32, u8)> = hands
        .par_iter()
        .map(|&h| (strength(h), post(h) as u8))
        .collect();
    use std::collections::HashMap;
    let mut map: HashMap<u32, (u8, u128)> = HashMap::with_capacity(8192);
    for (s, pb) in pairs {
        let e = map.entry(s).or_insert((pb, 0));
        e.1 += 1;
    }
    let mut classes: Vec<(u32, u8, u128)> =
        map.into_iter().map(|(s, (pb, w))| (s, pb, w)).collect();
    classes.sort_by_key(|c| c.0);

    let mut win = vec![vec![0u128; num_post]; num_post];
    let mut tie = vec![vec![0u128; num_post]; num_post];
    let mut tot = vec![vec![0u128; num_post]; num_post];
    for &(si, pbi, wi) in &classes {
        let pbi = pbi as usize;
        for &(sj, pbj, wj) in &classes {
            let pbj = pbj as usize;
            let w = wi * wj;
            tot[pbi][pbj] += w;
            if si > sj {
                win[pbi][pbj] += w;
            } else if si == sj {
                tie[pbi][pbj] += w;
            }
        }
    }
    let mut share = vec![vec![0.0f64; num_post]; num_post];
    for a in 0..num_post {
        for b in 0..num_post {
            let t = tot[a][b];
            share[a][b] = if t == 0 {
                0.5
            } else {
                (win[a][b] as f64 + tie[a][b] as f64 / 2.0) / t as f64
            };
        }
    }
    share
}

use crate::precompute::{CardModel, DrawAction, TransitionMatrix, ABSTRACTION_VERSION};
use crate::EquityTable;
use rayon::prelude::*;

/// Colex rank of a 5-card combination (cards given as raw 0..52 indices). Matches
/// the ascending-combination order of [`crate::all_hands`], so it indexes a table
/// built in that order.
#[inline]
fn colex5(idx: [u8; 5], binom: &[[u32; 6]; 53]) -> usize {
    let mut a = idx;
    a.sort_unstable();
    (binom[a[0] as usize][1]
        + binom[a[1] as usize][2]
        + binom[a[2] as usize][3]
        + binom[a[3] as usize][4]
        + binom[a[4] as usize][5]) as usize
}

/// Build the full stack-independent [`CardModel`] for a game: pre-bucket priors,
/// the draw transition matrix, and the equity table. This is the one-time
/// per-game precompute; cache the result to disk.
///
/// Fast path: post-buckets for all 2.6M hands are precomputed into a colex-indexed
/// table, so the draw enumeration (which visits ~4.5e11 completions) does O(1)
/// table lookups instead of re-running the (possibly expensive) evaluator.
pub fn build_card_model(game: &dyn Game) -> CardModel {
    let num_pre = game.num_pre();
    let num_post = game.num_post();
    let num_actions = DrawAction::ALL.len();
    let hands = crate::all_hands();

    // binomial table for colex indexing
    let mut binom = [[0u32; 6]; 53];
    for n in 0..53usize {
        binom[n][0] = 1;
        for k in 1..6usize {
            binom[n][k] = if n == 0 {
                0
            } else {
                binom[n - 1][k] + binom[n - 1][k - 1]
            };
        }
    }

    // precompute post-bucket per hand, indexed by COLEX rank (must match the
    // colex5 lookups in best_draw_dist_fast). `hands` is in lexicographic order, so
    // we scatter by colex5 — indexing a lex-ordered table by colex silently reads the
    // wrong hand's bucket and scrambles the entire draw-transition matrix.
    let post_table: Vec<u8> = {
        let pairs: Vec<(u32, u8)> = hands
            .par_iter()
            .map(|&h| (colex5(idx5(&h), &binom) as u32, game.post_bucket(h) as u8))
            .collect();
        let mut pt = vec![0u8; hands.len()];
        for (cx, pb) in pairs {
            pt[cx as usize] = pb;
        }
        pt
    };
    let score: Vec<u32> = (0..num_post).map(|p| game.post_score(p)).collect();

    // Per-chunk accumulation: post-bucket mass per (pre, action) and pre counts,
    // PLUS the same keyed by the hand's POST-bucket (for triple-draw redraws).
    struct Acc {
        mass: Vec<Vec<Vec<f64>>>,  // [pre][action][post]
        n: Vec<u64>,               // [pre]
        pmass: Vec<Vec<Vec<f64>>>, // [post][action][post']
        pn: Vec<u64>,              // [post]
    }
    let zero = || Acc {
        mass: vec![vec![vec![0.0; num_post]; num_actions]; num_pre],
        n: vec![0u64; num_pre],
        pmass: vec![vec![vec![0.0; num_post]; num_actions]; num_post],
        pn: vec![0u64; num_post],
    };

    let partials: Vec<Acc> = hands
        .par_chunks(20_000)
        .map(|chunk| {
            let mut acc = zero();
            for &hand in chunk {
                let p = game.pre_bucket(hand);
                let pb = game.post_bucket(hand);
                acc.n[p] += 1;
                acc.pn[pb] += 1;
                for (ai, action) in DrawAction::ALL.iter().enumerate() {
                    let dist = best_draw_dist_fast(
                        hand,
                        action.num_discard(),
                        num_post,
                        &post_table,
                        &score,
                        &binom,
                    );
                    for k in 0..num_post {
                        acc.mass[p][ai][k] += dist[k];
                        acc.pmass[pb][ai][k] += dist[k];
                    }
                }
            }
            acc
        })
        .collect();

    let mut total = zero();
    for part in &partials {
        for p in 0..num_pre {
            total.n[p] += part.n[p];
            for a in 0..num_actions {
                for k in 0..num_post {
                    total.mass[p][a][k] += part.mass[p][a][k];
                }
            }
        }
        for p in 0..num_post {
            total.pn[p] += part.pn[p];
            for a in 0..num_actions {
                for k in 0..num_post {
                    total.pmass[p][a][k] += part.pmass[p][a][k];
                }
            }
        }
    }

    let grand: u64 = total.n.iter().sum();
    let pre_prior: Vec<f64> = total.n.iter().map(|&n| n as f64 / grand as f64).collect();

    let mut t = vec![vec![vec![0.0f64; num_post]; num_actions]; num_pre];
    for p in 0..num_pre {
        let np = total.n[p].max(1) as f64;
        for a in 0..num_actions {
            for k in 0..num_post {
                t[p][a][k] = total.mass[p][a][k] / np;
            }
        }
    }
    // post->post redraw transition (rounds 2 & 3). A pat (k=0) row is a point mass
    // at the same post-bucket; redraws average best-draw over hands in that bucket.
    let mut tp = vec![vec![vec![0.0f64; num_post]; num_actions]; num_post];
    for p in 0..num_post {
        let np = total.pn[p].max(1) as f64;
        for a in 0..num_actions {
            for k in 0..num_post {
                tp[p][a][k] = total.pmass[p][a][k] / np;
            }
        }
    }

    CardModel {
        pre_prior,
        transition: TransitionMatrix { t },
        equity: EquityTable {
            share: game.build_equity(),
        },
        abstraction_version: ABSTRACTION_VERSION,
        transition_post: Some(TransitionMatrix { t: tp }),
        fine_pre: None,
        fine_draw: None,
    }
}

/// The draw count (0..=3) a specific hand myopically favors: the discard size
/// whose best discard maximizes expected post-score after one draw. This matches
/// the refined solve-bucket assignment in [`build_card_model`], so it can be used
/// to group example holdings by sub-bucket. Direct enumeration (no precomputed
/// tables) — intended for a small number of selected hands, not the full deal.
pub fn favored_draw(game: &dyn Game, hand: [Card; 5]) -> usize {
    let num_post = game.num_post();
    let score: Vec<u32> = (0..num_post).map(|p| game.post_score(p)).collect();
    let mut used = [false; 52];
    for c in &hand {
        used[c.index() as usize] = true;
    }
    let live: Vec<Card> = (0..52u8)
        .filter(|i| !used[*i as usize])
        .map(Card::from_index)
        .collect();
    let nl = live.len();
    let es_of = |arr: [Card; 5]| score[game.post_bucket(arr)] as f64;
    let max_k = game.max_draw().min(3);

    let mut best_k = 0usize;
    let mut best_es = es_of(hand); // k = 0 (pat)

    if max_k >= 1 {
        for di in 0..5 {
            let kept: Vec<Card> = (0..5).filter(|&i| i != di).map(|i| hand[i]).collect();
            let mut s = 0.0;
            for &c in &live {
                s += es_of([kept[0], kept[1], kept[2], kept[3], c]);
            }
            let es = s / nl as f64;
            if es > best_es {
                best_es = es;
                best_k = 1;
            }
        }
    }
    if max_k >= 2 {
        for di in 0..5 {
            for dj in (di + 1)..5 {
                let kept: Vec<Card> =
                    (0..5).filter(|&i| i != di && i != dj).map(|i| hand[i]).collect();
                let mut s = 0.0;
                let mut tot = 0u64;
                for li in 0..nl {
                    for lj in (li + 1)..nl {
                        s += es_of([kept[0], kept[1], kept[2], live[li], live[lj]]);
                        tot += 1;
                    }
                }
                let es = s / tot as f64;
                if es > best_es {
                    best_es = es;
                    best_k = 2;
                }
            }
        }
    }
    if max_k >= 3 {
        for di in 0..5 {
            for dj in (di + 1)..5 {
                for dk in (dj + 1)..5 {
                    let kept: Vec<Card> = (0..5)
                        .filter(|&i| i != di && i != dj && i != dk)
                        .map(|i| hand[i])
                        .collect();
                    let mut s = 0.0;
                    let mut tot = 0u64;
                    for li in 0..nl {
                        for lj in (li + 1)..nl {
                            for lk in (lj + 1)..nl {
                                s += es_of([kept[0], kept[1], live[li], live[lj], live[lk]]);
                                tot += 1;
                            }
                        }
                    }
                    let es = s / tot as f64;
                    if es > best_es {
                        best_es = es;
                        best_k = 3;
                    }
                }
            }
        }
    }
    best_k
}

/// Post-bucket distribution of the best size-`k` discard, using the precomputed
/// colex-indexed `post_table` and per-bucket `score` (maximize expected score).
/// Allocation-free hot path (explicit k=1/2/3 loops over the 47-card live deck).
fn best_draw_dist_fast(
    hand: [Card; 5],
    k: usize,
    num_post: usize,
    post_table: &[u8],
    score: &[u32],
    binom: &[[u32; 6]; 53],
) -> Vec<f64> {
    let mut dist = vec![0.0f64; num_post];
    if k == 0 {
        dist[post_table[colex5(idx5(&hand), binom)] as usize] = 1.0;
        return dist;
    }
    let mut used = [false; 52];
    for c in &hand {
        used[c.index() as usize] = true;
    }
    let mut live = [0u8; 47];
    let mut nl = 0;
    for i in 0..52u8 {
        if !used[i as usize] {
            live[nl] = i;
            nl += 1;
        }
    }
    let hi: [u8; 5] = idx5(&hand);

    let mut best_score = -1.0f64;
    let mut best = vec![0.0f64; num_post];
    let mut consider = |counts: &[u64], s: u64, total: u64| {
        let avg = s as f64 / total as f64;
        if avg > best_score {
            best_score = avg;
            let t = total as f64;
            for i in 0..num_post {
                best[i] = counts[i] as f64 / t;
            }
        }
    };

    let mut counts = vec![0u64; num_post];
    if k == 1 {
        for di in 0..5 {
            let mut kept = [0u8; 4];
            let mut ki = 0;
            for i in 0..5 {
                if i != di {
                    kept[ki] = hi[i];
                    ki += 1;
                }
            }
            counts.iter_mut().for_each(|c| *c = 0);
            let mut s = 0u64;
            for li in 0..nl {
                let pb = post_table[colex5([kept[0], kept[1], kept[2], kept[3], live[li]], binom)]
                    as usize;
                counts[pb] += 1;
                s += score[pb] as u64;
            }
            consider(&counts, s, nl as u64);
        }
    } else if k == 2 {
        for di in 0..5 {
            for dj in (di + 1)..5 {
                let mut kept = [0u8; 3];
                let mut ki = 0;
                for i in 0..5 {
                    if i != di && i != dj {
                        kept[ki] = hi[i];
                        ki += 1;
                    }
                }
                counts.iter_mut().for_each(|c| *c = 0);
                let mut s = 0u64;
                let mut total = 0u64;
                for li in 0..nl {
                    for lj in (li + 1)..nl {
                        let pb = post_table
                            [colex5([kept[0], kept[1], kept[2], live[li], live[lj]], binom)]
                            as usize;
                        counts[pb] += 1;
                        s += score[pb] as u64;
                        total += 1;
                    }
                }
                consider(&counts, s, total);
            }
        }
    } else {
        for ki0 in 0..5 {
            for ki1 in (ki0 + 1)..5 {
                let kept = [hi[ki0], hi[ki1]];
                counts.iter_mut().for_each(|c| *c = 0);
                let mut s = 0u64;
                let mut total = 0u64;
                for li in 0..nl {
                    for lj in (li + 1)..nl {
                        for lk in (lj + 1)..nl {
                            let pb = post_table
                                [colex5([kept[0], kept[1], live[li], live[lj], live[lk]], binom)]
                                as usize;
                            counts[pb] += 1;
                            s += score[pb] as u64;
                            total += 1;
                        }
                    }
                }
                consider(&counts, s, total);
            }
        }
    }
    dist.copy_from_slice(&best);
    dist
}

#[inline]
fn idx5(hand: &[Card; 5]) -> [u8; 5] {
    [
        hand[0].index(),
        hand[1].index(),
        hand[2].index(),
        hand[3].index(),
        hand[4].index(),
    ]
}

/// Enumerate every distinct strength value with its 5-card combination count,
/// sorted ascending by strength.
pub fn strength_classes(game: &dyn Game) -> Vec<(u32, u64)> {
    use std::collections::HashMap;
    let mut map: HashMap<u32, u64> = HashMap::with_capacity(8192);
    for a in 0..52u8 {
        for b in (a + 1)..52 {
            for c in (b + 1)..52 {
                for d in (c + 1)..52 {
                    for e in (d + 1)..52 {
                        let s = game.strength([
                            Card::from_index(a),
                            Card::from_index(b),
                            Card::from_index(c),
                            Card::from_index(d),
                            Card::from_index(e),
                        ]);
                        *map.entry(s).or_insert(0) += 1;
                    }
                }
            }
        }
    }
    let mut out: Vec<(u32, u64)> = map.into_iter().collect();
    out.sort_by_key(|(s, _)| *s);
    out
}
