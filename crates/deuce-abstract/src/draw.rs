//! Exact draw-outcome analysis and a deterministic recommended-draw policy.
//!
//! In 2-7 Single Draw a player discards 0..=5 cards once and receives random
//! replacements from the unseen deck. This module enumerates **all** completions
//! exactly (no sampling) to produce outcome statistics, and a `recommended_draw`
//! policy that picks the discard maximizing the probability of finishing with a
//! hand at least as good as a configurable benchmark.
//!
//! The policy is a deliberate abstraction: it turns the strategically-minor draw
//! decision into a deterministic one so the CFR solver can focus branching on the
//! betting tree. The genuine strategic content (open / 3-bet / call frequencies)
//! comes from the solve over the betting tree, not from this heuristic.

use deuce_eval::{eval5, Card, Category, LowballRank};

/// Aggregate statistics over every completion of a particular draw.
#[derive(Clone, Copy, Debug, Default)]
pub struct DrawStats {
    /// Number of completions enumerated (`1` for a pat hand).
    pub completions: u64,
    /// Completions that strictly beat the benchmark hand.
    pub beats_benchmark: u64,
    /// Completions finishing as a 7-low or better.
    pub seven_or_better: u64,
    /// Completions finishing as an 8-low or better.
    pub eight_or_better: u64,
    /// Completions finishing as a 9-low or better.
    pub nine_or_better: u64,
    /// Completions finishing as a made no-pair low (any high card).
    pub made_low: u64,
    /// Sum of resulting rank codes (lower is better); for the mean.
    sum_code: u128,
}

impl DrawStats {
    pub fn p_beat_benchmark(&self) -> f64 {
        self.ratio(self.beats_benchmark)
    }
    pub fn p_seven_or_better(&self) -> f64 {
        self.ratio(self.seven_or_better)
    }
    pub fn p_eight_or_better(&self) -> f64 {
        self.ratio(self.eight_or_better)
    }
    pub fn p_nine_or_better(&self) -> f64 {
        self.ratio(self.nine_or_better)
    }
    pub fn p_made_low(&self) -> f64 {
        self.ratio(self.made_low)
    }
    pub fn mean_code(&self) -> f64 {
        if self.completions == 0 {
            return f64::INFINITY;
        }
        self.sum_code as f64 / self.completions as f64
    }
    fn ratio(&self, n: u64) -> f64 {
        if self.completions == 0 {
            0.0
        } else {
            n as f64 / self.completions as f64
        }
    }
}

/// `true` if `rank` is a made no-pair low with high card `<= x`.
#[inline]
pub fn is_x_low_or_better(rank: LowballRank, x: u8) -> bool {
    rank.category() == Category::HighCard && rank.tiebreaks()[0] <= x
}

/// The live deck: every card not present in `dead`.
pub fn live_deck(dead: &[Card]) -> Vec<Card> {
    let mut used = [false; 52];
    for c in dead {
        used[c.index() as usize] = true;
    }
    (0..52u8)
        .filter(|&i| !used[i as usize])
        .map(Card::from_index)
        .collect()
}

/// Enumerate every `k`-combination of `items`, calling `f` with each.
pub(crate) fn for_each_combo<T: Copy>(items: &[T], k: usize, mut f: impl FnMut(&[T])) {
    let n = items.len();
    if k > n {
        return;
    }
    let mut idx: Vec<usize> = (0..k).collect();
    let mut buf: Vec<T> = idx.iter().map(|&i| items[i]).collect();
    loop {
        f(&buf);
        if k == 0 {
            return;
        }
        // advance the combination indices
        let mut i = k;
        loop {
            if i == 0 {
                return;
            }
            i -= 1;
            if idx[i] != i + n - k {
                break;
            }
        }
        idx[i] += 1;
        buf[i] = items[idx[i]];
        for j in (i + 1)..k {
            idx[j] = idx[j - 1] + 1;
            buf[j] = items[idx[j]];
        }
    }
}

/// Compute exact outcome statistics for keeping `kept` and drawing
/// `5 - kept.len()` cards, given the `dead` cards (which must include `kept`).
///
/// # Panics
/// Panics if `kept.len() > 5` or `dead` does not contain all of `kept`.
pub fn draw_distribution(kept: &[Card], dead: &[Card], benchmark: LowballRank) -> DrawStats {
    assert!(kept.len() <= 5, "cannot keep more than 5 cards");
    let num_draw = 5 - kept.len();
    let live = live_deck(dead);

    let mut stats = DrawStats::default();
    let mut accumulate = |final5: [Card; 5]| {
        let r = eval5(final5);
        stats.completions += 1;
        stats.sum_code += r.code() as u128;
        if r.beats(benchmark) {
            stats.beats_benchmark += 1;
        }
        if r.category() == Category::HighCard {
            stats.made_low += 1;
            let hi = r.tiebreaks()[0];
            if hi <= 9 {
                stats.nine_or_better += 1;
            }
            if hi <= 8 {
                stats.eight_or_better += 1;
            }
            if hi <= 7 {
                stats.seven_or_better += 1;
            }
        }
    };

    if num_draw == 0 {
        let mut final5 = [Card::from_index(0); 5];
        final5.copy_from_slice(kept);
        accumulate(final5);
        return stats;
    }

    let mut final5 = [Card::from_index(0); 5];
    for (i, &c) in kept.iter().enumerate() {
        final5[i] = c;
    }
    for_each_combo(&live, num_draw, |draw| {
        for (j, &c) in draw.iter().enumerate() {
            final5[kept.len() + j] = c;
        }
        accumulate(final5);
    });
    stats
}

/// A chosen draw: which cards to discard, how many to draw, and the resulting
/// outcome statistics.
#[derive(Clone, Debug)]
pub struct DrawDecision {
    pub discards: Vec<Card>,
    pub num_drawn: u8,
    pub stats: DrawStats,
}

/// The default benchmark hand used by the recommended-draw policy: a representative
/// no-pair nine-low (`9-7-5-4-2`). A draw is preferred over standing pat when it
/// more often beats this reference, which reproduces expert pat/break thresholds:
/// any made 8-or-better stands pat, smooth nines stand, rough nines and tens break.
///
/// Note this must be a genuine no-pair low, *not* a smooth run like `9-8-7-6-5`,
/// which would be a straight (and a straight is a bad hand that any low beats).
pub fn default_benchmark() -> LowballRank {
    eval5([
        Card::new(9, 0),
        Card::new(7, 1),
        Card::new(5, 2),
        Card::new(4, 3),
        Card::new(2, 0),
    ])
}

/// Choose the EV-maximizing draw for `holding`, trying every discard of size
/// `0..=max_discards`. Ties are broken toward fewer cards drawn (lower variance),
/// then toward a lower mean resulting rank.
///
/// `dead` are cards known to be unavailable (must include `holding`).
pub fn recommended_draw(
    holding: [Card; 5],
    dead: &[Card],
    benchmark: LowballRank,
    max_discards: u8,
) -> DrawDecision {
    let max_discards = max_discards.min(5);
    let mut best: Option<DrawDecision> = None;

    for k in 0..=max_discards as usize {
        for_each_combo(&holding, k, |discard| {
            let kept: Vec<Card> = holding
                .iter()
                .copied()
                .filter(|c| !discard.contains(c))
                .collect();
            let stats = draw_distribution(&kept, dead, benchmark);
            let candidate = DrawDecision {
                discards: discard.to_vec(),
                num_drawn: k as u8,
                stats,
            };
            best = Some(match best.take() {
                None => candidate,
                Some(cur) => {
                    if better_draw(&candidate, &cur) {
                        candidate
                    } else {
                        cur
                    }
                }
            });
        });
    }
    best.expect("at least the pat option is always evaluated")
}

/// Ordering for draw candidates: higher beat-benchmark probability wins; ties go
/// to fewer cards drawn, then to the lower mean resulting rank code.
fn better_draw(a: &DrawDecision, b: &DrawDecision) -> bool {
    let pa = a.stats.p_beat_benchmark();
    let pb = b.stats.p_beat_benchmark();
    if (pa - pb).abs() > 1e-12 {
        return pa > pb;
    }
    if a.num_drawn != b.num_drawn {
        return a.num_drawn < b.num_drawn;
    }
    a.stats.mean_code() < b.stats.mean_code()
}

#[cfg(test)]
mod tests {
    use super::*;
    use deuce_eval::parse_cards;

    fn hand(s: &str) -> [Card; 5] {
        let v = parse_cards(s).unwrap();
        [v[0], v[1], v[2], v[3], v[4]]
    }

    fn rec(s: &str) -> DrawDecision {
        let h = hand(s);
        recommended_draw(h, &h, default_benchmark(), 5)
    }

    #[test]
    fn pat_nuts_stands_pat() {
        let d = rec("7s 5d 4c 3h 2s");
        assert_eq!(d.num_drawn, 0, "the wheel must stand pat");
    }

    #[test]
    fn pat_eight_stands_pat() {
        let d = rec("8s 6d 4c 3h 2s");
        assert_eq!(d.num_drawn, 0, "a smooth pat 8 should stand pat");
    }

    #[test]
    fn rough_made_high_hand_breaks_to_draw() {
        // A made jack-high "low" should break and draw rather than stand pat.
        let d = rec("Js 9d 6c 4h 2s");
        assert!(d.num_drawn >= 1, "a pat jack should break to a draw");
    }

    #[test]
    fn draws_one_to_the_wheel_discarding_the_odd_card() {
        // Holding 2-3-4-5 plus an ace: discard the ace, draw one to the nuts.
        let d = rec("As 5d 4c 3h 2s");
        assert_eq!(d.num_drawn, 1);
        assert_eq!(d.discards.len(), 1);
        assert_eq!(d.discards[0].rank(), 14, "should pitch the ace");
    }

    #[test]
    fn breaks_a_made_straight_to_draw() {
        // 2-3-4-5-6 is a (bad) straight; it is a premium one-card draw to the wheel.
        let d = rec("2s 3d 4c 5h 6s");
        assert_eq!(d.num_drawn, 1);
        assert_eq!(d.discards[0].rank(), 6, "discard the 6, keep 2-3-4-5");
    }

    #[test]
    fn breaks_a_pair_keeping_the_low_base() {
        // Pair of deuces with 3-4-5: pitch a deuce, draw one to the wheel.
        let d = rec("2s 2d 3c 4h 5s");
        assert_eq!(d.num_drawn, 1);
        assert_eq!(d.discards[0].rank(), 2, "discard a deuce");
    }

    #[test]
    fn draw_distribution_pat_is_single_completion() {
        let h = hand("7s 5d 4c 3h 2s");
        let stats = draw_distribution(&h, &h, default_benchmark());
        assert_eq!(stats.completions, 1);
        assert_eq!(stats.seven_or_better, 1);
        assert_eq!(stats.p_beat_benchmark(), 1.0);
    }

    #[test]
    fn one_card_draw_to_wheel_has_correct_completion_count() {
        // Keep 2-3-4-5, draw 1 from 47 unseen cards.
        let kept = parse_cards("2s 3d 4c 5h").unwrap();
        let dead = parse_cards("2s 3d 4c 5h 9c").unwrap(); // odd discard is dead too
        let stats = draw_distribution(&kept, &dead, default_benchmark());
        assert_eq!(stats.completions, 47); // 52 - 5 dead = 47 live
        // exactly the four 7s complete 2-3-4-5 to the wheel (a 6 makes a straight).
        assert_eq!(stats.seven_or_better, 4);
    }
}
