//! Ace-to-Five Single Draw game definition.
//!
//! Lowball with ace low; straights and flushes do not count, so any no-pair hand
//! is a made low ranked by its high card (ace-low). Best hand `5-4-3-2-A`.

use crate::game::Game;
use deuce_eval::{a5_low_strength, Card};

/// Ace-low value of a card (ace -> 1, else its rank 2..13).
#[inline]
fn a5_val(c: Card) -> u8 {
    let r = c.rank();
    if r == 14 {
        1
    } else {
        r
    }
}

/// If `hand` is a no-pair made low, its high card (ace-low value); else `None`.
fn made_low_high(hand: [Card; 5]) -> Option<u8> {
    let mut seen = [false; 15];
    let mut hi = 0u8;
    for &c in &hand {
        let v = a5_val(c);
        if seen[v as usize] {
            return None; // a pair -> not a no-pair low
        }
        seen[v as usize] = true;
        if v > hi {
            hi = v;
        }
    }
    Some(hi)
}

pub const NUM_PRE: usize = 12;
pub const NUM_POST: usize = 10;

// pre-bucket indices
const PAT6: usize = 0; // wheel..6 high made low
const PAT7: usize = 1;
const PAT8: usize = 2;
const PAT9: usize = 3;
const PAT10: usize = 4;
const D1_6: usize = 5; // 1-card draw, best completion <= 6 high
const D1_7: usize = 6;
const D1_8: usize = 7;
const D1_ROUGH: usize = 8; // 1-card draw to 9/10
const D2_STRONG: usize = 9; // 2-card draw to <=7
const D2_WEAK: usize = 10; // 2-card draw to 8..10
const D3PLUS: usize = 11;

const PRE_LABELS: [&str; NUM_PRE] = [
    "Pat 6 or better",
    "Pat 7",
    "Pat 8",
    "Pat 9",
    "Pat 10",
    "1-card draw to 6",
    "1-card draw to 7",
    "1-card draw to 8",
    "1-card draw to 9/10",
    "2-card draw (\u{2264}7)",
    "2-card draw (8\u{2013}10)",
    "trash / 3+ draw",
];
const PRE_SLUGS: [&str; NUM_PRE] = [
    "pat6", "pat7", "pat8", "pat9", "pat10", "draw1_6", "draw1_7", "draw1_8", "draw1_rough",
    "draw2_strong", "draw2_weak", "draw3_plus",
];

// post-bucket indices: 0 wheel(5),1 six,2 seven,3 eight,4 nine,5 ten,6 jack,
// 7 queen+,8 pair,9 two-pair+
const POST_LABELS: [&str; NUM_POST] = [
    "wheel (5-low)",
    "6-low",
    "7-low",
    "8-low",
    "9-low",
    "10-low",
    "jack-high",
    "queen+ high",
    "one pair",
    "two pair+",
];

fn post_bucket_of(hand: [Card; 5]) -> usize {
    match made_low_high(hand) {
        Some(h) => match h {
            1..=5 => 0, // 5-4-3-2-A wheel (high is the 5)
            6 => 1,
            7 => 2,
            8 => 3,
            9 => 4,
            10 => 5,
            11 => 6,
            _ => 7, // 12,13 (Q,K)
        },
        None => {
            // count distinct ranks to separate one pair from two-pair+
            let mut seen = [0u8; 15];
            for &c in &hand {
                seen[a5_val(c) as usize] += 1;
            }
            let pairs = seen.iter().filter(|&&n| n >= 2).count();
            let trips = seen.iter().any(|&n| n >= 3);
            if pairs == 1 && !trips {
                8
            } else {
                9
            }
        }
    }
}

/// Best achievable made-low high card drawing `k` cards (None if no no-pair low
/// reachable). `dead` = the player's own cards.
fn best_low_high_draw(hand: [Card; 5], k: usize) -> Option<u8> {
    if k == 0 {
        return made_low_high(hand);
    }
    let mut used = [false; 52];
    for c in &hand {
        used[c.index() as usize] = true;
    }
    let live: Vec<Card> = (0..52u8)
        .filter(|&i| !used[i as usize])
        .map(Card::from_index)
        .collect();
    let mut best: Option<u8> = None;
    let mut consider = |hand5: [Card; 5]| {
        if let Some(h) = made_low_high(hand5) {
            best = Some(match best {
                Some(b) => b.min(h),
                None => h,
            });
        }
    };
    // enumerate discards of size k by keeping the complementary cards
    let idxs = [0, 1, 2, 3, 4];
    combos(&idxs, 5 - k, &mut |keep| {
        let kept: Vec<Card> = keep.iter().map(|&i| hand[i]).collect();
        draw_fill(&kept, &live, k, &mut consider);
    });
    best
}
/// Enumerate combinations of `items` of size `r`, calling `f`.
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

/// Fill `kept` (len 5-k) with every k-subset of `live`, calling `f` on the hand.
fn draw_fill(kept: &[Card], live: &[Card], k: usize, f: &mut impl FnMut([Card; 5])) {
    let kn = kept.len();
    let li: Vec<usize> = (0..live.len()).collect();
    combos(&li, k, &mut |pick| {
        let mut h = [Card::from_index(0); 5];
        h[..kn].copy_from_slice(kept);
        for (j, &p) in pick.iter().enumerate() {
            h[kn + j] = live[p];
        }
        f(h);
    });
}

fn pre_bucket_of(hand: [Card; 5]) -> usize {
    if let Some(h) = made_low_high(hand) {
        match h {
            1..=6 => return PAT6,
            7 => return PAT7,
            8 => return PAT8,
            9 => return PAT9,
            10 => return PAT10,
            _ => {} // J+ high made low: really a draw, fall through
        }
    }
    match best_low_high_draw(hand, 1) {
        Some(h) if h <= 6 => D1_6,
        Some(7) => D1_7,
        Some(8) => D1_8,
        Some(9) | Some(10) => D1_ROUGH,
        _ => match best_low_high_draw(hand, 2) {
            Some(h) if h <= 7 => D2_STRONG,
            Some(8) | Some(9) | Some(10) => D2_WEAK,
            _ => D3PLUS,
        },
    }
}

/// The Ace-to-Five Single Draw game.
pub struct FiveLow;

impl Game for FiveLow {
    fn name(&self) -> &str {
        "Ace-to-Five Single Draw"
    }
    fn slug(&self) -> &str {
        "a5"
    }
    fn strength(&self, hand: [Card; 5]) -> u32 {
        a5_low_strength(hand)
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
        PRE_SLUGS
            .iter()
            .zip(PRE_LABELS.iter())
            .map(|(s, l)| (s.to_string(), l.to_string()))
            .collect()
    }
    fn pre_to_display(&self, pre: usize) -> usize {
        pre // 1:1 (no smooth/rough split for A-5)
    }
    fn pre_label(&self, pre: usize) -> String {
        PRE_LABELS[pre].to_string()
    }
    fn natural_draw(&self, pre: usize) -> usize {
        match pre {
            PAT6 | PAT7 | PAT8 | PAT9 | PAT10 => 0,
            D1_6 | D1_7 | D1_8 | D1_ROUGH => 1,
            D2_STRONG | D2_WEAK => 2,
            _ => 3,
        }
    }
    fn post_score(&self, post: usize) -> u32 {
        // reward making a wheel..8-low (post buckets 0..=3)
        if post <= 3 {
            1
        } else {
            0
        }
    }
}

/// Post-bucket labels (exposed for the exporter).
pub fn post_labels() -> Vec<String> {
    POST_LABELS.iter().map(|s| s.to_string()).collect()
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
    fn pat_classification() {
        assert_eq!(pre_bucket_of(h("5s 4d 3c 2h As")), PAT6); // wheel
        assert_eq!(pre_bucket_of(h("6s 4d 3c 2h As")), PAT6);
        assert_eq!(pre_bucket_of(h("7s 4d 3c 2h As")), PAT7);
        assert_eq!(pre_bucket_of(h("8s 4d 3c 2h As")), PAT8);
        assert_eq!(pre_bucket_of(h("9s 4d 3c 2h As")), PAT9);
    }

    #[test]
    fn straight_and_flush_are_made_lows_in_a5() {
        // 6-5-4-3-2 is just a 6-low (no straight penalty) -> pat 6
        assert_eq!(pre_bucket_of(h("6s 5d 4c 3h 2s")), PAT6);
        // 8-high flush is just an 8-low -> pat 8
        assert_eq!(pre_bucket_of(h("8s 5s 4s 3s 2s")), PAT8);
    }

    #[test]
    fn draw_classification() {
        // A-2-3-4 + K: one-card draw, best completion is a wheel/6 -> D1_6
        assert_eq!(pre_bucket_of(h("As 2d 3c 4h Ks")), D1_6);
        // a pair of kings + low cards: trash
        assert_eq!(pre_bucket_of(h("Ks Kd Qc Jh Ts")), D3PLUS);
    }

    #[test]
    fn post_buckets() {
        assert_eq!(post_bucket_of(h("5s 4d 3c 2h As")), 0); // wheel
        assert_eq!(post_bucket_of(h("8s 5d 4c 3h 2s")), 3); // 8-low
        assert_eq!(post_bucket_of(h("2s 2d 5c 4h 3s")), 8); // pair
    }
}

