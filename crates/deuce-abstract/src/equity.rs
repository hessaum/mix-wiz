//! Showdown equity after the draw.
//!
//! Given each player's exact five-card holding, advance every player's draw with
//! the deterministic [`recommended_draw`] policy, then estimate showdown equity by
//! Monte Carlo over the shared remaining deck. Ties split the pot equally.
//!
//! A tiny SplitMix64 PRNG keeps the core dependency-free and fully reproducible:
//! the same `(hands, samples, seed)` always yields the same result.

use crate::draw::{default_benchmark, live_deck, recommended_draw};
use deuce_eval::{eval5, Card, LowballRank};

/// Deterministic SplitMix64 PRNG (reproducible Monte Carlo, no external deps).
#[derive(Clone)]
pub struct SplitMix64(u64);

impl SplitMix64 {
    pub fn new(seed: u64) -> Self {
        SplitMix64(seed)
    }
    #[inline]
    pub fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    /// Uniform integer in `0..n` (n > 0).
    #[inline]
    pub fn below(&mut self, n: usize) -> usize {
        (self.next_u64() % n as u64) as usize
    }
}

/// Two-player equity result. `win + tie + lose == 1.0` (within rounding).
#[derive(Clone, Copy, Debug)]
pub struct Equity {
    pub win: f64,
    pub tie: f64,
    pub lose: f64,
    pub samples: u64,
}

impl Equity {
    /// Equity share counting half a tie (the usual single-number metric).
    pub fn share(&self) -> f64 {
        self.win + self.tie / 2.0
    }
}

struct DrawPlan {
    kept: Vec<Card>,
    num_draw: usize,
}

fn plan(holding: [Card; 5], dead: &[Card], benchmark: LowballRank) -> DrawPlan {
    let d = recommended_draw(holding, dead, benchmark, 5);
    let kept: Vec<Card> = holding
        .iter()
        .copied()
        .filter(|c| !d.discards.contains(c))
        .collect();
    DrawPlan {
        kept,
        num_draw: d.num_drawn as usize,
    }
}

/// Draw `take` distinct cards from `deck` via a partial Fisher-Yates using `rng`,
/// returning the drawn cards. `scratch` is a reusable buffer (cleared internally).
fn draw_cards(deck: &[Card], take: usize, rng: &mut SplitMix64, scratch: &mut Vec<Card>) {
    scratch.clear();
    scratch.extend_from_slice(deck);
    let n = scratch.len();
    for i in 0..take {
        let j = i + rng.below(n - i);
        scratch.swap(i, j);
    }
    scratch.truncate(take);
}

/// Estimate heads-up showdown equity for `a` vs `b` after both draw optimally.
pub fn equity_after_draw(a: [Card; 5], b: [Card; 5], samples: usize, seed: u64) -> Equity {
    let benchmark = default_benchmark();
    let mut dead = a.to_vec();
    dead.extend_from_slice(&b);
    let pa = plan(a, &dead, benchmark);
    let pb = plan(b, &dead, benchmark);
    let live = live_deck(&dead);

    let mut rng = SplitMix64::new(seed ^ 0xD1CE_2752_DEAD_BEEF);
    let mut scratch = Vec::with_capacity(live.len());
    let total = pa.num_draw + pb.num_draw;

    let mut win = 0u64;
    let mut tie = 0u64;
    let mut lose = 0u64;

    let mut fa = [Card::from_index(0); 5];
    let mut fb = [Card::from_index(0); 5];

    for _ in 0..samples {
        draw_cards(&live, total, &mut rng, &mut scratch);
        build_final(&pa.kept, &scratch[..pa.num_draw], &mut fa);
        build_final(&pb.kept, &scratch[pa.num_draw..total], &mut fb);
        let ra = eval5(fa);
        let rb = eval5(fb);
        if ra.beats(rb) {
            win += 1;
        } else if rb.beats(ra) {
            lose += 1;
        } else {
            tie += 1;
        }
    }

    let s = samples.max(1) as f64;
    Equity {
        win: win as f64 / s,
        tie: tie as f64 / s,
        lose: lose as f64 / s,
        samples: samples as u64,
    }
}

fn build_final(kept: &[Card], drawn: &[Card], out: &mut [Card; 5]) {
    for (i, &c) in kept.iter().enumerate() {
        out[i] = c;
    }
    for (j, &c) in drawn.iter().enumerate() {
        out[kept.len() + j] = c;
    }
}

/// Estimate each player's equity share in an N-way all-in (everyone draws then
/// goes to showdown). Returns one share per player; shares sum to ~1.0. Ties at
/// showdown split equally among the tied best hands.
pub fn equity_multiway(hands: &[[Card; 5]], samples: usize, seed: u64) -> Vec<f64> {
    let benchmark = default_benchmark();
    let n = hands.len();
    assert!(n >= 2, "need at least two hands");

    let mut dead: Vec<Card> = Vec::with_capacity(n * 5);
    for h in hands {
        dead.extend_from_slice(h);
    }
    let plans: Vec<DrawPlan> = hands.iter().map(|&h| plan(h, &dead, benchmark)).collect();
    let live = live_deck(&dead);
    let total: usize = plans.iter().map(|p| p.num_draw).sum();

    let mut rng = SplitMix64::new(seed ^ 0x9E37_79B1_5EED_F00D);
    let mut scratch = Vec::with_capacity(live.len());
    let mut shares = vec![0.0f64; n];
    let mut finals = vec![[Card::from_index(0); 5]; n];

    for _ in 0..samples {
        draw_cards(&live, total, &mut rng, &mut scratch);
        let mut off = 0;
        for (i, p) in plans.iter().enumerate() {
            build_final(&p.kept, &scratch[off..off + p.num_draw], &mut finals[i]);
            off += p.num_draw;
        }
        // Best (lowest) hand wins; ties split.
        let mut best = eval5(finals[0]);
        for f in finals.iter().skip(1) {
            let r = eval5(*f);
            if r.beats(best) {
                best = r;
            }
        }
        let winners: Vec<usize> = (0..n).filter(|&i| eval5(finals[i]) == best).collect();
        let frac = 1.0 / winners.len() as f64;
        for &w in &winners {
            shares[w] += frac;
        }
    }

    let s = samples.max(1) as f64;
    shares.iter_mut().for_each(|x| *x /= s);
    shares
}

#[cfg(test)]
mod tests {
    use super::*;
    use deuce_eval::parse_cards;

    fn hand(s: &str) -> [Card; 5] {
        let v = parse_cards(s).unwrap();
        [v[0], v[1], v[2], v[3], v[4]]
    }

    #[test]
    fn prng_is_deterministic() {
        let mut a = SplitMix64::new(42);
        let mut b = SplitMix64::new(42);
        for _ in 0..1000 {
            assert_eq!(a.next_u64(), b.next_u64());
        }
    }

    #[test]
    fn equity_is_reproducible() {
        let a = hand("7s 5d 4c 3h 2s");
        let b = hand("Ks Qd Jc 9h 8s");
        let e1 = equity_after_draw(a, b, 5000, 7);
        let e2 = equity_after_draw(a, b, 5000, 7);
        assert_eq!(e1.win, e2.win);
        assert_eq!(e1.tie, e2.tie);
    }

    #[test]
    fn pat_wheel_crushes_a_trash_draw() {
        // The made nuts vs a hand that must draw three: nuts should win heavily.
        let nuts = hand("7s 5d 4c 3h 2s");
        let trash = hand("Ks Qd Jc Th 8s"); // K-high junk, draws several
        let e = equity_after_draw(nuts, trash, 20_000, 1);
        assert!(e.share() > 0.85, "nuts share was {}", e.share());
    }

    #[test]
    fn equity_is_symmetric() {
        let a = hand("8s 6d 5c 4h 2s");
        let b = hand("9s 7d 5c 3h 2s");
        let eab = equity_after_draw(a, b, 40_000, 123);
        let eba = equity_after_draw(b, a, 40_000, 123);
        // win/lose roles swap; shares should sum to ~1.
        assert!((eab.share() + eba.share() - 1.0).abs() < 0.02);
    }

    #[test]
    fn multiway_shares_sum_to_one() {
        let hands = [
            hand("7s 5d 4c 3h 2s"),
            hand("9s 7d 5c 3h 2c"),
            hand("Ks Qd Jc Th 8s"),
        ];
        let shares = equity_multiway(&hands, 10_000, 99);
        let sum: f64 = shares.iter().sum();
        assert!((sum - 1.0).abs() < 1e-9, "sum was {sum}");
        // The made wheel should have the largest share.
        assert!(shares[0] > shares[1] && shares[0] > shares[2]);
    }
}
