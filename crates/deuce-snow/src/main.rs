//! PROTOTYPE: does snowing emerge when card removal + blockers are modeled?
//!
//! A minimal heads-up 2-7 single-draw spot in a single-raised pot:
//!   - both players already invested (pot = 5 bb);
//!   - OOP draws its natural number of cards, then checks;
//!   - IP (in position, the potential snower) chooses **draw** (natural) or **pat**;
//!   - IP then checks or bets 0.75 pot; OOP folds or calls; showdown (lowest 2-7 wins).
//!
//! Crucially the leaf is **card-removal-aware**: both hands AND both draws come from
//! ONE shared deck, sampled each iteration. So when IP holds many low cards
//! (blockers), OOP's draws complete less often — the engine of a profitable snow.
//! Solved with chance-sampled CFR+ (a 2-player zero-sum game -> converges to Nash).
//!
//! Output: IP's pat (snow) frequency by hand class × blocker tier, and IP's
//! post-draw bluff-bet frequency. If snowing is real, weak hands with strong
//! low-card blockers should pat + bet at a meaningful rate.

use deuce_abstract::{classify, HandClass, SplitMix64};
use deuce_eval::{eval5, Card};
use std::collections::HashMap;

const POT: f64 = 5.0; // single-raised pot (2.5 each)
const BET: f64 = 3.75; // 0.75 pot
const HALF: f64 = 2.5; // each player's pre-draw contribution

// ---- hand helpers ----

fn natural_draw(hc: HandClass) -> usize {
    match hc {
        HandClass::Pat7 | HandClass::Pat8 | HandClass::Pat9 | HandClass::PatTen => 0,
        HandClass::Draw1To7 | HandClass::Draw1To8 | HandClass::Draw1To9 | HandClass::Draw1Rough => 1,
        HandClass::Draw2Strong | HandClass::Draw2Weak => 2,
        HandClass::Draw3Plus => 3,
    }
}

/// Number of low cards (ranks 2..7) held — the blocker count for 2-7 lows.
fn blocker_count(hand: &[Card]) -> usize {
    hand.iter().filter(|c| (2..=7).contains(&c.rank())).count()
}

/// Keep the lowest `keep` distinct ranks (2-7 base; ace is high so kept last).
fn keep_low(hand: [Card; 5], keep: usize) -> Vec<Card> {
    let mut s = hand;
    s.sort_by_key(|c| c.rank()); // ascending; ace(14) last
    let mut out = Vec::with_capacity(keep);
    let mut seen = [false; 15];
    for &c in &s {
        if out.len() == keep {
            break;
        }
        if !seen[c.rank() as usize] {
            seen[c.rank() as usize] = true;
            out.push(c);
        }
    }
    for &c in &s {
        if out.len() == keep {
            break;
        }
        if !out.contains(&c) {
            out.push(c);
        }
    }
    out
}

/// Post-draw made-strength bucket (0 best .. 5 worst), for bet/call info-sets.
fn post_bucket(hand: [Card; 5]) -> usize {
    let r = eval5(hand);
    if r.category() == deuce_eval::Category::HighCard {
        match r.tiebreaks()[0] {
            2..=7 => 0, // 7-low or better
            8 => 1,
            9 => 2,
            10 => 3,
            _ => 4, // jack-high+ (weak made low)
        }
    } else {
        5 // pair or worse (busted)
    }
}

// ---- CFR ----

#[derive(Default, Clone)]
struct Node {
    regret: [f64; 2],
    strat_sum: [f64; 2],
}

fn strategy(regret: &[f64; 2]) -> [f64; 2] {
    let p0 = regret[0].max(0.0);
    let p1 = regret[1].max(0.0);
    let s = p0 + p1;
    if s > 0.0 {
        [p0 / s, p1 / s]
    } else {
        [0.5, 0.5]
    }
}

struct Cfr {
    nodes: HashMap<String, Node>,
}

impl Cfr {
    fn node(&mut self, key: &str) -> &mut Node {
        self.nodes.entry(key.to_string()).or_default()
    }

    /// OOP call node (OOP acts; minimizes IP utility). Reach-weighted CFR+.
    /// Keyed by OOP's hand AND IP's PUBLIC draw count (the draw is face-up): OOP
    /// rightly believes a bet more after IP stood pat than after IP drew.
    fn cfr_call(
        &mut self,
        ip_final: [Card; 5],
        oop_final: [Card; 5],
        ip_draw: usize,
        p_ip: f64,
        p_oop: f64,
        t: f64,
    ) -> f64 {
        let key = format!("C:{}:d{}", post_bucket(oop_final), ip_draw);
        let sigma = strategy(&self.node(&key).regret);
        let u_fold = HALF; // IP wins the pot (to IP)
        let u_call = showdown(ip_final, oop_final, HALF + BET);
        let node_util = sigma[0] * u_fold + sigma[1] * u_call;
        let n = self.node(&key);
        // OOP minimizes IP util -> regret on OOP utility (-IP), weighted by IP reach
        n.regret[0] = (n.regret[0] + p_ip * (node_util - u_fold)).max(0.0);
        n.regret[1] = (n.regret[1] + p_ip * (node_util - u_call)).max(0.0);
        n.strat_sum[0] += t * p_oop * sigma[0];
        n.strat_sum[1] += t * p_oop * sigma[1];
        node_util
    }

    /// IP bet node (IP acts; maximizes). Reach-weighted CFR+.
    fn cfr_bet(
        &mut self,
        ip_final: [Card; 5],
        oop_final: [Card; 5],
        ip_draw: usize,
        p_ip: f64,
        p_oop: f64,
        t: f64,
    ) -> f64 {
        // IP's bet decision conditions on its made hand AND whether it stood pat
        // (a pat busted hand is the snow; it bets to rep a made hand).
        let key = format!("B:{}:d{}", post_bucket(ip_final), ip_draw);
        let sigma = strategy(&self.node(&key).regret);
        let u_check = showdown(ip_final, oop_final, HALF);
        let u_bet = self.cfr_call(ip_final, oop_final, ip_draw, p_ip * sigma[1], p_oop, t);
        let node_util = sigma[0] * u_check + sigma[1] * u_bet;
        let n = self.node(&key);
        n.regret[0] = (n.regret[0] + p_oop * (u_check - node_util)).max(0.0);
        n.regret[1] = (n.regret[1] + p_oop * (u_bet - node_util)).max(0.0);
        n.strat_sum[0] += t * p_ip * sigma[0];
        n.strat_sum[1] += t * p_ip * sigma[1];
        node_util
    }

    /// One chance-sampled CFR+ iteration on a freshly dealt + drawn situation.
    fn iterate(&mut self, rng: &mut SplitMix64, t: f64) {
        // deal IP + OOP disjoint, plus a shared remaining deck for draws.
        let mut deck: Vec<Card> = (0..52u8).map(Card::from_index).collect();
        for i in 0..10 {
            let j = i + (rng.next_u64() as usize) % (deck.len() - i);
            deck.swap(i, j);
        }
        let ip = [deck[0], deck[1], deck[2], deck[3], deck[4]];
        let oop = [deck[5], deck[6], deck[7], deck[8], deck[9]];
        let mut rest: Vec<Card> = deck[10..].to_vec();
        // shuffle the rest for draw cards
        for i in 0..rest.len().min(12) {
            let j = i + (rng.next_u64() as usize) % (rest.len() - i);
            rest.swap(i, j);
        }

        let ip_hc = classify(ip);
        let oop_hc = classify(oop);
        let ip_nat = natural_draw(ip_hc);
        let oop_nat = natural_draw(oop_hc);

        // OOP always draws its natural count; IP's draw cards are drawn iff it draws.
        // Allocate disjoint draw cards from `rest`: first OOP, then IP.
        let mut off = 0usize;
        let mut oop_final_v = keep_low(oop, 5 - oop_nat);
        for _ in 0..oop_nat {
            oop_final_v.push(rest[off]);
            off += 1;
        }
        let oop_final = [oop_final_v[0], oop_final_v[1], oop_final_v[2], oop_final_v[3], oop_final_v[4]];

        // IP's "draw" branch final hand:
        let mut ip_draw_v = keep_low(ip, 5 - ip_nat);
        for _ in 0..ip_nat {
            ip_draw_v.push(rest[off]);
            off += 1;
        }
        let ip_draw_final = [ip_draw_v[0], ip_draw_v[1], ip_draw_v[2], ip_draw_v[3], ip_draw_v[4]];
        // IP's "pat" branch final hand is the original holding.
        let ip_pat_final = ip;

        // IP DRAW decision (info = ip_pre class × blocker tier; act 0 = DRAW, 1 = PAT)
        let blk = blocker_count(&ip).min(4);
        let a_key = format!("A:{}:{}", ip_hc.slug(), blk);
        let _ = oop_hc;
        let a_strat = strategy(&self.node(&a_key).regret);
        // reach-weighted recursion into each branch's post-draw subtree; the DRAW
        // branch reveals ip_nat cards drawn, the PAT branch reveals 0 (the snow).
        let v_draw = self.cfr_bet(ip_draw_final, oop_final, ip_nat, a_strat[0], 1.0, t);
        let v_pat = self.cfr_bet(ip_pat_final, oop_final, 0, a_strat[1], 1.0, t);
        let node_util = a_strat[0] * v_draw + a_strat[1] * v_pat;
        let n = self.node(&a_key);
        n.regret[0] = (n.regret[0] + (v_draw - node_util)).max(0.0); // p_oop = 1 at root
        n.regret[1] = (n.regret[1] + (v_pat - node_util)).max(0.0);
        n.strat_sum[0] += t * a_strat[0];
        n.strat_sum[1] += t * a_strat[1];
    }

    fn avg(&self, key: &str) -> Option<[f64; 2]> {
        self.nodes.get(key).map(|n| {
            let s = n.strat_sum[0] + n.strat_sum[1];
            if s > 0.0 {
                [n.strat_sum[0] / s, n.strat_sum[1] / s]
            } else {
                [0.5, 0.5]
            }
        })
    }
}

/// Showdown value to IP for a given stake (winner takes `stake`, loser -`stake`).
fn showdown(ip: [Card; 5], oop: [Card; 5], stake: f64) -> f64 {
    let a = eval5(ip);
    let b = eval5(oop);
    if a.beats(b) {
        stake
    } else if b.beats(a) {
        -stake
    } else {
        0.0
    }
}

fn main() {
    let iters: u64 = std::env::args()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or(2_000_000);

    let mut cfr = Cfr { nodes: HashMap::new() };
    let mut rng = SplitMix64::new(0x5_0_0_2_7);
    for i in 1..=iters {
        cfr.iterate(&mut rng, i as f64);
    }

    println!("PROTOTYPE — snowing test (card-removal-aware, {iters} iters)\n");
    println!("IP draw decision — PAT (snow) frequency by hand class × blocker tier:");
    println!("  (blocker tier = # of low cards 2-7 held; higher = better snow blocker)\n");

    // collect A-infosets grouped for readability
    let classes = [
        "draw1_7", "draw1_8", "draw1_9", "draw1_rough", "draw2_strong", "draw2_weak", "draw3_plus",
        "pat7", "pat8", "pat9", "pat10",
    ];
    println!("  {:<14}{:>8}{:>8}{:>8}{:>8}{:>8}", "class", "blk0", "blk1", "blk2", "blk3", "blk4+");
    for cls in classes {
        let mut row = String::new();
        let mut any = false;
        for blk in 0..=4 {
            let key = format!("A:{cls}:{blk}");
            match cfr.avg(&key) {
                Some(s) => {
                    any = true;
                    row.push_str(&format!("{:>7.0}%", s[1] * 100.0)); // s[1] = PAT
                }
                None => row.push_str(&format!("{:>8}", "·")),
            }
        }
        if any {
            println!("  {:<14}{}", cls, row);
        }
    }

    let pnames = ["7-or-better", "8-low", "9-low", "10-low", "jack-high+", "paired/busted"];
    println!("\nIP post-draw BET% by made-strength — after PAT (snow) vs after DRAWING:");
    for (b, name) in pnames.iter().enumerate() {
        let pat = cfr.avg(&format!("B:{b}:d0")).map(|s| s[1] * 100.0);
        let drew = (1..=3)
            .filter_map(|d| cfr.avg(&format!("B:{b}:d{d}")).map(|s| s[1] * 100.0))
            .fold((0.0, 0), |(s, c), v| (s + v, c + 1));
        let drew_avg = if drew.1 > 0 { drew.0 / drew.1 as f64 } else { f64::NAN };
        println!(
            "  {:<14} pat {:>5}  drew {:>5}",
            name,
            pat.map(|v| format!("{v:.0}%")).unwrap_or("·".into()),
            if drew_avg.is_nan() { "·".into() } else { format!("{drew_avg:.0}%") }
        );
    }

    println!("\nOOP FOLD% vs a bet — when IP stood PAT vs when IP DREW (credibility of the rep):");
    for (b, name) in pnames.iter().enumerate() {
        let pat = cfr.avg(&format!("C:{b}:d0")).map(|s| s[0] * 100.0);
        let drew = (1..=3)
            .filter_map(|d| cfr.avg(&format!("C:{b}:d{d}")).map(|s| s[0] * 100.0))
            .fold((0.0, 0), |(s, c), v| (s + v, c + 1));
        let drew_avg = if drew.1 > 0 { drew.0 / drew.1 as f64 } else { f64::NAN };
        println!(
            "  {:<14} vs pat {:>5}  vs drew {:>5}",
            name,
            pat.map(|v| format!("{v:.0}%")).unwrap_or("·".into()),
            if drew_avg.is_nan() { "·".into() } else { format!("{drew_avg:.0}%") }
        );
    }

    // headline: snow = patting a drawing hand; check a couple of weak classes.
    let snow = |cls: &str| {
        (0..=4)
            .filter_map(|blk| cfr.avg(&format!("A:{cls}:{blk}")).map(|s| s[1]))
            .fold((0.0, 0), |(s, c), v| (s + v, c + 1))
    };
    let snow_avg = |cls: &str| {
        let (s, c) = snow(cls);
        if c > 0 {
            s / c as f64 * 100.0
        } else {
            0.0
        }
    };
    let bluff_pat = cfr.avg("B:5:d0").map(|s| s[1] * 100.0).unwrap_or(0.0);
    println!(
        "\nHEADLINE: snow (pat) rate — draw2_weak {:.0}%, draw3_plus {:.0}% ; bluff-bet after pat {:.0}%",
        snow_avg("draw2_weak"),
        snow_avg("draw3_plus"),
        bluff_pat
    );
    let snowed = snow_avg("draw2_weak").max(snow_avg("draw3_plus"));
    if snowed > 5.0 && bluff_pat > 10.0 {
        println!("=> SNOWING EMERGED: weak hands stand pat to rep a made hand, then bluff-bet.");
    } else {
        println!("=> still little snowing (pat rate {snowed:.0}%).");
    }
}
