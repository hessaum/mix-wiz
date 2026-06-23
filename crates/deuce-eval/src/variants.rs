//! Hand evaluators for additional draw-poker variants, alongside the 2-7
//! evaluator in [`crate::eval`].
//!
//! To unify the solver across games, each evaluator exposes a **strength** `u32`
//! where **higher = stronger** (more likely to win the pot). The equity machinery
//! only needs this ordering plus the per-strength combination weights.
//!
//! - [`a5_low_strength`] — Ace-to-Five lowball (ace low; straights & flushes do
//!   NOT count; best hand `5-4-3-2-A`).
//! - [`high_strength`] — standard 5-card high (ace high; `A-2-3-4-5` is the lowest
//!   straight; best hand is the royal flush).

use crate::card::Card;
use crate::eval::{eval5, LowballRank};

/// 2-7 strength (higher = stronger). Inverts the lowball rank so the unified
/// "higher wins" convention holds.
#[inline]
pub fn deuce_low_strength(cards: [Card; 5]) -> u32 {
    // LowballRank packs into < 2^24; invert within that range.
    0x00FF_FFFF - eval5(cards).code()
}

/// Re-export for callers that want the raw 2-7 rank.
#[inline]
pub fn deuce_low_rank(cards: [Card; 5]) -> LowballRank {
    eval5(cards)
}

// ---- Ace-to-Five lowball ----

/// Ace-to-Five lowball strength (higher = stronger / lower hand). Ace is low (1);
/// straights and flushes do not count. Best hand `5-4-3-2-A`.
pub fn a5_low_strength(cards: [Card; 5]) -> u32 {
    // map rank to ace-low value: ace(14) -> 1, others unchanged (2..13).
    let mut vals = [0u8; 5];
    for (i, c) in cards.iter().enumerate() {
        let r = c.rank();
        vals[i] = if r == 14 { 1 } else { r };
    }
    vals.sort_unstable_by(|a, b| b.cmp(a)); // descending

    let mut counts = [0u8; 15];
    for &v in &vals {
        counts[v as usize] += 1;
    }
    // groups (count, value) in value-desc order, then stable insertion sort by count desc
    let mut groups: [(u8, u8); 5] = [(0, 0); 5];
    let mut ng = 0usize;
    for v in (1u8..=13).rev() {
        let c = counts[v as usize];
        if c > 0 {
            groups[ng] = (c, v);
            ng += 1;
        }
    }
    for i in 1..ng {
        let cur = groups[i];
        let mut j = i;
        while j > 0 && groups[j - 1].0 < cur.0 {
            groups[j] = groups[j - 1];
            j -= 1;
        }
        groups[j] = cur;
    }

    // category code: high card(0) < pair(1) < two pair(2) < trips(3) < full(4) < quads(5)
    let cat: u8 = match ng {
        5 => 0,
        4 => 1,                                      // 2,1,1,1
        3 if groups[0].0 == 3 => 3,                  // 3,1,1
        3 => 2,                                       // 2,2,1
        2 if groups[0].0 == 4 => 5,                  // 4,1
        2 => 4,                                       // 3,2
        _ => unreachable!(),
    };

    // pack: smaller "low code" = better hand; then invert to strength.
    let mut tb = [0u8; 5];
    for i in 0..ng {
        tb[i] = groups[i].1;
    }
    let low_code = ((cat as u32) << 20)
        | ((tb[0] as u32) << 16)
        | ((tb[1] as u32) << 12)
        | ((tb[2] as u32) << 8)
        | ((tb[3] as u32) << 4)
        | (tb[4] as u32);
    0x00FF_FFFF - low_code
}

// ---- 5-card high ----

/// Standard 5-card high strength (higher = stronger). Ace high; the wheel
/// `A-2-3-4-5` is the lowest (5-high) straight; royal flush is the best hand.
pub fn high_strength(cards: [Card; 5]) -> u32 {
    let mut ranks = [
        cards[0].rank(),
        cards[1].rank(),
        cards[2].rank(),
        cards[3].rank(),
        cards[4].rank(),
    ];
    ranks.sort_unstable_by(|a, b| b.cmp(a)); // descending, ace = 14

    let is_flush = cards.iter().all(|c| c.suit() == cards[0].suit());

    let mut counts = [0u8; 15];
    for &r in &ranks {
        counts[r as usize] += 1;
    }
    let mut groups: [(u8, u8); 5] = [(0, 0); 5];
    let mut ng = 0usize;
    for r in (2u8..=14).rev() {
        let c = counts[r as usize];
        if c > 0 {
            groups[ng] = (c, r);
            ng += 1;
        }
    }
    for i in 1..ng {
        let cur = groups[i];
        let mut j = i;
        while j > 0 && groups[j - 1].0 < cur.0 {
            groups[j] = groups[j - 1];
            j -= 1;
        }
        groups[j] = cur;
    }

    // straight detection incl. the wheel (A-2-3-4-5).
    let normal_straight = ng == 5 && (ranks[0] - ranks[4] == 4);
    let wheel = ng == 5 && ranks == [14, 5, 4, 3, 2];
    let is_straight = normal_straight || wheel;
    let straight_high = if wheel { 5 } else { ranks[0] };

    // category: 0 high < 1 pair < 2 two pair < 3 trips < 4 straight < 5 flush
    //   < 6 full house < 7 quads < 8 straight flush
    let (cat, tb): (u8, [u8; 5]) = match ng {
        5 => match (is_straight, is_flush) {
            (true, true) => (8, [straight_high, 0, 0, 0, 0]),
            (false, true) => (5, ranks),
            (true, false) => (4, [straight_high, 0, 0, 0, 0]),
            (false, false) => (0, ranks),
        },
        4 => (1, group_tb(&groups, ng)),       // pair
        3 if groups[0].0 == 3 => (3, group_tb(&groups, ng)), // trips
        3 => (2, group_tb(&groups, ng)),       // two pair
        2 if groups[0].0 == 4 => (7, group_tb(&groups, ng)), // quads
        2 => (6, group_tb(&groups, ng)),       // full house
        _ => unreachable!(),
    };

    ((cat as u32) << 20)
        | ((tb[0] as u32) << 16)
        | ((tb[1] as u32) << 12)
        | ((tb[2] as u32) << 8)
        | ((tb[3] as u32) << 4)
        | (tb[4] as u32)
}

fn group_tb(groups: &[(u8, u8); 5], ng: usize) -> [u8; 5] {
    let mut tb = [0u8; 5];
    for i in 0..ng {
        tb[i] = groups[i].1;
    }
    tb
}

// ---- Badugi (for the split-pot games Badeucy / Badacey) ----

/// Best 4-card-or-smaller badugi from a five-card holding (**higher = stronger**).
///
/// A badugi is a set of cards with all distinct ranks **and** all distinct suits;
/// a bigger badugi always beats a smaller one (4-card > 3-card > ...), and among
/// equal sizes the **lower** cards win. Ace is low. The strength packs the badugi
/// size in the high bits, then the card values low-to-high inverted so a lower
/// badugi yields a larger strength within its size class.
pub fn badugi_strength(cards: [Card; 5]) -> u32 {
    let mut best_size = 0usize;
    let mut best_low_code = u32::MAX; // smaller = better within a size

    // enumerate every non-empty subset of the 5 cards
    for mask in 1u32..32 {
        let bits = mask.count_ones() as usize;
        if bits < best_size {
            continue; // can't beat a larger badugi already found
        }
        let mut ranks_seen = [false; 15];
        let mut suits_seen = [false; 4];
        let mut vals = [0u8; 5];
        let mut n = 0usize;
        let mut ok = true;
        for i in 0..5 {
            if mask & (1 << i) != 0 {
                let c = cards[i];
                let v = if c.rank() == 14 { 1 } else { c.rank() }; // ace low
                let s = c.suit() as usize;
                if ranks_seen[v as usize] || suits_seen[s] {
                    ok = false;
                    break;
                }
                ranks_seen[v as usize] = true;
                suits_seen[s] = true;
                vals[n] = v;
                n += 1;
            }
        }
        if !ok {
            continue;
        }
        // low code: card values sorted descending packed into nibbles (smaller=better)
        vals[..n].sort_unstable_by(|a, b| b.cmp(a)); // desc
        let mut code = 0u32;
        for k in 0..n {
            code = (code << 4) | vals[k] as u32;
        }
        if n > best_size || (n == best_size && code < best_low_code) {
            best_size = n;
            best_low_code = code;
        }
    }

    // pack: size in high bits (bigger size = stronger), then invert low code.
    ((best_size as u32) << 24) | (0x00FF_FFFF - best_low_code)
}

/// Number of cards in the best badugi (1..=4) from a holding.
pub fn badugi_size(cards: [Card; 5]) -> usize {
    (badugi_strength(cards) >> 24) as usize
}

// ---- Archie 66 (split-pot triple-draw, pair-66 high / six-or-better low) ----

/// Archie 66 LOW qualifier: a made A-5 low of **six-or-better** — five DISTINCT
/// ace-low ranks all ≤ 6 (e.g. 6-4-3-2-A). Straights/flushes don't matter for low.
pub fn archie_low_qualifies(cards: [Card; 5]) -> bool {
    let mut seen = [false; 7];
    for c in &cards {
        let v = if c.rank() == 14 { 1 } else { c.rank() }; // ace low
        if v > 6 || seen[v as usize] {
            return false;
        }
        seen[v as usize] = true;
    }
    true // five distinct ranks, all ≤ 6
}

/// Archie 66 HIGH qualifier: a **pair of sixes or better** — any 5-card high hand
/// ranked at least as high as a pair of sixes (so any two-pair+, trips, etc. also
/// qualify; a pair of fives or a no-pair hand does not).
pub fn archie_high_qualifies(cards: [Card; 5]) -> bool {
    let s = high_strength(cards);
    let cat = s >> 20; // 0 high,1 pair,2 two-pair,3 trips,...
    if cat >= 2 {
        return true; // two-pair or better always beats a pair of sixes
    }
    if cat == 1 {
        let pair_rank = (s >> 16) & 0xF; // first tiebreak nibble = pair rank
        return pair_rank >= 6;
    }
    false
}

/// Archie 66 pot-share award for the active players' FINAL hands. Half to the best
/// qualifying low (six-or-better), half to the best qualifying high (pair-66+). An
/// unqualified half rolls to the other; if neither half qualifies, the best high
/// hand takes the pot. Ties within a half split it. Returns each player's fraction.
pub fn archie_award(finals: &[[Card; 5]]) -> Vec<f64> {
    let n = finals.len();
    let mut shares = vec![0.0; n];
    if n == 0 {
        return shares;
    }
    // best qualifying low (highest a5 strength among low-qualifiers)
    let low_q: Vec<bool> = finals.iter().map(|&h| archie_low_qualifies(h)).collect();
    let low_s: Vec<u32> = finals.iter().map(|&h| a5_low_strength(h)).collect();
    let high_q: Vec<bool> = finals.iter().map(|&h| archie_high_qualifies(h)).collect();
    let high_s: Vec<u32> = finals.iter().map(|&h| high_strength(h)).collect();

    let award_to = |shares: &mut Vec<f64>, eligible: &dyn Fn(usize) -> bool, key: &[u32], amt: f64| {
        let mut best = None;
        for i in 0..n {
            if eligible(i) && (best.is_none() || key[i] > key[best.unwrap()]) {
                best = Some(i);
            }
        }
        if let Some(b) = best {
            let winners: Vec<usize> = (0..n).filter(|&i| eligible(i) && key[i] == key[b]).collect();
            let each = amt / winners.len() as f64;
            for i in winners {
                shares[i] += each;
            }
        }
    };

    let has_low = low_q.iter().any(|&x| x);
    let has_high = high_q.iter().any(|&x| x);
    match (has_low, has_high) {
        (true, true) => {
            award_to(&mut shares, &|i| low_q[i], &low_s, 0.5);
            award_to(&mut shares, &|i| high_q[i], &high_s, 0.5);
        }
        (true, false) => award_to(&mut shares, &|i| low_q[i], &low_s, 1.0), // low scoops
        (false, true) => award_to(&mut shares, &|i| high_q[i], &high_s, 1.0), // high scoops
        (false, false) => award_to(&mut shares, &|_| true, &high_s, 1.0),    // best high takes it
    }
    shares
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::parse_cards;

    fn h(s: &str) -> [Card; 5] {
        let v = parse_cards(s).unwrap();
        [v[0], v[1], v[2], v[3], v[4]]
    }

    #[test]
    fn archie_low_qualifier() {
        assert!(archie_low_qualifies(h("6d 4s 3h 2c Ad"))); // 6-low qualifies
        assert!(archie_low_qualifies(h("5d 4s 3h 2c Ad"))); // 5-low (best) qualifies
        assert!(!archie_low_qualifies(h("7d 4s 3h 2c Ad"))); // 7-low: too high
        assert!(!archie_low_qualifies(h("6d 6s 3h 2c Ad"))); // paired: not a low
        assert!(archie_low_qualifies(h("6d 5s 4h 3c 2d"))); // 6-5-4-3-2 is a valid 6-low
    }

    #[test]
    fn archie_high_qualifier() {
        assert!(archie_high_qualifies(h("6d 6s 9h 4c 2d"))); // pair of sixes: qualifies
        assert!(archie_high_qualifies(h("7d 7s 9h 4c 2d"))); // pair of sevens: qualifies
        assert!(!archie_high_qualifies(h("5d 5s 9h 4c 2d"))); // pair of fives: no
        assert!(!archie_high_qualifies(h("Kd 9s 7h 4c 2d"))); // king high: no
        assert!(archie_high_qualifies(h("2d 2s 3h 3c 9d"))); // two pair (beats pair of 6s)
        assert!(archie_high_qualifies(h("4d 4s 4h 9c 2d"))); // trips: qualifies
    }

    #[test]
    fn archie_award_split_and_scoop() {
        // P0 a clean 6-low (low only), P1 a pair of kings (high only): split 0.5/0.5
        let s = archie_award(&[h("6d 4s 3h 2c Ad"), h("Kd Ks 9h 4c 2s")]);
        assert!((s[0] - 0.5).abs() < 1e-9 && (s[1] - 0.5).abs() < 1e-9);
        // P0 6-low, P1 a NON-qualifying king-high: no high qualifier -> low scoops
        let s = archie_award(&[h("6d 4s 3h 2c Ad"), h("Kd 9s 7h 4c 2s")]);
        assert!((s[0] - 1.0).abs() < 1e-9 && s[1].abs() < 1e-9);
        // both pair-of-kings, neither a low: high-only, better high wins it all
        let s = archie_award(&[h("Kd Ks 9h 4c 2s"), h("Qd Qs 9h 4c 2s")]);
        assert!((s[0] - 1.0).abs() < 1e-9 && s[1].abs() < 1e-9);
        // neither qualifies for either half (7-lows, no pair): best high takes it
        let s = archie_award(&[h("7d 5s 4h 3c 2d"), h("8d 5s 4h 3c 2d")]);
        assert!((s[0] + s[1] - 1.0).abs() < 1e-9);
    }

    #[test]
    fn archie_award_n3_multiway() {
        // (regression) n>=3 paths: tie-within-half, no-high rollover, no-qualifier scoop.
        // P0/P1 tie the 6-low half (0.25 each), P2 takes the high half (0.5).
        let s = archie_award(&[h("6d 4s 3h 2c Ad"), h("6h 4d 3s 2h As"), h("Kd Ks 9h 4c 2s")]);
        assert!((s[0] - 0.25).abs() < 1e-9 && (s[1] - 0.25).abs() < 1e-9 && (s[2] - 0.5).abs() < 1e-9);
        // no qualifying high among the three: low qualifiers split the whole pot.
        let s = archie_award(&[h("6d 4s 3h 2c Ad"), h("6h 4d 3s 2h As"), h("5d 5s 9h 4c 2s")]);
        assert!((s[0] - 0.5).abs() < 1e-9 && (s[1] - 0.5).abs() < 1e-9 && s[2].abs() < 1e-9);
        // neither half qualifies (8-lows, no pair): tied best high splits, third gets 0.
        let s = archie_award(&[h("8d 6s 4h 3c 2s"), h("8h 6d 4s 3h 2c"), h("7d 5s 4h 3c 2d")]);
        assert!((s[0] - 0.5).abs() < 1e-9 && (s[1] - 0.5).abs() < 1e-9 && s[2].abs() < 1e-9);
        // shares always sum to ~1.
        for combo in [
            [h("6d 4s 3h 2c Ad"), h("Kd Ks 9h 4c 2s"), h("9d 9s 9h 4c 2s")],
            [h("Ad 2s 3h 4c 5d"), h("Th 9d 8s 7h 6c"), h("Qd Qs Jh Jc 2s")],
        ] {
            let s = archie_award(&combo);
            assert!((s.iter().sum::<f64>() - 1.0).abs() < 1e-9);
        }
    }

    #[test]
    fn a5_wheel_is_best() {
        let wheel = a5_low_strength(h("5s 4d 3c 2h As"));
        // beats any other low (e.g. 6-4-3-2-A)
        assert!(wheel > a5_low_strength(h("6s 4d 3c 2h As")));
        // a straight does NOT count in A-5: 6-5-4-3-2 is just a 6-high
        assert!(a5_low_strength(h("6s 5d 4c 3h 2s")) > a5_low_strength(h("7s 5d 4c 3h 2s")));
        // a flush does NOT count: 7-5-4-3-2 suited == its rank multiset
        assert_eq!(
            a5_low_strength(h("7s 5s 4s 3s 2s")),
            a5_low_strength(h("7c 5d 4h 3s 2c"))
        );
    }

    #[test]
    fn a5_pairs_worse_than_no_pair() {
        // any pair is worse than the worst no-pair (K-Q-J-T-8)
        assert!(a5_low_strength(h("Ks Qd Jc Th 8s")) > a5_low_strength(h("2s 2d 3c 4h 5s")));
        // lower pair better
        assert!(a5_low_strength(h("2s 2d 7c 5h 4s")) > a5_low_strength(h("3s 3d 7c 5h 4s")));
    }

    #[test]
    fn a5_ace_is_low() {
        // A-2-3-4-6 (ace low) beats 2-3-4-5-7
        assert!(a5_low_strength(h("Ah 6d 4c 3s 2h")) > a5_low_strength(h("7h 5d 4c 3s 2h")));
    }

    #[test]
    fn high_royal_is_best() {
        let royal = high_strength(h("As Ks Qs Js Ts"));
        for s in ["Ah Kh Qh Jh 9h", "2c 2d 2h 2s 3c", "Ad Kc Qh Js 9d"] {
            assert!(royal > high_strength(h(s)));
        }
    }

    #[test]
    fn high_wheel_straight() {
        // A-2-3-4-5 is a straight (5 high), beats any no-pair, loses to 6-high straight
        assert_eq!(high_cat(h("As 2d 3c 4h 5s")), 4);
        assert!(high_strength(h("6s 5d 4c 3h 2s")) > high_strength(h("As 2d 3c 4h 5s")));
        // and beats ace-high no-pair
        assert!(high_strength(h("As 2d 3c 4h 5s")) > high_strength(h("As Kd Qc Jh 9s")));
    }

    #[test]
    fn high_ordering() {
        // pair > high card; flush > straight; quads > full house
        assert!(high_strength(h("2s 2d 7c 5h 4s")) > high_strength(h("As Kd Qc Jh 9s")));
        assert!(high_strength(h("2s 4s 6s 8s Ts")) > high_strength(h("5s 6d 7c 8h 9s")));
        assert!(high_strength(h("2s 2d 2c 2h 5s")) > high_strength(h("3s 3d 3c 5h 5s")));
    }

    fn high_cat(hand: [Card; 5]) -> u32 {
        high_strength(hand) >> 20
    }

    #[test]
    fn badugi_sizes() {
        // four distinct ranks + suits -> 4-card badugi
        assert_eq!(badugi_size(h("As 2d 3c 4h 5s")), 4); // pick A,2,3,4 (s,d,c,h)
        // all one suit -> only a 1-card badugi
        assert_eq!(badugi_size(h("2s 4s 6s 8s Ts")), 1);
        // 5-4-3-2 with two clubs -> best is a 4-card badugi using distinct suits
        assert_eq!(badugi_size(h("2c 3c 4d 5h 7s")), 4);
    }

    #[test]
    fn badugi_lower_is_better() {
        // a 4-card badugi always beats a 3-card badugi.
        // "2s 3s 4s 5h 6d" has only three suits available -> max 3-card badugi.
        let three = badugi_strength(h("2s 3s 4s 5h 6d"));
        assert_eq!(badugi_size(h("2s 3s 4s 5h 6d")), 3);
        let four = badugi_strength(h("As 2d 3c 4h 4s")); // A,2,3,4 distinct suits
        assert_eq!(badugi_size(h("As 2d 3c 4h 4s")), 4);
        assert!(four > three);
    }

    #[test]
    fn badugi_nut_is_4321() {
        // 4-3-2-A is the best possible badugi
        let nut = badugi_strength(h("4s 3d 2c Ah 9s"));
        assert_eq!(badugi_size(h("4s 3d 2c Ah 9s")), 4);
        // beats 5-3-2-A
        assert!(nut > badugi_strength(h("5s 3d 2c Ah 9s")));
    }
}
