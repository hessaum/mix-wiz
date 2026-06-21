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

    /// For `hand`, the post-bucket distribution of the **best** discard of size
    /// `k` (the discard maximizing this game's objective), enumerated exactly over
    /// all completions. `k == 0` is a point mass at the made hand's post-bucket.
    fn best_draw_post_dist(&self, hand: [Card; 5], k: usize) -> Vec<f64>;

    /// Build the post-bucket showdown equity table. Default: a single-winner table
    /// from [`strength`](Self::strength). Split-pot games (Badeucy/Badacey) override
    /// this to average two independent single-winner tables (low + badugi).
    fn build_equity(&self) -> Vec<Vec<f64>> {
        single_winner_equity(self.num_post(), |h| self.strength(h), |h| self.post_bucket(h))
    }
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

/// Build the full stack-independent [`CardModel`] for a game: pre-bucket priors,
/// the draw transition matrix, and the equity table. This is the one-time
/// (expensive) per-game precompute; cache the result to disk.
pub fn build_card_model(game: &dyn Game) -> CardModel {
    let num_pre = game.num_pre();
    let num_post = game.num_post();
    let num_actions = DrawAction::ALL.len();
    let hands = crate::all_hands();

    // Per-chunk accumulation: post-bucket mass per (pre, action) and pre counts.
    struct Acc {
        mass: Vec<Vec<Vec<f64>>>, // [pre][action][post]
        n: Vec<u64>,
    }
    let zero = || Acc {
        mass: vec![vec![vec![0.0; num_post]; num_actions]; num_pre],
        n: vec![0u64; num_pre],
    };

    let partials: Vec<Acc> = hands
        .par_chunks(20_000)
        .map(|chunk| {
            let mut acc = zero();
            for &hand in chunk {
                let p = game.pre_bucket(hand);
                acc.n[p] += 1;
                for (ai, action) in DrawAction::ALL.iter().enumerate() {
                    let dist = game.best_draw_post_dist(hand, action.num_discard());
                    for k in 0..num_post {
                        acc.mass[p][ai][k] += dist[k];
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

    CardModel {
        pre_prior,
        transition: TransitionMatrix { t },
        equity: EquityTable {
            share: game.build_equity(),
        },
        abstraction_version: ABSTRACTION_VERSION,
    }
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
