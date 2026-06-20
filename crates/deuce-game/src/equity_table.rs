//! Post-draw showdown equity table, keyed by `(PostBucket, PostBucket)`.
//!
//! Computed **exactly** over the 7,462 rank-classes weighted by their combination
//! counts (≈56M class-pairs, deterministic, no Monte Carlo). Post-draw hands are
//! already made, so a showdown is a direct rank compare. Inter-hand card removal
//! is intentionally dropped for v1 (see ADR-0004); two hands of the *same* rank
//! class tie, otherwise the lower hand wins.
//!
//! Invariants (asserted in tests): `share[a][b] + share[b][a] == 1`, `share[a][a]
//! == 0.5`, and for any fixed opponent the share is non-increasing as the hero
//! bucket worsens.

use crate::abstraction::{post_bucket, PostBucket};
use deuce_eval::rank_classes;
use serde::{Deserialize, Serialize};

pub const NUM_POST: usize = PostBucket::ALL.len();

/// Equity share (win + tie/2) of a hero post-bucket vs a villain post-bucket.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct EquityTable {
    /// `share[hero][vill]` in `[0,1]`.
    pub share: Vec<Vec<f64>>,
}

impl EquityTable {
    /// Hero equity (win + tie/2) for hero post-bucket vs villain post-bucket.
    #[inline]
    pub fn share(&self, hero: PostBucket, vill: PostBucket) -> f64 {
        self.share[hero.index()][vill.index()]
    }

    /// Build the table by exact enumeration over rank-classes.
    pub fn build() -> EquityTable {
        let classes = rank_classes();
        let n = classes.len();
        let bucket: Vec<usize> = classes.iter().map(|(r, _)| post_bucket(*r).index()).collect();
        let weight: Vec<u128> = classes.iter().map(|(_, w)| *w as u128).collect();
        let code: Vec<u32> = classes.iter().map(|(r, _)| r.code()).collect();

        let mut win = [[0u128; NUM_POST]; NUM_POST];
        let mut tie = [[0u128; NUM_POST]; NUM_POST];
        let mut tot = [[0u128; NUM_POST]; NUM_POST];

        for i in 0..n {
            let (bi, wi, ci) = (bucket[i], weight[i], code[i]);
            for j in 0..n {
                let bj = bucket[j];
                let w = wi * weight[j];
                tot[bi][bj] += w;
                // smaller code = better (lower) hand wins
                if ci < code[j] {
                    win[bi][bj] += w;
                } else if ci == code[j] {
                    tie[bi][bj] += w;
                }
            }
        }

        let mut share = vec![vec![0.0f64; NUM_POST]; NUM_POST];
        for a in 0..NUM_POST {
            for b in 0..NUM_POST {
                let t = tot[a][b];
                share[a][b] = if t == 0 {
                    0.5
                } else {
                    (win[a][b] as f64 + tie[a][b] as f64 / 2.0) / t as f64
                };
            }
        }
        EquityTable { share }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn table() -> EquityTable {
        EquityTable::build()
    }

    #[test]
    fn antisymmetry_and_diagonal() {
        let t = table();
        for a in 0..NUM_POST {
            assert!((t.share[a][a] - 0.5).abs() < 1e-9, "diagonal {a} not 0.5");
            for b in 0..NUM_POST {
                let s = t.share[a][b] + t.share[b][a];
                assert!((s - 1.0).abs() < 1e-9, "antisymmetry failed at {a},{b}: {s}");
            }
        }
    }

    #[test]
    fn wheel_dominates_everything() {
        let t = table();
        let w = PostBucket::Wheel;
        for &b in &PostBucket::ALL {
            if b == w {
                continue;
            }
            assert!(t.share(w, b) > 0.999, "wheel should crush {:?}", b);
        }
    }

    #[test]
    fn monotone_in_hero_bucket() {
        // For any fixed villain, a better hero bucket has >= equity.
        let t = table();
        for vj in 0..NUM_POST {
            for hi in 1..NUM_POST {
                let better = t.share[hi - 1][vj];
                let worse = t.share[hi][vj];
                assert!(
                    better >= worse - 1e-9,
                    "non-monotone: bucket {} ({}) < bucket {} vs vill {}",
                    hi - 1,
                    better,
                    hi,
                    vj
                );
            }
        }
    }

    #[test]
    fn busted_loses_to_made_lows() {
        let t = table();
        // a busted hand should be a big underdog vs any genuine low
        assert!(t.share(PostBucket::WorseOrBusted, PostBucket::Nine) < 0.05);
        assert!(t.share(PostBucket::Paired, PostBucket::Ten) < 0.1);
    }
}
