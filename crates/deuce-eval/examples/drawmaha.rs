//! Drawmaha Monte-Carlo: estimate a starting 5-card hand's pot equity in a split-pot
//! Drawmaha game (draw half = 2-7 / A-5 / badugi on the hole cards; high half = best
//! 5-card hand from the 5 hole cards + a 5-card community board). Each player makes a
//! greedy draw for the low/badugi half. Heuristic draw + best-of-10 high — used to
//! GROUND starting-hand tiers, not as exact GTO.
//!
//! Usage: drawmaha <27|a5|badugi> <players> <trials> <seed> "<5 hole cards>"
//! Prints: equity% scoop% winLow% winHigh%  (hero vs random opponents who draw too)

use deuce_eval::{
    a5_low_strength, badugi_strength, deuce_low_strength, high_strength, parse_cards, Card,
};

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Var {
    Deuce,
    A5,
    Badugi,
}

fn low_strength(v: Var, h: [Card; 5]) -> u32 {
    match v {
        Var::Deuce => deuce_low_strength(h),
        Var::A5 => a5_low_strength(h),
        Var::Badugi => badugi_strength(h),
    }
}

/// ace-low value (A=1..K=13)
fn lv(c: Card) -> u8 {
    if c.rank() == 14 {
        1
    } else {
        c.rank()
    }
}

/// Greedy keep policy for the draw (returns cards to KEEP; the rest are redrawn).
fn keep(v: Var, hole: [Card; 5]) -> Vec<Card> {
    let mut cs = hole.to_vec();
    match v {
        Var::A5 | Var::Deuce => {
            // keep distinct low cards; drop pairs and high cards. A-5: ace low (good);
            // 2-7: ace high (bad → dropped). Threshold 8 (draw to a smooth low).
            let hi = if v == Var::A5 { 8 } else { 8 };
            cs.sort_by_key(|&c| if v == Var::A5 { lv(c) } else { c.rank() }); // asc by lowness
            let mut seen = [false; 15];
            let mut out = Vec::new();
            for &c in &cs {
                let val = if v == Var::A5 { lv(c) } else { c.rank() };
                if val <= hi && !seen[val as usize] {
                    seen[val as usize] = true;
                    out.push(c);
                }
            }
            out
        }
        Var::Badugi => {
            // greedy lowest badugi: add a card if its rank AND suit are both new.
            cs.sort_by_key(|&c| lv(c));
            let mut sr = [false; 15];
            let mut ss = [false; 4];
            let mut out = Vec::new();
            for &c in &cs {
                let r = lv(c) as usize;
                let s = c.suit() as usize;
                if !sr[r] && !ss[s] {
                    sr[r] = true;
                    ss[s] = true;
                    out.push(c);
                }
            }
            out
        }
    }
}

fn draw_hand(v: Var, hole: [Card; 5], pool: &[Card], off: &mut usize) -> [Card; 5] {
    let k = keep(v, hole);
    // ≤1 useful low card → this isn't a low draw; stand PAT and play the high half.
    if k.len() <= 1 {
        return hole;
    }
    let mut out: Vec<Card> = k.clone();
    // the player's own discards, used to pad if the shared draw stub is exhausted.
    let discards: Vec<Card> = hole
        .iter()
        .copied()
        .filter(|c| !k.iter().any(|x| x.index() == c.index()))
        .collect();
    let nd = 5 - k.len();
    let mut di = 0;
    for _ in 0..nd {
        if *off < pool.len() {
            out.push(pool[*off]);
            *off += 1;
        } else if di < discards.len() {
            out.push(discards[di]);
            di += 1;
        }
    }
    [out[0], out[1], out[2], out[3], out[4]]
}

/// best 5-card high from 5 hole + 5 board (best 5 of 10).
fn high_best(hole: &[Card; 5], board: &[Card; 5]) -> u32 {
    let mut t = [hole[0]; 10];
    t[..5].copy_from_slice(hole);
    t[5..].copy_from_slice(board);
    let mut best = 0u32;
    for a in 0..10 {
        for b in (a + 1)..10 {
            for c in (b + 1)..10 {
                for d in (c + 1)..10 {
                    for e in (d + 1)..10 {
                        let s = high_strength([t[a], t[b], t[c], t[d], t[e]]);
                        if s > best {
                            best = s;
                        }
                    }
                }
            }
        }
    }
    best
}

fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let v = match a[0].as_str() {
        "27" => Var::Deuce,
        "a5" => Var::A5,
        "badugi" => Var::Badugi,
        _ => panic!("variant 27|a5|badugi"),
    };
    let players: usize = a[1].parse().unwrap();
    let trials: usize = a[2].parse().unwrap();
    let seed: u64 = a[3].parse().unwrap();
    let hv = parse_cards(&a[4]).unwrap();
    let hero: [Card; 5] = [hv[0], hv[1], hv[2], hv[3], hv[4]];

    let mut rng = Rng(seed ^ 0xD12A_7E5_u64.wrapping_mul(seed + 1));
    let hero_set: u64 = hero.iter().fold(0u64, |m, c| m | (1 << c.index()));
    let base: Vec<Card> = (0..52u8)
        .filter(|&i| hero_set & (1 << i) == 0)
        .map(Card::from_index)
        .collect();

    let mut equity = 0.0f64;
    let (mut scoop, mut wlow, mut whigh) = (0u64, 0u64, 0u64);
    let need_opp = (players - 1) * 5;
    for _ in 0..trials {
        let mut deck = base.clone();
        // Fisher-Yates
        for i in 0..deck.len() {
            let j = i + rng.below(deck.len() - i);
            deck.swap(i, j);
        }
        let board: [Card; 5] = [deck[need_opp], deck[need_opp + 1], deck[need_opp + 2], deck[need_opp + 3], deck[need_opp + 4]];
        let pool = &deck[need_opp + 5..];
        let mut off = 0usize;
        // hero draws first
        let hf = draw_hand(v, hero, pool, &mut off);
        let h_low = low_strength(v, hf);
        let h_high = high_best(&hf, &board);
        let mut best_low = h_low;
        let mut best_high = h_high;
        let mut nlow = 1u32;
        let mut nhigh = 1u32;
        let mut hero_low_sole = true;
        let mut hero_high_sole = true;
        for p in 0..players - 1 {
            let oh: [Card; 5] = [deck[p * 5], deck[p * 5 + 1], deck[p * 5 + 2], deck[p * 5 + 3], deck[p * 5 + 4]];
            let of = draw_hand(v, oh, pool, &mut off);
            let ol = low_strength(v, of);
            let oh2 = high_best(&of, &board);
            if ol > best_low {
                best_low = ol;
                nlow = 1;
                hero_low_sole = false;
            } else if ol == best_low {
                nlow += 1;
                hero_low_sole = false;
            }
            if oh2 > best_high {
                best_high = oh2;
                nhigh = 1;
                hero_high_sole = false;
            } else if oh2 == best_high {
                nhigh += 1;
                hero_high_sole = false;
            }
        }
        let s_low = if h_low == best_low { 1.0 / nlow as f64 } else { 0.0 };
        let s_high = if h_high == best_high { 1.0 / nhigh as f64 } else { 0.0 };
        equity += 0.5 * s_low + 0.5 * s_high;
        if s_low > 0.0 {
            wlow += 1;
        }
        if s_high > 0.0 {
            whigh += 1;
        }
        if hero_low_sole && hero_high_sole && h_low == best_low && h_high == best_high {
            scoop += 1;
        }
    }
    let t = trials as f64;
    println!(
        "{:.1} {:.1} {:.1} {:.1}",
        equity / t * 100.0,
        scoop as f64 / t * 100.0,
        wlow as f64 / t * 100.0,
        whigh as f64 / t * 100.0
    );
}
