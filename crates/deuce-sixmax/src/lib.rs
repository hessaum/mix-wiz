//! Multiplayer (2..=6) preflop (pre-draw) GTO solver for 2-7 Single Draw via
//! external-sampling MCCFR.
//!
//! Models the full positional pre-draw betting tree: every seat acts in turn with
//! a capped raise ladder (fold / call / raise → 3-bet / 4-bet / 5-bet-jam), so all
//! permutations of preflop action are covered. When betting closes the pot is an
//! all-in equity showdown: each active player draws optimally and the lowest hand
//! wins (one Monte-Carlo completion per terminal visit, unbiased in expectation).
//!
//! **Honest scope:** CFR in >2 players approximates a strong equilibrium (it is not
//! a provable Nash for N>2), and the all-in-equity leaf omits post-draw betting
//! (high fidelity short, approximate deep). The card deal and draws are seeded, so
//! a given (config, iters, seed) is reproducible.

use deuce_abstract::{classify, SplitMix64};
use deuce_eval::{eval5, Card};
use deuce_game::analysis::{natural_n, quick_keep};
use deuce_game::{classify_refined, Format};
use std::collections::HashMap;

pub const MAX_SEATS: usize = 6;

/// Position names for 6-max (action order UTG → BB).
pub const POSITIONS: [&str; MAX_SEATS] = ["UTG", "HJ", "CO", "BTN", "SB", "BB"];

#[derive(Clone, Copy)]
pub struct SixMaxConfig {
    pub seats: usize,
    pub eff: f64,
    pub sb: f64,
    pub bb: f64,
    pub ante: f64, // BB ante (dead, posted by BB)
    pub raise_cap: u8,
    pub format: Format,
}

impl SixMaxConfig {
    pub fn new(format: Format, seats: usize, eff: u32) -> Self {
        SixMaxConfig {
            seats,
            eff: eff as f64,
            sb: 0.5,
            bb: 1.0,
            ante: match format {
                Format::Mtt => 1.0,
                Format::Cash => 0.0,
            },
            raise_cap: 4, // open, 3bet, 4bet, 5bet-jam
            format,
        }
    }

    fn sb_seat(&self) -> usize {
        self.seats - 2
    }
    fn bb_seat(&self) -> usize {
        self.seats - 1
    }
}

const FOLD: usize = 0;
const CALL: usize = 1;
const RAISE: usize = 2;

#[derive(Clone)]
struct State {
    invested: [f64; MAX_SEATS],
    folded: [bool; MAX_SEATS],
    allin: [bool; MAX_SEATS],
    to_act: usize,
    bet_to: f64,
    raises: u8,
    num_active: usize,
    num_to_act: i32,
    history: u128,
}

impl State {
    fn root(cfg: &SixMaxConfig) -> State {
        let mut invested = [0.0; MAX_SEATS];
        invested[cfg.sb_seat()] = cfg.sb;
        invested[cfg.bb_seat()] = cfg.bb + cfg.ante; // ante folded into BB's commit
        State {
            invested,
            folded: [false; MAX_SEATS],
            allin: [false; MAX_SEATS],
            to_act: 0, // UTG
            bet_to: cfg.bb,
            raises: 0,
            num_active: cfg.seats,
            num_to_act: cfg.seats as i32,
            history: 1,
        }
    }

    fn pot(&self, cfg: &SixMaxConfig) -> f64 {
        (0..cfg.seats).map(|i| self.invested[i]).sum()
    }
}

/// Next raise "to" amount for the given raise count (capped to all-in).
fn raise_to(cfg: &SixMaxConfig, raises: u8, bet_to: f64) -> f64 {
    let target = if raises == 0 {
        2.5 // open
    } else {
        bet_to * 2.5 // each subsequent raise ~2.5x the prior "to"
    };
    target.min(cfg.eff).max(bet_to)
}

/// Legal actions at the current state (indices into [fold, call, raise]).
fn legal_actions(cfg: &SixMaxConfig, s: &State) -> Vec<usize> {
    let p = s.to_act;
    let mut acts = Vec::with_capacity(3);
    // Fold is legal unless checking is free (already matched with no bet to call).
    let facing = s.bet_to - s.invested[p];
    if facing > 1e-9 {
        acts.push(FOLD);
    }
    acts.push(CALL); // call or check
    // Raise if under the cap and there is room above the current bet.
    if s.raises < cfg.raise_cap && cfg.eff > s.bet_to + 1e-9 {
        acts.push(RAISE);
    }
    acts
}

fn next_actor(cfg: &SixMaxConfig, s: &State, from: usize) -> Option<usize> {
    for step in 1..=cfg.seats {
        let q = (from + step) % cfg.seats;
        if !s.folded[q] && !s.allin[q] {
            return Some(q);
        }
    }
    None
}

fn apply(cfg: &SixMaxConfig, s: &State, action: usize) -> State {
    let mut n = s.clone();
    let p = s.to_act;
    n.history = s.history * 4 + (action as u128 + 1);
    match action {
        FOLD => {
            n.folded[p] = true;
            n.num_active -= 1;
            n.num_to_act -= 1;
        }
        CALL => {
            let target = s.bet_to.min(cfg.eff);
            n.invested[p] = target;
            if n.invested[p] >= cfg.eff - 1e-9 {
                n.allin[p] = true;
            }
            n.num_to_act -= 1;
        }
        RAISE => {
            let to = raise_to(cfg, s.raises, s.bet_to);
            n.invested[p] = to;
            n.bet_to = to;
            n.raises += 1;
            if to >= cfg.eff - 1e-9 {
                n.allin[p] = true;
            }
            // everyone else still able to act must respond
            let mut cnt = 0i32;
            for q in 0..cfg.seats {
                if q != p && !n.folded[q] && !n.allin[q] {
                    cnt += 1;
                }
            }
            n.num_to_act = cnt;
        }
        _ => unreachable!(),
    }
    if let Some(next) = next_actor(cfg, &n, p) {
        n.to_act = next;
    }
    n
}

fn is_terminal(s: &State) -> bool {
    s.num_active <= 1 || s.num_to_act <= 0
}

/// Per-infoset MCCFR accumulators.
#[derive(Default, Clone)]
struct Node {
    regret: Vec<f64>,
    strat_sum: Vec<f64>,
}

fn regret_match(regret: &[f64]) -> Vec<f64> {
    let n = regret.len();
    let pos: Vec<f64> = regret.iter().map(|&r| r.max(0.0)).collect();
    let sum: f64 = pos.iter().sum();
    if sum > 0.0 {
        pos.iter().map(|&r| r / sum).collect()
    } else {
        vec![1.0 / n as f64; n]
    }
}

pub struct SixMaxSolver {
    cfg: SixMaxConfig,
    nodes: HashMap<(u128, u8), Node>,
}

impl SixMaxSolver {
    pub fn new(cfg: SixMaxConfig) -> Self {
        SixMaxSolver {
            cfg,
            nodes: HashMap::new(),
        }
    }

    /// Run `iters` external-sampling MCCFR iterations (alternating traverser).
    pub fn solve(&mut self, iters: u64, seed: u64) {
        let mut rng = SplitMix64::new(seed);
        for t in 0..iters {
            let hands = deal(&mut rng, self.cfg.seats);
            let buckets: Vec<u8> = hands
                .iter()
                .map(|&h| classify_refined(h).index() as u8)
                .collect();
            let traverser = (t as usize) % self.cfg.seats;
            let root = State::root(&self.cfg);
            self.es(&root, traverser, &hands, &buckets, &mut rng);
        }
    }

    fn es(
        &mut self,
        s: &State,
        traverser: usize,
        hands: &[[Card; 5]],
        buckets: &[u8],
        rng: &mut SplitMix64,
    ) -> f64 {
        if is_terminal(s) {
            return terminal_util(&self.cfg, s, traverser, hands, rng);
        }
        let p = s.to_act;
        let actions = legal_actions(&self.cfg, s);
        let na = actions.len();
        let key = (s.history, buckets[p]);

        let strat = {
            let node = self
                .nodes
                .entry(key)
                .or_insert_with(|| Node {
                    regret: vec![0.0; na],
                    strat_sum: vec![0.0; na],
                });
            if node.regret.len() != na {
                node.regret = vec![0.0; na];
                node.strat_sum = vec![0.0; na];
            }
            regret_match(&node.regret)
        };

        if p == traverser {
            let mut util = vec![0.0; na];
            let mut node_util = 0.0;
            for (i, &a) in actions.iter().enumerate() {
                let child = apply(&self.cfg, s, a);
                util[i] = self.es(&child, traverser, hands, buckets, rng);
                node_util += strat[i] * util[i];
            }
            let node = self.nodes.get_mut(&key).unwrap();
            for i in 0..na {
                node.regret[i] = (node.regret[i] + util[i] - node_util).max(0.0); // CFR+
            }
            node_util
        } else {
            // accumulate average strategy, sample one action
            {
                let node = self.nodes.get_mut(&key).unwrap();
                for i in 0..na {
                    node.strat_sum[i] += strat[i];
                }
            }
            let r = (rng.next_u64() as f64) / (u64::MAX as f64);
            let mut acc = 0.0;
            let mut chosen = na - 1;
            for i in 0..na {
                acc += strat[i];
                if r <= acc {
                    chosen = i;
                    break;
                }
            }
            let child = apply(&self.cfg, s, actions[chosen]);
            self.es(&child, traverser, hands, buckets, rng)
        }
    }

    /// Average strategy for an infoset, or `None` if unseen.
    pub fn avg_strategy(&self, history: u128, bucket: u8) -> Option<Vec<f64>> {
        self.nodes.get(&(history, bucket)).map(|n| {
            let sum: f64 = n.strat_sum.iter().sum();
            if sum > 0.0 {
                n.strat_sum.iter().map(|&x| x / sum).collect()
            } else {
                vec![1.0 / n.strat_sum.len() as f64; n.strat_sum.len()]
            }
        })
    }

    pub fn config(&self) -> &SixMaxConfig {
        &self.cfg
    }

    pub fn num_infosets(&self) -> usize {
        self.nodes.len()
    }
}

fn deal(rng: &mut SplitMix64, seats: usize) -> Vec<[Card; 5]> {
    let mut deck: Vec<Card> = (0..52u8).map(Card::from_index).collect();
    // partial Fisher-Yates for the first seats*5 cards
    let need = seats * 5;
    for i in 0..need {
        let j = i + rng.below(deck.len() - i);
        deck.swap(i, j);
    }
    (0..seats)
        .map(|s| {
            let o = s * 5;
            [deck[o], deck[o + 1], deck[o + 2], deck[o + 3], deck[o + 4]]
        })
        .collect()
}

/// Utility (bb) to `traverser` at a terminal state: a fold-out award or an
/// all-in draw showdown (one Monte-Carlo completion).
fn terminal_util(
    cfg: &SixMaxConfig,
    s: &State,
    traverser: usize,
    hands: &[[Card; 5]],
    rng: &mut SplitMix64,
) -> f64 {
    let pot = s.pot(cfg);
    if s.num_active == 1 {
        let winner = (0..cfg.seats).find(|&i| !s.folded[i]).unwrap();
        return if traverser == winner {
            pot - s.invested[traverser]
        } else {
            -s.invested[traverser]
        };
    }
    // showdown among active players: draw optimally, lowest 2-7 hand wins.
    let active: Vec<usize> = (0..cfg.seats).filter(|&i| !s.folded[i]).collect();
    // dead = all dealt cards
    let mut used = [false; 52];
    for &h in hands.iter() {
        for c in &h {
            used[c.index() as usize] = true;
        }
    }
    let mut deck: Vec<Card> = (0..52u8)
        .filter(|&i| !used[i as usize])
        .map(Card::from_index)
        .collect();
    // build keeps + counts
    let mut keeps: Vec<Vec<Card>> = Vec::new();
    let mut counts: Vec<usize> = Vec::new();
    for &i in &active {
        let n = natural_n(classify(hands[i]));
        keeps.push(quick_keep(hands[i], 5 - n));
        counts.push(n);
    }
    let total: usize = counts.iter().sum();
    for i in 0..total {
        let j = i + rng.below(deck.len() - i);
        deck.swap(i, j);
    }
    let mut off = 0;
    let mut best = u32::MAX;
    let mut codes = Vec::with_capacity(active.len());
    for k in 0..active.len() {
        let mut hand = keeps[k].clone();
        for _ in 0..counts[k] {
            hand.push(deck[off]);
            off += 1;
        }
        let code = eval5([hand[0], hand[1], hand[2], hand[3], hand[4]]).code();
        codes.push(code);
        if code < best {
            best = code;
        }
    }
    if s.folded[traverser] {
        return -s.invested[traverser];
    }
    let my_idx = active.iter().position(|&i| i == traverser).unwrap();
    let winners = codes.iter().filter(|&&c| c == best).count();
    if codes[my_idx] == best {
        pot / winners as f64 - s.invested[traverser]
    } else {
        -s.invested[traverser]
    }
}

/// The history code for the opening (RFI) decision of `seat`: all earlier seats
/// fold, then `seat` is to act. Used to read out each position's opening range.
pub fn rfi_history(seat: usize) -> u128 {
    let mut h: u128 = 1;
    for _ in 0..seat {
        h = h * 4 + (FOLD as u128 + 1);
    }
    h
}
