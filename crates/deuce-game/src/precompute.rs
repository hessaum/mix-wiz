//! One-time card-model precomputes: pre-bucket priors and the draw transition
//! matrix. Both enumerate all 2,598,960 hands and are **stack/format independent**,
//! so they are built once and reused across every solve.
//!
//! Parallelized with rayon over fixed-size chunks, then reduced in **fixed chunk
//! order** with sequential float addition so the result is bit-for-bit
//! deterministic regardless of thread scheduling.

use crate::abstraction::{classify_refined, post_bucket, post_bucket_of, PreBucket};
use crate::equity_table::{EquityTable, NUM_POST};
use deuce_abstract::default_benchmark;
use std::path::Path;
use deuce_eval::{eval5, Card};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};

pub const NUM_PRE: usize = PreBucket::ALL.len();
pub const NUM_DRAW_ACTIONS: usize = 4;

/// A draw decision: how many cards to discard (0..=3).
#[derive(Clone, Copy, PartialEq, Eq, Debug, Hash, Serialize, Deserialize)]
pub enum DrawAction {
    Pat,
    Draw1,
    Draw2,
    Draw3,
}

impl DrawAction {
    pub const ALL: [DrawAction; NUM_DRAW_ACTIONS] = [
        DrawAction::Pat,
        DrawAction::Draw1,
        DrawAction::Draw2,
        DrawAction::Draw3,
    ];

    pub fn num_discard(self) -> usize {
        match self {
            DrawAction::Pat => 0,
            DrawAction::Draw1 => 1,
            DrawAction::Draw2 => 2,
            DrawAction::Draw3 => 3,
        }
    }

    pub fn index(self) -> usize {
        self as usize
    }

    pub fn label(self) -> &'static str {
        match self {
            DrawAction::Pat => "pat",
            DrawAction::Draw1 => "draw 1",
            DrawAction::Draw2 => "draw 2",
            DrawAction::Draw3 => "draw 3",
        }
    }

    pub fn slug(self) -> &'static str {
        match self {
            DrawAction::Pat => "pat",
            DrawAction::Draw1 => "draw1",
            DrawAction::Draw2 => "draw2",
            DrawAction::Draw3 => "draw3",
        }
    }
}

/// Generate all C(52,5) hands once, in lexicographic index order.
pub fn all_hands() -> Vec<[Card; 5]> {
    let mut out = Vec::with_capacity(2_598_960);
    for a in 0..52u8 {
        for b in (a + 1)..52 {
            for c in (b + 1)..52 {
                for d in (c + 1)..52 {
                    for e in (d + 1)..52 {
                        out.push([
                            Card::from_index(a),
                            Card::from_index(b),
                            Card::from_index(c),
                            Card::from_index(d),
                            Card::from_index(e),
                        ]);
                    }
                }
            }
        }
    }
    out
}

/// Accumulator for one chunk of hands.
#[derive(Clone)]
struct Acc {
    /// post-bucket mass per (pre-bucket, draw-action).
    mass: [[[f64; NUM_POST]; NUM_DRAW_ACTIONS]; NUM_PRE],
    /// number of hands counted per pre-bucket.
    n: [u64; NUM_PRE],
}

impl Acc {
    fn zero() -> Acc {
        Acc {
            mass: [[[0.0; NUM_POST]; NUM_DRAW_ACTIONS]; NUM_PRE],
            n: [0; NUM_PRE],
        }
    }

    fn add(&mut self, other: &Acc) {
        for p in 0..NUM_PRE {
            self.n[p] += other.n[p];
            for a in 0..NUM_DRAW_ACTIONS {
                for k in 0..NUM_POST {
                    self.mass[p][a][k] += other.mass[p][a][k];
                }
            }
        }
    }
}

/// For a hand and a chosen number of discards, return the normalized post-bucket
/// distribution achieved by discarding the *best* `k` cards (max P(beat benchmark)),
/// enumerating all completions exactly. `Pat` (k=0) is a point mass.
fn best_draw_distribution(hand: [Card; 5], k: usize) -> [f64; NUM_POST] {
    if k == 0 {
        let mut dist = [0.0f64; NUM_POST];
        dist[post_bucket_of(hand).index()] = 1.0;
        return dist;
    }

    let benchmark = default_benchmark();
    // Live deck (always exactly 47 cards: 52 minus the 5-card hand), no alloc.
    let mut used = [false; 52];
    for c in &hand {
        used[c.index() as usize] = true;
    }
    let mut live = [Card::from_index(0); 47];
    let mut nl = 0usize;
    for i in 0..52u8 {
        if !used[i as usize] {
            live[nl] = Card::from_index(i);
            nl += 1;
        }
    }
    debug_assert_eq!(nl, 47);

    let mut best_pbeat = -1.0f64;
    let mut best_dist = [0.0f64; NUM_POST];

    let mut consider = |counts: &[u64; NUM_POST], beats: u64, total: u64| {
        let pbeat = beats as f64 / total as f64;
        if pbeat > best_pbeat {
            best_pbeat = pbeat;
            let t = total as f64;
            for b in 0..NUM_POST {
                best_dist[b] = counts[b] as f64 / t;
            }
        }
    };

    if k == 1 {
        for di in 0..5 {
            // kept = hand without index di
            let mut kept = [Card::from_index(0); 4];
            let mut ki = 0;
            for (i, &c) in hand.iter().enumerate() {
                if i != di {
                    kept[ki] = c;
                    ki += 1;
                }
            }
            let mut counts = [0u64; NUM_POST];
            let mut beats = 0u64;
            for li in 0..47 {
                let r = eval5([kept[0], kept[1], kept[2], kept[3], live[li]]);
                counts[post_bucket(r).index()] += 1;
                if r.beats(benchmark) {
                    beats += 1;
                }
            }
            consider(&counts, beats, 47);
        }
    } else if k == 2 {
        for di in 0..5 {
            for dj in (di + 1)..5 {
                // kept = the other three cards
                let mut kept = [Card::from_index(0); 3];
                let mut ki = 0;
                for (i, &c) in hand.iter().enumerate() {
                    if i != di && i != dj {
                        kept[ki] = c;
                        ki += 1;
                    }
                }
                let mut counts = [0u64; NUM_POST];
                let mut beats = 0u64;
                let mut total = 0u64;
                for li in 0..47 {
                    for lj in (li + 1)..47 {
                        let r = eval5([kept[0], kept[1], kept[2], live[li], live[lj]]);
                        counts[post_bucket(r).index()] += 1;
                        if r.beats(benchmark) {
                            beats += 1;
                        }
                        total += 1;
                    }
                }
                consider(&counts, beats, total);
            }
        }
    } else {
        debug_assert_eq!(k, 3);
        // keep 2 cards, draw 3: try every keep-pair (= discard the other 3).
        for ki0 in 0..5 {
            for ki1 in (ki0 + 1)..5 {
                let kept = [hand[ki0], hand[ki1]];
                let mut counts = [0u64; NUM_POST];
                let mut beats = 0u64;
                let mut total = 0u64;
                for li in 0..47 {
                    for lj in (li + 1)..47 {
                        for lk in (lj + 1)..47 {
                            let r = eval5([kept[0], kept[1], live[li], live[lj], live[lk]]);
                            counts[post_bucket(r).index()] += 1;
                            if r.beats(benchmark) {
                                beats += 1;
                            }
                            total += 1;
                        }
                    }
                }
                consider(&counts, beats, total);
            }
        }
    }

    debug_assert!(
        (best_dist.iter().sum::<f64>() - 1.0).abs() < 1e-9,
        "transition row must sum to 1"
    );
    best_dist
}

fn process_chunk(hands: &[[Card; 5]]) -> Acc {
    let mut acc = Acc::zero();
    for &hand in hands {
        let p = classify_refined(hand).index();
        acc.n[p] += 1;
        for (ai, action) in DrawAction::ALL.iter().enumerate() {
            let dist = best_draw_distribution(hand, action.num_discard());
            for k in 0..NUM_POST {
                acc.mass[p][ai][k] += dist[k];
            }
        }
    }
    acc
}

/// Draw transition matrix: `T[pre][action]` is a distribution over post-buckets.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TransitionMatrix {
    /// `t[pre_index][action_index][post_index]`, each `[.. ; NUM_POST]` sums to 1.
    pub t: Vec<Vec<Vec<f64>>>,
}

impl TransitionMatrix {
    #[inline]
    pub fn row(&self, pre: PreBucket, action: DrawAction) -> &[f64] {
        &self.t[pre.index()][action.index()]
    }
}

/// The full stack-independent card model: pre-bucket priors, transition matrix,
/// and the equity table. Built once, cached, reused across all solves.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CardModel {
    /// prior probability of each pre-bucket (sums to 1).
    pub pre_prior: Vec<f64>,
    pub transition: TransitionMatrix,
    pub equity: EquityTable,
    /// abstraction version stamped into output for reproducibility.
    pub abstraction_version: u32,
    /// Redraw transition keyed by POST-bucket (`t[post][action][post']`), used by
    /// triple-draw rounds 2 & 3 (drawing again from an already-drawn hand). Absent
    /// in single-draw models (only the generic builder populates it).
    #[serde(default)]
    pub transition_post: Option<TransitionMatrix>,
    /// HU draw-model refinement: each solve bucket is a (coarse pre-bucket, the
    /// draw count its holdings myopically favor) pair, so holdings that want
    /// different draws are solved separately. `fine_pre[s]` maps a solve bucket
    /// back to its display pre-bucket; `fine_draw[s]` is the favored draw (0..=3).
    /// Absent (None) => solve buckets are 1:1 with pre-buckets (legacy).
    #[serde(default)]
    pub fine_pre: Option<Vec<usize>>,
    #[serde(default)]
    pub fine_draw: Option<Vec<usize>>,
}

pub const ABSTRACTION_VERSION: u32 = 2; // v2 adds the Draw3 action

impl CardModel {
    /// Build the entire card model from scratch (deterministic).
    pub fn build() -> CardModel {
        let hands = all_hands();
        // Fixed chunking -> deterministic reduction order.
        let chunk_size = 20_000;
        let partials: Vec<Acc> = hands
            .par_chunks(chunk_size)
            .map(process_chunk)
            .collect();

        let mut total = Acc::zero();
        for p in &partials {
            total.add(p); // sequential, fixed chunk order
        }

        let grand_n: u64 = total.n.iter().sum();
        let pre_prior: Vec<f64> = total
            .n
            .iter()
            .map(|&n| n as f64 / grand_n as f64)
            .collect();

        let mut t = vec![vec![vec![0.0f64; NUM_POST]; NUM_DRAW_ACTIONS]; NUM_PRE];
        for p in 0..NUM_PRE {
            let np = total.n[p].max(1) as f64;
            for a in 0..NUM_DRAW_ACTIONS {
                for k in 0..NUM_POST {
                    t[p][a][k] = total.mass[p][a][k] / np;
                }
            }
        }

        CardModel {
            pre_prior,
            transition: TransitionMatrix { t },
            equity: EquityTable::build(),
            abstraction_version: ABSTRACTION_VERSION,
            transition_post: None, // single-draw dedicated path doesn't need it
            fine_pre: None,
            fine_draw: None,
        }
    }

    /// Serialize the (small) model to JSON.
    pub fn save(&self, path: impl AsRef<Path>) -> std::io::Result<()> {
        let json = serde_json::to_string(self).expect("serialize CardModel");
        std::fs::write(path, json)
    }

    /// Load a model from JSON, returning `None` if absent or the abstraction
    /// version does not match the current code.
    pub fn load(path: impl AsRef<Path>) -> Option<CardModel> {
        let data = std::fs::read_to_string(path).ok()?;
        let model: CardModel = serde_json::from_str(&data).ok()?;
        if model.abstraction_version == ABSTRACTION_VERSION {
            Some(model)
        } else {
            None
        }
    }

    /// Load the cached model if present and current; otherwise build it (the slow
    /// 2.6M-hand precompute) and cache it for next time.
    pub fn load_or_build(path: impl AsRef<Path>) -> CardModel {
        let path = path.as_ref();
        if let Some(m) = CardModel::load(path) {
            return m;
        }
        let m = CardModel::build();
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let _ = m.save(path);
        m
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_hands_count() {
        assert_eq!(all_hands().len(), 2_598_960);
    }

    #[test]
    fn pat_is_point_mass_at_made_strength() {
        let nuts = {
            let v = deuce_eval::parse_cards("7s 5d 4c 3h 2s").unwrap();
            [v[0], v[1], v[2], v[3], v[4]]
        };
        let d = best_draw_distribution(nuts, 0);
        assert_eq!(d[crate::PostBucket::Wheel.index()], 1.0);
    }

    #[test]
    fn draw_one_to_wheel_makes_low_often() {
        // 2-3-4-5 + ace: drawing one should make a made low most of the time.
        let h = {
            let v = deuce_eval::parse_cards("As 5d 4c 3h 2s").unwrap();
            [v[0], v[1], v[2], v[3], v[4]]
        };
        let d = best_draw_distribution(h, 1);
        let busted = d[crate::PostBucket::WorseOrBusted.index()]
            + d[crate::PostBucket::Paired.index()];
        assert!(busted < 0.5, "should mostly make a low, busted={busted}");
        assert!((d.iter().sum::<f64>() - 1.0).abs() < 1e-9);
    }
}
