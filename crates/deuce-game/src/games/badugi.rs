//! **Real 4-card Badugi** — a parallel 4-card pipeline (the rest of the engine is
//! 5-card). Hands are `[Card; 4]`; a draw discards `k` and keeps `4-k`. We build a
//! standard [`CardModel`] (pre-priors, pre->post & post->post transitions, equity)
//! over 4-card hands so the (card-count-agnostic) fixed-limit tree builder and
//! exporter reuse unchanged.
//!
//! Badugi: a *badugi* is a set of cards with all distinct ranks AND suits; a
//! bigger badugi beats a smaller one, and among equal sizes the **lower** high
//! card wins (ace low). The nut is 4-3-2-A rainbow.

use crate::precompute::{CardModel, DrawAction, TransitionMatrix, ABSTRACTION_VERSION};
use crate::{EquityTable, Game};
use deuce_eval::Card;
use rayon::prelude::*;

pub const NUM_PRE: usize = 7;
pub const NUM_POST: usize = 9;

const PRE_SLUGS: [&str; NUM_PRE] = [
    "pat_smooth", "pat_rough", "draw1_strong", "draw1_weak", "draw2_strong", "draw2_weak", "draw3",
];
const PRE_LABELS: [&str; NUM_PRE] = [
    "pat badugi (\u{2264}7)",
    "pat badugi (8+)",
    "3-card \u{2264}6 (draw 1)",
    "3-card 7+ (draw 1)",
    "2-card low (draw 2)",
    "2-card (draw 2)",
    "1-card (draw 3)",
];
const NATURAL: [usize; NUM_PRE] = [0, 0, 1, 1, 2, 2, 3];

// ---- 4-card badugi evaluator ----

/// `(strength, size, high)` for a 4-card hand. `strength` orders identically to
/// the 5-card `badugi_strength` (higher = stronger; bigger badugi beats smaller;
/// among equal size the lower high card wins). `size` = best badugi card count
/// (1..=4); `high` = highest card value (ace-low 1..13) in that best badugi.
pub fn badugi4(cards: [Card; 4]) -> (u32, usize, u8) {
    let mut best_size = 0usize;
    let mut best_low_code = u32::MAX;
    let mut best_high = 0u8;
    for mask in 1u32..16 {
        let bits = mask.count_ones() as usize;
        if bits < best_size {
            continue;
        }
        let mut ranks_seen = [false; 15];
        let mut suits_seen = [false; 4];
        let mut vals = [0u8; 4];
        let mut n = 0usize;
        let mut ok = true;
        for i in 0..4 {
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
        vals[..n].sort_unstable_by(|a, b| b.cmp(a)); // descending
        let mut code = 0u32;
        for k in 0..n {
            code = (code << 4) | vals[k] as u32;
        }
        if n > best_size || (n == best_size && code < best_low_code) {
            best_size = n;
            best_low_code = code;
            best_high = vals[0]; // largest (vals sorted desc)
        }
    }
    let strength = ((best_size as u32) << 24) | (0x00FF_FFFF - best_low_code);
    (strength, best_size, best_high)
}

#[inline]
pub fn badugi_strength4(cards: [Card; 4]) -> u32 {
    badugi4(cards).0
}

fn post_bucket4(cards: [Card; 4]) -> usize {
    let (_, size, high) = badugi4(cards);
    match size {
        4 => match high {
            0..=5 => 0,
            6 => 1,
            7 => 2,
            8 => 3,
            9 => 4,
            _ => 5, // 10+ high
        },
        3 => 6,
        2 => 7,
        _ => 8, // 1-card badugi
    }
}

fn pre_bucket4(cards: [Card; 4]) -> usize {
    let (_, size, high) = badugi4(cards);
    match size {
        4 => {
            if high <= 7 {
                0
            } else {
                1
            }
        }
        3 => {
            if high <= 6 {
                2
            } else {
                3
            }
        }
        2 => {
            if high <= 4 {
                4
            } else {
                5
            }
        }
        _ => 6, // 1-card
    }
}

// ---- enumeration + colex indexing (4-card) ----

fn all_hands_4() -> Vec<[Card; 4]> {
    let mut out = Vec::with_capacity(270_725);
    for a in 0..52u8 {
        for b in (a + 1)..52 {
            for c in (b + 1)..52 {
                for d in (c + 1)..52 {
                    out.push([
                        Card::from_index(a),
                        Card::from_index(b),
                        Card::from_index(c),
                        Card::from_index(d),
                    ]);
                }
            }
        }
    }
    out
}

#[inline]
fn idx4(hand: &[Card; 4]) -> [u8; 4] {
    [hand[0].index(), hand[1].index(), hand[2].index(), hand[3].index()]
}

#[inline]
fn colex4(idx: [u8; 4], binom: &[[u32; 5]; 53]) -> usize {
    let mut a = idx;
    a.sort_unstable();
    (binom[a[0] as usize][1] + binom[a[1] as usize][2] + binom[a[2] as usize][3] + binom[a[3] as usize][4])
        as usize
}

fn binom_table() -> [[u32; 5]; 53] {
    let mut binom = [[0u32; 5]; 53];
    for n in 0..53usize {
        binom[n][0] = 1;
        for k in 1..5usize {
            binom[n][k] = if n == 0 { 0 } else { binom[n - 1][k] + binom[n - 1][k - 1] };
        }
    }
    binom
}

/// Post-bucket distribution of the best size-`k` discard (keep `4-k`), maximizing
/// expected `score`. Uses the colex-indexed `post_table` for O(1) lookups.
fn best_draw_dist4(
    hand: [Card; 4],
    k: usize,
    num_post: usize,
    post_table: &[u8],
    score: &[u32],
    binom: &[[u32; 5]; 53],
) -> Vec<f64> {
    let mut dist = vec![0.0f64; num_post];
    if k == 0 {
        dist[post_table[colex4(idx4(&hand), binom)] as usize] = 1.0;
        return dist;
    }
    let mut used = [false; 52];
    for c in &hand {
        used[c.index() as usize] = true;
    }
    let mut live = [0u8; 48];
    let mut nl = 0;
    for i in 0..52u8 {
        if !used[i as usize] {
            live[nl] = i;
            nl += 1;
        }
    }
    let hi: [u8; 4] = idx4(&hand);
    let mut best_score = -1.0f64;
    let mut best = vec![0.0f64; num_post];
    let mut counts = vec![0u64; num_post];
    let mut consider = |counts: &[u64], s: u64, total: u64, best: &mut Vec<f64>, best_score: &mut f64| {
        let avg = s as f64 / total as f64;
        if avg > *best_score {
            *best_score = avg;
            let t = total as f64;
            for i in 0..num_post {
                best[i] = counts[i] as f64 / t;
            }
        }
    };

    if k == 1 {
        for di in 0..4 {
            let mut kept = [0u8; 3];
            let mut ki = 0;
            for i in 0..4 {
                if i != di {
                    kept[ki] = hi[i];
                    ki += 1;
                }
            }
            counts.iter_mut().for_each(|c| *c = 0);
            let mut s = 0u64;
            for li in 0..nl {
                let pb = post_table[colex4([kept[0], kept[1], kept[2], live[li]], binom)] as usize;
                counts[pb] += 1;
                s += score[pb] as u64;
            }
            consider(&counts, s, nl as u64, &mut best, &mut best_score);
        }
    } else if k == 2 {
        for di in 0..4 {
            for dj in (di + 1)..4 {
                let mut kept = [0u8; 2];
                let mut ki = 0;
                for i in 0..4 {
                    if i != di && i != dj {
                        kept[ki] = hi[i];
                        ki += 1;
                    }
                }
                counts.iter_mut().for_each(|c| *c = 0);
                let (mut s, mut total) = (0u64, 0u64);
                for li in 0..nl {
                    for lj in (li + 1)..nl {
                        let pb = post_table[colex4([kept[0], kept[1], live[li], live[lj]], binom)] as usize;
                        counts[pb] += 1;
                        s += score[pb] as u64;
                        total += 1;
                    }
                }
                consider(&counts, s, total, &mut best, &mut best_score);
            }
        }
    } else {
        // k == 3: keep exactly 1 card.
        for ki in 0..4 {
            let kept = hi[ki];
            counts.iter_mut().for_each(|c| *c = 0);
            let (mut s, mut total) = (0u64, 0u64);
            for li in 0..nl {
                for lj in (li + 1)..nl {
                    for lk in (lj + 1)..nl {
                        let pb = post_table[colex4([kept, live[li], live[lj], live[lk]], binom)] as usize;
                        counts[pb] += 1;
                        s += score[pb] as u64;
                        total += 1;
                    }
                }
            }
            consider(&counts, s, total, &mut best, &mut best_score);
        }
    }
    dist.copy_from_slice(&best);
    dist
}

/// Showdown equity table over post-buckets (4-card), share[i][j] = P(i beats j),
/// ties split. Grouped by strength (not all pairs) — the standard approximation.
fn build_equity4() -> Vec<Vec<f64>> {
    let hands = all_hands_4();
    let pairs: Vec<(u32, u8)> = hands
        .par_iter()
        .map(|&h| (badugi_strength4(h), post_bucket4(h) as u8))
        .collect();
    use std::collections::HashMap;
    let mut map: HashMap<u32, (u8, u128)> = HashMap::with_capacity(8192);
    for (s, pb) in pairs {
        let e = map.entry(s).or_insert((pb, 0));
        e.1 += 1;
    }
    let classes: Vec<(u32, u8, u128)> = map.into_iter().map(|(s, (pb, w))| (s, pb, w)).collect();
    let mut win = vec![vec![0u128; NUM_POST]; NUM_POST];
    let mut tie = vec![vec![0u128; NUM_POST]; NUM_POST];
    let mut tot = vec![vec![0u128; NUM_POST]; NUM_POST];
    for &(si, pbi, wi) in &classes {
        for &(sj, pbj, wj) in &classes {
            let w = wi * wj;
            tot[pbi as usize][pbj as usize] += w;
            if si > sj {
                win[pbi as usize][pbj as usize] += w;
            } else if si == sj {
                tie[pbi as usize][pbj as usize] += w;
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
    share
}

/// Build the 4-card Badugi [`CardModel`] (pre-priors, pre->post & post->post draw
/// transitions, equity). Mirrors `build_card_model` for 4-card hands.
pub fn build_badugi_model() -> CardModel {
    let num_actions = DrawAction::ALL.len();
    let hands = all_hands_4();
    let binom = binom_table();

    // post-bucket per hand, scattered by COLEX rank (so best_draw_dist4 lookups match).
    let post_table: Vec<u8> = {
        let pairs: Vec<(u32, u8)> = hands
            .par_iter()
            .map(|&h| (colex4(idx4(&h), &binom) as u32, post_bucket4(h) as u8))
            .collect();
        let mut pt = vec![0u8; hands.len()];
        for (cx, pb) in pairs {
            pt[cx as usize] = pb;
        }
        pt
    };
    let score: Vec<u32> = (0..NUM_POST).map(|p| (NUM_POST - p) as u32).collect();

    struct Acc {
        mass: Vec<Vec<Vec<f64>>>,  // [pre][action][post]
        n: Vec<u64>,               // [pre]
        pmass: Vec<Vec<Vec<f64>>>, // [post][action][post']
        pn: Vec<u64>,              // [post]
    }
    let zero = || Acc {
        mass: vec![vec![vec![0.0; NUM_POST]; num_actions]; NUM_PRE],
        n: vec![0u64; NUM_PRE],
        pmass: vec![vec![vec![0.0; NUM_POST]; num_actions]; NUM_POST],
        pn: vec![0u64; NUM_POST],
    };

    let partials: Vec<Acc> = hands
        .par_chunks(10_000)
        .map(|chunk| {
            let mut acc = zero();
            for &hand in chunk {
                let p = pre_bucket4(hand);
                let pb = post_bucket4(hand);
                acc.n[p] += 1;
                acc.pn[pb] += 1;
                for (ai, action) in DrawAction::ALL.iter().enumerate() {
                    let dist = best_draw_dist4(hand, action.num_discard(), NUM_POST, &post_table, &score, &binom);
                    for k in 0..NUM_POST {
                        acc.mass[p][ai][k] += dist[k];
                        acc.pmass[pb][ai][k] += dist[k];
                    }
                }
            }
            acc
        })
        .collect();

    let mut total = zero();
    for part in &partials {
        for p in 0..NUM_PRE {
            total.n[p] += part.n[p];
            for a in 0..num_actions {
                for k in 0..NUM_POST {
                    total.mass[p][a][k] += part.mass[p][a][k];
                }
            }
        }
        for p in 0..NUM_POST {
            total.pn[p] += part.pn[p];
            for a in 0..num_actions {
                for k in 0..NUM_POST {
                    total.pmass[p][a][k] += part.pmass[p][a][k];
                }
            }
        }
    }

    let grand: u64 = total.n.iter().sum();
    let pre_prior: Vec<f64> = total.n.iter().map(|&n| n as f64 / grand as f64).collect();
    let mut t = vec![vec![vec![0.0f64; NUM_POST]; num_actions]; NUM_PRE];
    for p in 0..NUM_PRE {
        let np = total.n[p].max(1) as f64;
        for a in 0..num_actions {
            for k in 0..NUM_POST {
                t[p][a][k] = total.mass[p][a][k] / np;
            }
        }
    }
    let mut tp = vec![vec![vec![0.0f64; NUM_POST]; num_actions]; NUM_POST];
    for p in 0..NUM_POST {
        let np = total.pn[p].max(1) as f64;
        for a in 0..num_actions {
            for k in 0..NUM_POST {
                tp[p][a][k] = total.pmass[p][a][k] / np;
            }
        }
    }

    CardModel {
        pre_prior,
        transition: TransitionMatrix { t },
        equity: EquityTable { share: build_equity4() },
        abstraction_version: ABSTRACTION_VERSION,
        transition_post: Some(TransitionMatrix { t: tp }),
        fine_pre: None,
        fine_draw: None,
    }
}

/// 4-card Badugi as a [`Game`] for the exporter's display metadata. The 5-card
/// trait methods are never reached on the triple-draw path (the model is built by
/// [`build_badugi_model`]); they delegate to the 4-card logic on the first 4 cards
/// for safety.
pub struct Badugi;

impl Game for Badugi {
    fn name(&self) -> &str {
        "Badugi (triple draw)"
    }
    fn slug(&self) -> &str {
        "badugi"
    }
    fn strength(&self, hand: [Card; 5]) -> u32 {
        badugi_strength4([hand[0], hand[1], hand[2], hand[3]])
    }
    fn num_pre(&self) -> usize {
        NUM_PRE
    }
    fn num_post(&self) -> usize {
        NUM_POST
    }
    fn pre_bucket(&self, hand: [Card; 5]) -> usize {
        pre_bucket4([hand[0], hand[1], hand[2], hand[3]])
    }
    fn post_bucket(&self, hand: [Card; 5]) -> usize {
        post_bucket4([hand[0], hand[1], hand[2], hand[3]])
    }
    fn display_classes(&self) -> Vec<(String, String)> {
        PRE_SLUGS.iter().zip(PRE_LABELS.iter()).map(|(s, l)| (s.to_string(), l.to_string())).collect()
    }
    fn pre_to_display(&self, pre: usize) -> usize {
        pre
    }
    fn pre_label(&self, pre: usize) -> String {
        PRE_LABELS[pre].to_string()
    }
    fn natural_draw(&self, pre: usize) -> usize {
        NATURAL[pre]
    }
    fn build_equity(&self) -> Vec<Vec<f64>> {
        build_equity4()
    }
}

/// Post-bucket labels (best -> worst), for display.
pub fn post_labels() -> Vec<String> {
    vec![
        "badugi \u{2264}5".into(),
        "badugi 6".into(),
        "badugi 7".into(),
        "badugi 8".into(),
        "badugi 9".into(),
        "badugi 10+".into(),
        "3-card".into(),
        "2-card".into(),
        "1-card".into(),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use deuce_eval::parse_cards;

    fn h4(s: &str) -> [Card; 4] {
        let v = parse_cards(s).unwrap();
        [v[0], v[1], v[2], v[3]]
    }

    #[test]
    fn eval_sizes_and_order() {
        // 4-3-2-A rainbow = 4-card badugi, the nut.
        let (_, sz, hi) = badugi4(h4("4s 3d 2c Ah"));
        assert_eq!(sz, 4);
        assert_eq!(hi, 4);
        // all one suit -> only a 1-card badugi.
        assert_eq!(badugi4(h4("2s 4s 6s 8s")).1, 1);
        // 2c 3c 4d 5h -> best 4-card badugi? two clubs -> max distinct-suit set is 3.
        assert_eq!(badugi4(h4("2c 3c 4d 5h")).1, 3);
        // bigger badugi beats smaller.
        assert!(badugi_strength4(h4("4s 3d 2c Ah")) > badugi_strength4(h4("2s 3s 4s 5h")));
        // lower 4-badugi beats higher 4-badugi.
        assert!(badugi_strength4(h4("4s 3d 2c Ah")) > badugi_strength4(h4("Ks 3d 2c Ah")));
    }

    #[test]
    fn buckets_in_range_and_ordered() {
        assert_eq!(post_bucket4(h4("4s 3d 2c Ah")), 0); // nut badugi
        assert_eq!(post_bucket4(h4("2s 4s 6s 8s")), 8); // 1-card = worst
        assert_eq!(pre_bucket4(h4("4s 3d 2c Ah")), 0); // pat smooth
        for (slug_i, _) in PRE_SLUGS.iter().enumerate() {
            assert!(slug_i < NUM_PRE);
        }
    }

    #[test]
    fn equity_zero_sum_and_dominant() {
        let eq = build_equity4();
        assert_eq!(eq.len(), NUM_POST);
        for a in 0..NUM_POST {
            for b in 0..NUM_POST {
                assert!((eq[a][b] + eq[b][a] - 1.0).abs() < 1e-9, "antisymmetry {a},{b}");
            }
        }
        assert!(eq[0][NUM_POST - 1] > 0.9, "nut badugi crushes 1-card");
    }

    #[test]
    fn model_invariants() {
        let m = build_badugi_model();
        assert_eq!(m.pre_prior.len(), NUM_PRE);
        let psum: f64 = m.pre_prior.iter().sum();
        assert!((psum - 1.0).abs() < 1e-9, "pre_prior sums to 1");
        assert!(m.pre_prior.iter().all(|&x| x >= 0.0));
        // transition rows sum to 1.
        for p in 0..NUM_PRE {
            for a in 0..DrawAction::ALL.len() {
                let s: f64 = m.transition.t[p][a].iter().sum();
                assert!((s - 1.0).abs() < 1e-9, "trans row {p},{a} sums to {s}");
            }
        }
        // post->post present + rows sum to 1; pat (k=0) keeps the made hand, so
        // the post->post pat row is a point mass at the SAME post-bucket.
        let tp = m.transition_post.as_ref().unwrap();
        for p in 0..NUM_POST {
            for a in 0..DrawAction::ALL.len() {
                let s: f64 = tp.t[p][a].iter().sum();
                assert!((s - 1.0).abs() < 1e-9, "post-trans row {p},{a} sums to {s}");
            }
            let pat = &tp.t[p][0];
            assert!(pat[p] > 0.999, "post pat row {p} stays in bucket {p}");
            assert!(pat.iter().filter(|&&x| x > 1e-9).count() == 1, "post pat row {p} is a point mass");
        }
    }
}
