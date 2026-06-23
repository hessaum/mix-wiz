//! **Archie 66** — split-pot draw game. Half the pot goes to the best qualifying
//! LOW (a six-or-better A-5 low), half to the best qualifying HIGH (a pair of
//! sixes or better). An unqualified half rolls into the other; if neither half
//! qualifies, the best high hand scoops. See [`deuce_eval::archie_award`].
//!
//! Unlike Badeucy/Badacey, Archie's equity does **not** factorize: the two halves
//! are coupled by the qualifier roll-over (a hand that scoops because the opponent
//! misses both qualifiers is not the average of two independent single-winner
//! tables). We therefore build the exact heads-up post-bucket equity table
//! directly.
//!
//! Exact-yet-cheap trick: a heads-up showdown outcome is a function only of each
//! hand's `(low_qualifies, low_strength, high_qualifies, high_strength)`, and ALL
//! four are determined by the hand's `high_strength` *equivalence class* — within a
//! single `high_strength` value the rank multiset is fixed, and the A-5 low + both
//! qualifiers are rank-only. So there are ≤ 7462 outcome classes and an exact
//! O(C²) pass over them is sub-second.

use crate::game::Game;
use deuce_eval::{
    a5_low_strength, archie_award, archie_high_qualifies, archie_low_qualifies, high_strength, Card,
};
use rayon::prelude::*;

// post-bucket = low_dim * HIGH_BINS + high_dim
pub const LOW_BINS: usize = 3; // wheel / six-low / non-qualifying
pub const HIGH_BINS: usize = 5; // straight+ / trips / two-pair / qual-pair / none
pub const NUM_POST: usize = LOW_BINS * HIGH_BINS; // 15

// pre-bucket = low_tier * HIGH_TIERS + high_tier
const LOW_TIERS: usize = 4; // made / 1-draw / 2-draw / weak
const HIGH_TIERS: usize = 3; // made-qual / pair / none
pub const NUM_PRE: usize = LOW_TIERS * HIGH_TIERS; // 12

/// Ace-low value of a card (ace -> 1, else 2..13).
#[inline]
fn a5_val(c: Card) -> u8 {
    let r = c.rank();
    if r == 14 {
        1
    } else {
        r
    }
}

/// Count of distinct ace-low ranks ≤ 6 held (the cards usable toward a six-low).
fn distinct_low_cards(hand: [Card; 5]) -> usize {
    let mut seen = [false; 7];
    let mut n = 0;
    for &c in &hand {
        let v = a5_val(c);
        if v <= 6 && !seen[v as usize] {
            seen[v as usize] = true;
            n += 1;
        }
    }
    n
}

/// Low half made-hand bin: 0 wheel (5-low), 1 six-low, 2 not a qualifying low.
fn low_bin(hand: [Card; 5]) -> usize {
    if !archie_low_qualifies(hand) {
        return 2;
    }
    // qualifies => five distinct ace-low ranks all ≤ 6; the max is 5 (wheel) or 6.
    let hi = hand.iter().map(|&c| a5_val(c)).max().unwrap();
    if hi <= 5 {
        0
    } else {
        1
    }
}

/// High half made-hand bin: 0 straight+, 1 trips, 2 two pair, 3 qualifying pair
/// (sixes or better), 4 non-qualifying (small pair or high card).
fn high_bin(hand: [Card; 5]) -> usize {
    let s = high_strength(hand);
    let cat = s >> 20; // 0 high,1 pair,2 two-pair,3 trips,4 straight,5 flush,...
    match cat {
        0 => 4,
        1 => {
            let pair_rank = (s >> 16) & 0xF;
            if pair_rank >= 6 {
                3
            } else {
                4
            }
        }
        2 => 2,
        3 => 1,
        _ => 0, // straight or better
    }
}

#[inline]
fn post_bucket_of(hand: [Card; 5]) -> usize {
    low_bin(hand) * HIGH_BINS + high_bin(hand)
}

/// Low draw tier: 0 made six-low, 1 one-card draw, 2 two-card draw, 3 weak.
fn low_tier(hand: [Card; 5]) -> usize {
    match distinct_low_cards(hand) {
        5 => 0,
        4 => 1,
        3 => 2,
        _ => 3,
    }
}

/// High draw tier: 0 already a qualifying high (pair-66+), 1 holds a (small) pair,
/// 2 no pair.
fn high_tier(hand: [Card; 5]) -> usize {
    if archie_high_qualifies(hand) {
        return 0;
    }
    let cat = high_strength(hand) >> 20;
    if cat >= 1 {
        1
    } else {
        2
    }
}

#[inline]
fn pre_bucket_of(hand: [Card; 5]) -> usize {
    low_tier(hand) * HIGH_TIERS + high_tier(hand)
}

/// Keep `num_keep` cards prioritizing the made-high combination: paired ranks first
/// (bigger groups, then higher rank), then fill with the lowest remaining cards.
/// Used when the hand's value is on the high side so the draw preserves the
/// qualifying high (e.g. keeps both kings out of `Kd Ks 9h 4c 2s`).
fn keep_high_base(hand: [Card; 5], num_keep: usize) -> Vec<Card> {
    let mut count = [0u8; 15];
    for &c in &hand {
        count[c.rank() as usize] += 1;
    }
    let mut order = hand.to_vec();
    order.sort_by(|a, b| {
        let (ca, cb) = (count[a.rank() as usize], count[b.rank() as usize]);
        let (pa, pb) = (ca >= 2, cb >= 2); // part of a pair/trips?
        pb.cmp(&pa) // paired cards first
            .then(cb.cmp(&ca)) // bigger groups first
            .then(b.rank().cmp(&a.rank())) // higher rank first (better high)
            .then(a5_val(*a).cmp(&a5_val(*b))) // stable: lowest ace-low among equals
    });
    order.truncate(num_keep);
    order
}

const LOW_TIER_LABELS: [&str; LOW_TIERS] =
    ["made 6-low", "1-card to 6-low", "2-card to 6-low", "weak low"];
const HIGH_TIER_LABELS: [&str; HIGH_TIERS] = ["+ made high", "+ pair", "+ no pair"];

fn pre_label_of(pre: usize) -> String {
    let lt = pre / HIGH_TIERS;
    let ht = pre % HIGH_TIERS;
    format!("{} {}", LOW_TIER_LABELS[lt], HIGH_TIER_LABELS[ht])
}

/// Heads-up hero pot share given each side's qualifier + strength keys. Mirrors
/// [`deuce_eval::archie_award`] specialized to two players (validated by test).
#[inline]
fn hu_share(
    lqa: bool,
    lsa: u32,
    hqa: bool,
    hsa: u32,
    lqb: bool,
    lsb: u32,
    hqb: bool,
    hsb: u32,
) -> f64 {
    // share of a half worth 1.0 awarded among that half's qualifiers (heads-up).
    let half = |qa: bool, ka: u32, qb: bool, kb: u32| -> f64 {
        match (qa, qb) {
            (true, true) => {
                if ka > kb {
                    1.0
                } else if ka == kb {
                    0.5
                } else {
                    0.0
                }
            }
            (true, false) => 1.0,
            (false, true) => 0.0,
            (false, false) => 0.0,
        }
    };
    let has_low = lqa || lqb;
    let has_high = hqa || hqb;
    match (has_low, has_high) {
        (true, true) => 0.5 * half(lqa, lsa, lqb, lsb) + 0.5 * half(hqa, hsa, hqb, hsb),
        (true, false) => half(lqa, lsa, lqb, lsb), // low scoops the whole pot
        (false, true) => half(hqa, hsa, hqb, hsb), // high scoops the whole pot
        (false, false) => {
            // neither half qualifies: best high (unconditional) takes it
            if hsa > hsb {
                1.0
            } else if hsa == hsb {
                0.5
            } else {
                0.0
            }
        }
    }
}

/// The Archie 66 split-pot draw game.
pub struct Archie;

impl Game for Archie {
    fn name(&self) -> &str {
        "Archie 66 Single Draw (6-low / pair-66 split)"
    }
    fn slug(&self) -> &str {
        "archie"
    }
    /// Ordering proxy used only for "worst playable example" selection: scoop-capable
    /// hands rank highest, tie-broken by high strength. (Showdown uses [`Self::award`]
    /// / [`Self::build_equity`], not this.)
    fn strength(&self, hand: [Card; 5]) -> u32 {
        let tier = archie_low_qualifies(hand) as u32 + archie_high_qualifies(hand) as u32; // 0..2
        (tier << 24) | (high_strength(hand) & 0x00FF_FFFF)
    }
    fn num_pre(&self) -> usize {
        NUM_PRE
    }
    fn num_post(&self) -> usize {
        NUM_POST
    }
    fn pre_bucket(&self, hand: [Card; 5]) -> usize {
        pre_bucket_of(hand)
    }
    fn post_bucket(&self, hand: [Card; 5]) -> usize {
        post_bucket_of(hand)
    }
    fn display_classes(&self) -> Vec<(String, String)> {
        (0..NUM_PRE)
            .map(|i| (format!("pre{i}"), pre_label_of(i)))
            .collect()
    }
    fn pre_to_display(&self, pre: usize) -> usize {
        pre
    }
    fn pre_label(&self, pre: usize) -> String {
        pre_label_of(pre)
    }
    fn natural_draw(&self, pre: usize) -> usize {
        let lt = pre / HIGH_TIERS;
        let ht = pre % HIGH_TIERS;
        match lt {
            0 => 0,           // made six-low: stand pat (protect the low + freeroll)
            1 => 1,           // one card from a six-low
            2 => 2,           // two cards from a six-low
            _ => {
                if ht == 0 {
                    2 // weak low but a made qualifying high: keep the high, draw to improve
                } else {
                    3
                }
            }
        }
    }
    fn post_score(&self, post: usize) -> u32 {
        // dual objective: reward a qualifying low AND a qualifying high.
        let lb = post / HIGH_BINS;
        let hb = post % HIGH_BINS;
        (if lb <= 1 { 1 } else { 0 }) + (if hb <= 3 { 1 } else { 0 })
    }

    /// Cards to keep when drawing `num_draw` (used by the multiplayer all-in showdown
    /// + equity research). For a hand whose value is on the HIGH side — a made
    /// qualifying high (pair-66+) with no realistic low — keep the made-high cards so
    /// the draw doesn't throw the qualifying high away. Otherwise keep the lowest
    /// distinct base (the standard low draw). The default trait impl keeps only the
    /// lowest cards, which would discard e.g. a pair of kings — wrong for Archie's
    /// high half. See ADR-0018.
    fn keep_given_draw(&self, hand: [Card; 5], num_draw: usize) -> Vec<Card> {
        let num_keep = 5 - num_draw;
        if archie_high_qualifies(hand) && low_tier(hand) == 3 {
            keep_high_base(hand, num_keep)
        } else {
            crate::game::lowest_distinct_base(hand, num_keep)
        }
    }

    /// Multiway showdown: the exact Archie pot award (half low / half high with
    /// qualifier roll-over), straight from [`deuce_eval::archie_award`].
    fn award(&self, finals: &[[Card; 5]]) -> Vec<f64> {
        archie_award(finals)
    }

    /// Exact heads-up post-bucket equity. Collapses the 2.6M hands into ≤7462
    /// outcome classes keyed by `high_strength` (which fixes the rank multiset, hence
    /// the A-5 low and both qualifiers), then does an exact O(C²) pass.
    fn build_equity(&self) -> Vec<Vec<f64>> {
        struct Class {
            post: usize,
            low_q: bool,
            low_s: u32,
            high_q: bool,
            high_s: u32,
            w: u128,
        }
        let hands = crate::all_hands();
        let keyed: Vec<(u32, u8, bool, u32, bool)> = hands
            .par_iter()
            .map(|&h| {
                (
                    high_strength(h),
                    post_bucket_of(h) as u8,
                    archie_low_qualifies(h),
                    a5_low_strength(h),
                    archie_high_qualifies(h),
                )
            })
            .collect();
        use std::collections::HashMap;
        let mut map: HashMap<u32, Class> = HashMap::with_capacity(8192);
        for (hs, pb, lq, ls, hq) in keyed {
            map.entry(hs)
                .or_insert(Class {
                    post: pb as usize,
                    low_q: lq,
                    low_s: ls,
                    high_q: hq,
                    high_s: hs,
                    w: 0,
                })
                .w += 1;
        }
        let classes: Vec<Class> = map.into_values().collect();

        let mut win = vec![vec![0.0f64; NUM_POST]; NUM_POST];
        let mut tot = vec![vec![0u128; NUM_POST]; NUM_POST];
        for ci in &classes {
            for cj in &classes {
                let w = ci.w * cj.w;
                let share = hu_share(
                    ci.low_q, ci.low_s, ci.high_q, ci.high_s, cj.low_q, cj.low_s, cj.high_q,
                    cj.high_s,
                );
                win[ci.post][cj.post] += share * w as f64;
                tot[ci.post][cj.post] += w;
            }
        }
        let mut share = vec![vec![0.0f64; NUM_POST]; NUM_POST];
        for a in 0..NUM_POST {
            for b in 0..NUM_POST {
                share[a][b] = if tot[a][b] == 0 {
                    0.5
                } else {
                    win[a][b] / tot[a][b] as f64
                };
            }
        }
        share
    }
}

/// Post-bucket labels (exposed for the exporter).
pub fn post_labels() -> Vec<String> {
    const LOW: [&str; LOW_BINS] = ["wheel", "6-low", "no low"];
    const HIGH: [&str; HIGH_BINS] = ["straight+", "trips", "two pair", "pair 66+", "no high"];
    (0..NUM_POST)
        .map(|p| format!("{} / {}", LOW[p / HIGH_BINS], HIGH[p % HIGH_BINS]))
        .collect()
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
    fn post_buckets() {
        assert_eq!(post_bucket_of(h("5s 4d 3c 2h As")) / HIGH_BINS, 0); // wheel -> low_dim 0
        assert_eq!(post_bucket_of(h("6d 4s 3h 2c Ad")) / HIGH_BINS, 1); // 6-low
        assert_eq!(post_bucket_of(h("7d 5s 4h 3c 2d")) / HIGH_BINS, 2); // 7-low: not qualifying
        // pair of kings: low_dim 2, high_dim qualifying pair (3)
        assert_eq!(post_bucket_of(h("Kd Ks 9h 4c 2s")) % HIGH_BINS, 3);
        // pair of fives: non-qualifying high (4)
        assert_eq!(post_bucket_of(h("5d 5s 9h 4c 2s")) % HIGH_BINS, 4);
        for s in ["Ad 2s 3h 4c 5d", "Kd Ks Qh Qc 2s", "9d 9s 9h 4c 2s"] {
            assert!(post_bucket_of(h(s)) < NUM_POST);
        }
    }

    #[test]
    fn pre_buckets() {
        // made six-low (five distinct low ranks) -> low_tier 0
        assert_eq!(pre_bucket_of(h("6d 4s 3h 2c Ad")) / HIGH_TIERS, 0);
        // four distinct low cards + a king -> one-card draw to a six-low
        assert_eq!(pre_bucket_of(h("5d 4s 3h 2c Kd")) / HIGH_TIERS, 1);
        // pair of kings (qualifying high), no low -> high_tier 0, low_tier weak
        let pb = pre_bucket_of(h("Kd Ks Qh Jc Ts"));
        assert_eq!(pb % HIGH_TIERS, 0);
        for pre in 0..NUM_PRE {
            assert!(super::pre_label_of(pre).len() > 0);
            assert!((0..=3).contains(&Archie.natural_draw(pre)));
        }
    }

    #[test]
    fn hu_share_matches_award() {
        // hu_share must agree with the tested multiway archie_award for n=2.
        let hands = [
            "6d 4s 3h 2c Ad", // 6-low
            "5d 4s 3h 2c Ad", // wheel (also a straight high)
            "Kd Ks 9h 4c 2s", // pair of kings (high only)
            "5d 5s 9h 4c 2s", // pair of fives (no qualifier)
            "Kd 9s 7h 4c 2s", // king high (no qualifier)
            "8d 6s 4h 3c 2s", // 8-low (no qualifier either way)
            "9d 9s 9h 4c 2s", // trips
            "Ad As Kh Kc 2s", // aces up (high)
        ];
        for &a in &hands {
            for &b in &hands {
                let ha = h(a);
                let hb = h(b);
                let want = archie_award(&[ha, hb])[0];
                let got = hu_share(
                    archie_low_qualifies(ha),
                    a5_low_strength(ha),
                    archie_high_qualifies(ha),
                    high_strength(ha),
                    archie_low_qualifies(hb),
                    a5_low_strength(hb),
                    archie_high_qualifies(hb),
                    high_strength(hb),
                );
                assert!(
                    (want - got).abs() < 1e-9,
                    "mismatch {a} vs {b}: award {want} hu_share {got}"
                );
            }
        }
    }

    #[test]
    fn keep_given_draw_protects_made_high() {
        // Pair of kings + low junk: weak low (low_tier 3) but a qualifying high. The
        // multiway draw must KEEP both kings, not discard them for the lowest cards.
        let hand = h("Kd Ks 9h 4c 2s");
        let pre = pre_bucket_of(hand);
        let n = Archie.natural_draw(pre);
        let kept = Archie.keep_given_draw(hand, n);
        let kings = kept.iter().filter(|c| c.rank() == 13).count();
        assert_eq!(kings, 2, "both kings must be kept (kept = {kept:?}, n = {n})");
        assert_eq!(kept.len(), 5 - n);
        // A low-oriented hand still keeps the lowest distinct base (drawing to the low).
        let low = h("6d 4s 3h 2c Kd"); // 1-card to a 6-low
        let nk = Archie.keep_given_draw(low, Archie.natural_draw(pre_bucket_of(low)));
        assert!(nk.iter().all(|c| c.rank() != 13), "king should be discarded: {nk:?}");
    }

    #[test]
    fn equity_is_zero_sum_and_ordered() {
        let eq = Archie.build_equity();
        assert_eq!(eq.len(), NUM_POST);
        for a in 0..NUM_POST {
            for b in 0..NUM_POST {
                // antisymmetry where both buckets are reachable
                assert!(
                    (eq[a][b] + eq[b][a] - 1.0).abs() < 1e-9,
                    "not zero-sum at {a},{b}: {} + {}",
                    eq[a][b],
                    eq[b][a]
                );
            }
        }
        // a wheel (scoops via low + straight high) crushes a no-low/no-high holding.
        let wheel = post_bucket_of(h("5s 4d 3c 2h As"));
        let trash = post_bucket_of(h("8d 6s 4h 3c 2s"));
        assert!(eq[wheel][trash] > 0.8, "wheel vs trash = {}", eq[wheel][trash]);
    }
}
