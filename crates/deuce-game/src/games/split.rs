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
    if low_tier == 0 {
        // A made 2-7/A-5 low is a FIVE-card hand: any draw discards one of its cards
        // and breaks the locked low half. Stand pat (mirrors Archie's made-low pat).
        // The badugi half can still be strong; sacrificing a made low half to chase a
        // bigger badugi is -EV in a split pot.
        0
    } else if bad_tier == 0 {
        // Made (or 3-card) BADUGI uses <=4 cards, so the 5th is free: draw 1 to
        // improve the (not-yet-made) low without breaking the badugi half.
        1
    } else {
        // neither half made: draw the weaker side; more for weaker hands
        (low_tier.max(bad_tier)).clamp(1, 3)
    }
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
    fn post_score(&self, post: usize) -> u32 {
        // dual objective: reward a strong low half AND a made badugi half
        let lb = post / BADUGI_BINS;
        let bb = post % BADUGI_BINS;
        (if lb <= 1 { 1 } else { 0 }) + (if bb <= 1 { 1 } else { 0 })
    }

    /// Split-pot award: half to the best low hand, half to the best badugi, each
    /// half divided among ties (the multiway showdown for Badeucy/Badacey).
    fn award(&self, finals: &[[Card; 5]]) -> Vec<f64> {
        let lows: Vec<u32> = finals.iter().map(|&h| low_strength(self.kind, h)).collect();
        let bads: Vec<u32> = finals.iter().map(|&h| badugi_strength(h)).collect();
        let best_low = *lows.iter().max().unwrap();
        let best_bad = *bads.iter().max().unwrap();
        let nlow = lows.iter().filter(|&&x| x == best_low).count() as f64;
        let nbad = bads.iter().filter(|&&x| x == best_bad).count() as f64;
        (0..finals.len())
            .map(|i| {
                let lo = if lows[i] == best_low { 0.5 / nlow } else { 0.0 };
                let ba = if bads[i] == best_bad { 0.5 / nbad } else { 0.0 };
                lo + ba
            })
            .collect()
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
    fn made_half_never_drawn_apart() {
        // A made strong half (tier 0) must never draw more than 1 (which would break
        // the made half). pre = low_tier*3 + bad_tier.
        for pre in 0..NUM_PRE {
            let low_tier = pre / 3;
            let bad_tier = pre % 3;
            let n = natural_draw_of(pre);
            if low_tier == 0 {
                // a made 5-card low must stand pat (any draw breaks it)
                assert_eq!(n, 0, "pre {pre}: made low -> pat, got {n}");
            } else if bad_tier == 0 {
                // made badugi (<=4 cards), low not made -> draw the free 5th card
                assert!(n <= 1, "pre {pre}: made badugi -> draw <=1, got {n}");
            } else {
                assert!((1..=3).contains(&n), "pre {pre}: draw in 1..3, got {n}");
            }
        }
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
