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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::parse_cards;

    fn h(s: &str) -> [Card; 5] {
        let v = parse_cards(s).unwrap();
        [v[0], v[1], v[2], v[3], v[4]]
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
