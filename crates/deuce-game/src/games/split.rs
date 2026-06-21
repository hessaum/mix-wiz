//! Split-pot single-draw games: **Badeucy** (2-7 low + badugi) and **Badacey**
//! (A-5 low + badugi). Half the pot goes to the best lowball hand, half to the
//! best badugi.
//!
//! Key simplification that makes these tractable: heads-up split-pot equity
//! **factorizes**. The pot share of hero vs villain is
//! `0.5 * low_share(hero_low, vill_low) + 0.5 * badugi_share(hero_bad, vill_bad)`,
//! because the two halves are judged independently. So the post-bucket is the 2D
//! pair `(low_bin, badugi_bin)` and the equity table is the average of two
//! independent single-winner tables — each computed by the existing machinery.

use crate::game::{single_winner_equity, Game};
use deuce_eval::{a5_low_strength, badugi_strength, deuce_low_strength, eval5, Card, Category};

#[derive(Clone, Copy, PartialEq)]
pub enum LowKind {
    Deuce, // 2-7 (Badeucy)
    Ace,   // A-5 (Badacey)
}

pub const LOW_BINS: usize = 5;
pub const BADUGI_BINS: usize = 4;
pub const NUM_POST: usize = LOW_BINS * BADUGI_BINS; // 20
pub const NUM_PRE: usize = 12; // low_tier(4) x badugi_tier(3)

#[inline]
fn low_strength(kind: LowKind, hand: [Card; 5]) -> u32 {
    match kind {
        LowKind::Deuce => deuce_low_strength(hand),
        LowKind::Ace => a5_low_strength(hand),
    }
}

/// Low-half bin (0 best .. 4 worst).
fn low_bin(kind: LowKind, hand: [Card; 5]) -> usize {
    match kind {
        LowKind::Deuce => {
            let r = eval5(hand);
            if r.category() == Category::HighCard {
                match r.tiebreaks()[0] {
                    2..=7 => 0,
                    8 => 1,
                    9 => 2,
                    10 => 3,
                    _ => 4, // J+ high
                }
            } else {
                4 // pair or worse (straight/flush count against in 2-7)
            }
        }
        LowKind::Ace => {
            // no pair => made low ranked by high card (ace low); pair => worst
            let mut seen = [false; 15];
            let mut hi = 0u8;
            let mut paired = false;
            for &c in &hand {
                let v = if c.rank() == 14 { 1 } else { c.rank() };
                if seen[v as usize] {
                    paired = true;
                }
                seen[v as usize] = true;
                if v > hi {
                    hi = v;
                }
            }
            if paired {
                4
            } else {
                match hi {
                    1..=6 => 0,
                    7 => 1,
                    8 => 2,
                    9 => 3,
                    _ => 4, // 10+ high
                }
            }
        }
    }
}

/// Badugi-half bin (0 best .. 3 worst).
fn badugi_bin(hand: [Card; 5]) -> usize {
    let s = badugi_strength(hand);
    let size = (s >> 24) as usize;
    match size {
        4 => {
            // split 4-card badugis by their high card (low code in bits 0..24)
            // high nibble of the low-code region encodes the highest badugi card.
            let low_code = 0x00FF_FFFF - (s & 0x00FF_FFFF);
            let hi = (low_code >> 12) & 0xF; // top of 4 nibbles (desc-packed)
            if hi <= 7 {
                0
            } else {
                1
            }
        }
        3 => 2,
        _ => 3,
    }
}

#[inline]
fn post_bucket_of(kind: LowKind, hand: [Card; 5]) -> usize {
    low_bin(kind, hand) * BADUGI_BINS + badugi_bin(hand)
}

/// Best achievable low bin drawing exactly `k` cards.
fn best_low_bin_draw(kind: LowKind, hand: [Card; 5], k: usize) -> usize {
    if k == 0 {
        return low_bin(kind, hand);
    }
    each_completion(hand, k, usize::MAX, |best, h| best.min(low_bin(kind, h)))
}

/// Generic best-over-completions fold for classification (allocating; used once
/// per hand at classification time, not in the hottest transition loop).
fn each_completion(
    hand: [Card; 5],
    k: usize,
    init: usize,
    mut f: impl FnMut(usize, [Card; 5]) -> usize,
) -> usize {
    let mut used = [false; 52];
    for c in &hand {
        used[c.index() as usize] = true;
    }
    let live: Vec<Card> = (0..52u8)
        .filter(|&i| !used[i as usize])
        .map(Card::from_index)
        .collect();
    let mut acc = init;
    let keep = 5 - k;
    let idx: Vec<usize> = (0..5).collect();
    combos(&idx, keep, &mut |kp| {
        let kept: Vec<Card> = kp.iter().map(|&i| hand[i]).collect();
        let li: Vec<usize> = (0..live.len()).collect();
        combos(&li, k, &mut |pick| {
            let mut h = [Card::from_index(0); 5];
            h[..keep].copy_from_slice(&kept);
            for (j, &p) in pick.iter().enumerate() {
                h[keep + j] = live[p];
            }
            acc = f(acc, h);
        });
    });
    acc
}

fn combos(items: &[usize], r: usize, f: &mut impl FnMut(&[usize])) {
    let n = items.len();
    if r > n {
        return;
    }
    let mut idx: Vec<usize> = (0..r).collect();
    loop {
        let pick: Vec<usize> = idx.iter().map(|&i| items[i]).collect();
        f(&pick);
        if r == 0 {
            return;
        }
        let mut i = r;
        loop {
            if i == 0 {
                return;
            }
            i -= 1;
            if idx[i] != i + n - r {
                break;
            }
        }
        idx[i] += 1;
        for j in (i + 1)..r {
            idx[j] = idx[j - 1] + 1;
        }
    }
}

fn pre_bucket_of(kind: LowKind, hand: [Card; 5]) -> usize {
    // low tier 0..3
    let made_low = low_bin(kind, hand);
    let low_tier = if made_low <= 1 {
        0
    } else if made_low <= 3 || best_low_bin_draw(kind, hand, 1) <= 1 {
        1
    } else if best_low_bin_draw(kind, hand, 2) <= 3 {
        2
    } else {
        3
    };
    // badugi tier 0..2 (made 4 / 3-card / <=2)
    let bb = badugi_bin(hand);
    let bad_tier = match bb {
        0 | 1 => 0,
        2 => 1,
        _ => 2,
    };
    low_tier * 3 + bad_tier
}

fn natural_draw_of(pre: usize) -> usize {
    let low_tier = pre / 3;
    let bad_tier = pre % 3;
    if low_tier == 0 && bad_tier == 0 {
        0 // pat: strong low + made badugi
    } else {
        // draw the weaker side; more for weaker hands
        (low_tier.max(bad_tier)).clamp(1, 3)
    }
}

/// Best discard of size `k`'s post-bucket distribution, maximizing the joint
/// objective P(strong low) + P(made/strong badugi). Allocation-free hot path.
fn best_draw_dist(kind: LowKind, hand: [Card; 5], k: usize) -> Vec<f64> {
    let mut dist = vec![0.0f64; NUM_POST];
    if k == 0 {
        dist[post_bucket_of(kind, hand)] = 1.0;
        return dist;
    }
    let mut used = [false; 52];
    for c in &hand {
        used[c.index() as usize] = true;
    }
    let mut live = [Card::from_index(0); 47];
    let mut nl = 0;
    for i in 0..52u8 {
        if !used[i as usize] {
            live[nl] = Card::from_index(i);
            nl += 1;
        }
    }
    let mut best_score = -1.0f64;
    let mut best = [0.0f64; NUM_POST];
    let mut consider = |counts: &[u64; NUM_POST], score: u64, total: u64| {
        let s = score as f64 / total as f64;
        if s > best_score {
            best_score = s;
            let t = total as f64;
            for i in 0..NUM_POST {
                best[i] = counts[i] as f64 / t;
            }
        }
    };
    // score per completion: (low strong) + (badugi made-4) -> 0..2
    let eval_post = |h: [Card; 5], counts: &mut [u64; NUM_POST], score: &mut u64| {
        let pb = post_bucket_of(kind, h);
        counts[pb] += 1;
        let lb = pb / BADUGI_BINS;
        let bb = pb % BADUGI_BINS;
        if lb <= 1 {
            *score += 1;
        }
        if bb <= 1 {
            *score += 1;
        }
    };

    if k == 1 {
        for di in 0..5 {
            let mut kept = [Card::from_index(0); 4];
            let mut ki = 0;
            for (i, &c) in hand.iter().enumerate() {
                if i != di {
                    kept[ki] = c;
                    ki += 1;
                }
            }
            let mut counts = [0u64; NUM_POST];
            let mut score = 0u64;
            for li in 0..47 {
                eval_post([kept[0], kept[1], kept[2], kept[3], live[li]], &mut counts, &mut score);
            }
            consider(&counts, score, 47);
        }
    } else if k == 2 {
        for di in 0..5 {
            for dj in (di + 1)..5 {
                let mut kept = [Card::from_index(0); 3];
                let mut ki = 0;
                for (i, &c) in hand.iter().enumerate() {
                    if i != di && i != dj {
                        kept[ki] = c;
                        ki += 1;
                    }
                }
                let mut counts = [0u64; NUM_POST];
                let mut score = 0u64;
                let mut total = 0u64;
                for li in 0..47 {
                    for lj in (li + 1)..47 {
                        eval_post([kept[0], kept[1], kept[2], live[li], live[lj]], &mut counts, &mut score);
                        total += 1;
                    }
                }
                consider(&counts, score, total);
            }
        }
    } else {
        for ki0 in 0..5 {
            for ki1 in (ki0 + 1)..5 {
                let kept = [hand[ki0], hand[ki1]];
                let mut counts = [0u64; NUM_POST];
                let mut score = 0u64;
                let mut total = 0u64;
                for li in 0..47 {
                    for lj in (li + 1)..47 {
                        for lk in (lj + 1)..47 {
                            eval_post([kept[0], kept[1], live[li], live[lj], live[lk]], &mut counts, &mut score);
                            total += 1;
                        }
                    }
                }
                consider(&counts, score, total);
            }
        }
    }
    dist.copy_from_slice(&best);
    dist
}

/// A split-pot single-draw game (Badeucy or Badacey).
pub struct SplitDraw {
    kind: LowKind,
    name: &'static str,
    slug: &'static str,
}

impl SplitDraw {
    pub fn badeucy() -> SplitDraw {
        SplitDraw {
            kind: LowKind::Deuce,
            name: "Badeucy Single Draw (2-7 / badugi split)",
            slug: "badeucy",
        }
    }
    pub fn badacey() -> SplitDraw {
        SplitDraw {
            kind: LowKind::Ace,
            name: "Badacey Single Draw (A-5 / badugi split)",
            slug: "badacey",
        }
    }
}

const PRE_LABELS: [&str; NUM_PRE] = [
    "strong low + badugi",
    "strong low + 3-badugi",
    "strong low + weak badugi",
    "med low + badugi",
    "med low + 3-badugi",
    "med low + weak badugi",
    "low draw + badugi",
    "low draw + 3-badugi",
    "low draw + weak badugi",
    "trash + badugi",
    "trash + 3-badugi",
    "trash",
];

impl Game for SplitDraw {
    fn name(&self) -> &str {
        self.name
    }
    fn slug(&self) -> &str {
        self.slug
    }
    fn strength(&self, _hand: [Card; 5]) -> u32 {
        0 // unused: split games override build_equity
    }
    fn num_pre(&self) -> usize {
        NUM_PRE
    }
    fn num_post(&self) -> usize {
        NUM_POST
    }
    fn pre_bucket(&self, hand: [Card; 5]) -> usize {
        pre_bucket_of(self.kind, hand)
    }
    fn post_bucket(&self, hand: [Card; 5]) -> usize {
        post_bucket_of(self.kind, hand)
    }
    fn display_classes(&self) -> Vec<(String, String)> {
        (0..NUM_PRE)
            .map(|i| (format!("pre{i}"), PRE_LABELS[i].to_string()))
            .collect()
    }
    fn pre_to_display(&self, pre: usize) -> usize {
        pre
    }
    fn pre_label(&self, pre: usize) -> String {
        PRE_LABELS[pre].to_string()
    }
    fn natural_draw(&self, pre: usize) -> usize {
        natural_draw_of(pre)
    }
    fn best_draw_post_dist(&self, hand: [Card; 5], k: usize) -> Vec<f64> {
        best_draw_dist(self.kind, hand, k)
    }

    /// Factorized split-pot equity: average of the low-half and badugi-half
    /// single-winner tables, decoded from the 2D post-bucket.
    fn build_equity(&self) -> Vec<Vec<f64>> {
        let kind = self.kind;
        let low_eq = single_winner_equity(
            LOW_BINS,
            move |h| low_strength(kind, h),
            move |h| low_bin(kind, h),
        );
        let bad_eq = single_winner_equity(BADUGI_BINS, badugi_strength, badugi_bin);
        let mut share = vec![vec![0.0f64; NUM_POST]; NUM_POST];
        for hp in 0..NUM_POST {
            let (hl, hb) = (hp / BADUGI_BINS, hp % BADUGI_BINS);
            for vp in 0..NUM_POST {
                let (vl, vb) = (vp / BADUGI_BINS, vp % BADUGI_BINS);
                share[hp][vp] = 0.5 * low_eq[hl][vl] + 0.5 * bad_eq[hb][vb];
            }
        }
        share
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use deuce_eval::parse_cards;

    fn h(s: &str) -> [Card; 5] {
        let v = parse_cards(s).unwrap();
        [v[0], v[1], v[2], v[3], v[4]]
    }

    #[test]
    fn factorized_equity_invariants() {
        let g = SplitDraw::badacey();
        let eq = g.build_equity();
        // antisymmetry + diagonal 0.5
        for a in 0..NUM_POST {
            assert!((eq[a][a] - 0.5).abs() < 1e-9);
            for b in 0..NUM_POST {
                assert!((eq[a][b] + eq[b][a] - 1.0).abs() < 1e-9);
            }
        }
        // best post (strong low + best badugi) dominates the worst
        assert!(eq[0][NUM_POST - 1] > 0.9);
    }

    #[test]
    fn badeucy_strong_hand_classifies_well() {
        // 7-5-4-3-2 with rainbow-ish suits: strong 2-7 low + 4-card badugi-ish
        let g = SplitDraw::badeucy();
        let pb = g.pre_bucket(h("7s 5d 4c 3h 2s"));
        // low_tier should be 0 (strong low)
        assert_eq!(pb / 3, 0);
    }

    #[test]
    fn post_bucket_in_range() {
        let g = SplitDraw::badacey();
        for s in ["5s 4d 3c 2h As", "Ks Kd Qc Jh Ts", "8s 6d 4c 3h 2s"] {
            let pb = g.post_bucket(h(s));
            assert!(pb < NUM_POST);
        }
    }
}
