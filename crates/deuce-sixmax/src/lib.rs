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

use deuce_abstract::SplitMix64;
use deuce_eval::Card;
use deuce_game::{Format, Game};
use rayon::prelude::*;
use std::collections::HashMap;

/// Precomputed hand -> (refined bucket, natural draw count) lookup, indexed by the
/// colexicographic rank of the 5-card combination. Built once and shared across
/// solves so MCCFR iterations avoid re-classifying hands (the dominant cost).
pub struct BucketTable {
    bucket: Vec<u8>,
    draw_n: Vec<u8>,
    binom: [[u32; 6]; 53],
    /// hands grouped by refined bucket index, for stratified sampling.
    pools: Vec<Vec<[Card; 5]>>,
    nb: usize,
    /// Expected all-in showdown share of player 0 in a 2-way pot, indexed
    /// `[b0 * nb + b1]` (b0 = my bucket, b1 = opponent).
    eq2: Vec<f64>,
    /// Expected share of player 0 in a 3-way pot, `[(b0*nb + b1)*nb + b2]`.
    eq3: Vec<f64>,
}

impl BucketTable {
    /// Build for 2-7 (back-compat default).
    pub fn build() -> BucketTable {
        Self::build_for(&deuce_game::SevenLow)
    }

    /// Build the colex-indexed bucket + natural-draw tables and per-bucket pools
    /// for any [`Game`]. Lets the multiplayer solver run every variant.
    pub fn build_for(game: &dyn Game) -> BucketTable {
        let mut binom = [[0u32; 6]; 53];
        for n in 0..53usize {
            binom[n][0] = 1;
            for k in 1..6usize {
                let mut v = 0u64;
                if n > 0 {
                    v = binom[n - 1][k] as u64 + binom[n - 1][k - 1] as u64;
                }
                binom[n][k] = v as u32;
            }
        }
        let hands = deuce_game::all_hands(); // LEXICOGRAPHIC order
        // (pre-bucket, natural-draw, colex rank) per hand.
        let pairs: Vec<(u8, u8, u32)> = hands
            .par_iter()
            .map(|&h| {
                let pre = game.pre_bucket(h);
                let n = game.natural_draw(pre) as u8;
                (pre as u8, n, colex_rank(&h, &binom) as u32)
            })
            .collect();
        // Scatter bucket/draw_n by COLEX rank so `bucket_of`/`draw_n_of` (which look
        // up by colex5) read the right hand. (Indexing a lex-ordered table by colex
        // silently returns a different hand's bucket — a real bug fixed here.)
        let mut bucket = vec![0u8; hands.len()];
        let mut draw_n = vec![0u8; hands.len()];
        for (i, &(pre, n, cx)) in pairs.iter().enumerate() {
            let _ = i;
            bucket[cx as usize] = pre;
            draw_n[cx as usize] = n;
        }
        let nb = game.num_pre();
        // pools grouped by the TRUE per-hand pre-bucket.
        let mut pools: Vec<Vec<[Card; 5]>> = vec![Vec::new(); nb];
        for (h, &(pre, _, _)) in hands.iter().zip(pairs.iter()) {
            pools[pre as usize].push(*h);
        }
        // Precompute exact (low-variance) all-in showdown shares so the solver's
        // leaf is a deterministic lookup (faster + better convergence + de-biased
        // best-response certificate).
        let (eq2, eq3) = precompute_equity(game, &pools, nb);
        BucketTable {
            bucket,
            draw_n,
            binom,
            pools,
            nb,
            eq2,
            eq3,
        }
    }

    /// Expected showdown share of `me` (the first bucket) vs the `others`' buckets
    /// (≤2), from the precomputed tables. Panics for >3-way showdowns: the equity
    /// tables only cover 2/3-way, and silently returning a uniform split would
    /// corrupt every all-in EV. All shipped configs gate the pot to ≤3 entrants
    /// via `SixMaxConfig::with_max_in(3)`; extend `precompute_equity` before
    /// lifting that cap.
    #[inline]
    fn share_of(&self, me: u8, others: &[u8]) -> f64 {
        match others.len() {
            0 => 1.0,
            1 => self.eq2[me as usize * self.nb + others[0] as usize],
            2 => {
                let i = (me as usize * self.nb + others[0] as usize) * self.nb + others[1] as usize;
                self.eq3[i]
            }
            n => panic!(
                "share_of: {}-way showdown but equity tables only cover 2/3-way; \
                 cap entrants with SixMaxConfig::with_max_in(3) or extend precompute_equity",
                n + 1
            ),
        }
    }

    pub fn num_buckets(&self) -> usize {
        self.pools.len()
    }

    /// Prior probability of each pre-bucket (combinatorial weight = pool fraction).
    pub fn pre_prior(&self) -> Vec<f64> {
        let total: usize = self.pools.iter().map(|p| p.len()).sum();
        self.pools
            .iter()
            .map(|p| p.len() as f64 / total as f64)
            .collect()
    }

    #[inline]
    fn colex(&self, hand: &[Card; 5]) -> usize {
        colex_rank(hand, &self.binom)
    }

    #[inline]
    pub fn bucket_of(&self, hand: &[Card; 5]) -> u8 {
        self.bucket[self.colex(hand)]
    }
    #[inline]
    pub fn draw_n_of(&self, hand: &[Card; 5]) -> usize {
        self.draw_n[self.colex(hand)] as usize
    }
}

/// Colex rank of a 5-card hand (sorted raw indices), matching the scatter-built
/// bucket/draw_n tables.
#[inline]
fn colex_rank(hand: &[Card; 5], binom: &[[u32; 6]; 53]) -> usize {
    let mut idx = [
        hand[0].index() as usize,
        hand[1].index() as usize,
        hand[2].index() as usize,
        hand[3].index() as usize,
        hand[4].index() as usize,
    ];
    idx.sort_unstable();
    let mut r = 0u32;
    for k in 0..5 {
        r += binom[idx[k]][k + 1];
    }
    r as usize
}

/// Precompute expected 2-way and 3-way all-in showdown shares per bucket combo by
/// sampling disjoint hands from the pools, drawing each per the game's policy, and
/// awarding via `game.award`. Deterministic (fixed seed), parallel over cells.
fn precompute_equity(game: &dyn Game, pools: &[Vec<[Card; 5]>], nb: usize) -> (Vec<f64>, Vec<f64>) {
    const S2: usize = 1500;
    const S3: usize = 900;

    // natural draw count per bucket (precomputed once; avoids re-classifying hands)
    let ndraw: Vec<usize> = (0..nb).map(|b| game.natural_draw(b)).collect();
    // draw `n` cards onto the kept base (n known from the dealt bucket, not re-classified)
    let draw_and_final = |hand: [Card; 5], n: usize, deck: &[Card], off: &mut usize| -> [Card; 5] {
        let mut h = game.keep_given_draw(hand, n);
        for _ in 0..n {
            h.push(deck[*off]);
            *off += 1;
        }
        [h[0], h[1], h[2], h[3], h[4]]
    };

    // 2-way
    let eq2: Vec<f64> = (0..nb * nb)
        .into_par_iter()
        .map(|idx| {
            let (b0, b1) = (idx / nb, idx % nb);
            if pools[b0].is_empty() || pools[b1].is_empty() {
                return 0.5;
            }
            let mut rng = SplitMix64::new(0xEC_0000 ^ idx as u64);
            let mut acc = 0.0;
            let mut counted = 0u32;
            for _ in 0..S2 {
                let h0 = pools[b0][rng.below(pools[b0].len())];
                let mut used = [false; 52];
                for c in &h0 {
                    used[c.index() as usize] = true;
                }
                let mut h1 = None;
                for _ in 0..64 {
                    let c = pools[b1][rng.below(pools[b1].len())];
                    if c.iter().all(|x| !used[x.index() as usize]) {
                        h1 = Some(c);
                        break;
                    }
                }
                let Some(h1) = h1 else { continue }; // skip rare unfillable combo
                counted += 1;
                for c in &h1 {
                    used[c.index() as usize] = true;
                }
                let mut deck: Vec<Card> = (0..52u8)
                    .filter(|&i| !used[i as usize])
                    .map(Card::from_index)
                    .collect();
                let total = ndraw[b0] + ndraw[b1];
                for i in 0..total {
                    let j = i + rng.below(deck.len() - i);
                    deck.swap(i, j);
                }
                let mut off = 0;
                let f0 = draw_and_final(h0, ndraw[b0], &deck, &mut off);
                let f1 = draw_and_final(h1, ndraw[b1], &deck, &mut off);
                acc += game.award(&[f0, f1])[0];
            }
            if counted == 0 {
                0.5
            } else {
                acc / counted as f64
            }
        })
        .collect();

    // 3-way
    let eq3: Vec<f64> = (0..nb * nb * nb)
        .into_par_iter()
        .map(|idx| {
            let b0 = idx / (nb * nb);
            let b1 = (idx / nb) % nb;
            let b2 = idx % nb;
            if pools[b0].is_empty() || pools[b1].is_empty() || pools[b2].is_empty() {
                return 1.0 / 3.0;
            }
            let mut rng = SplitMix64::new(0xE3_0000 ^ idx as u64);
            let mut acc = 0.0;
            let mut counted = 0u32;
            for _ in 0..S3 {
                let h0 = pools[b0][rng.below(pools[b0].len())];
                let mut used = [false; 52];
                for c in &h0 {
                    used[c.index() as usize] = true;
                }
                // bounded rejection: skip the rare combo that can't be filled disjointly
                let pick = |pool: &[[Card; 5]], used: &mut [bool; 52], rng: &mut SplitMix64| {
                    for _ in 0..64 {
                        let c = pool[rng.below(pool.len())];
                        if c.iter().all(|x| !used[x.index() as usize]) {
                            for x in &c {
                                used[x.index() as usize] = true;
                            }
                            return Some(c);
                        }
                    }
                    None
                };
                let (Some(h1), Some(h2)) =
                    (pick(&pools[b1], &mut used, &mut rng), pick(&pools[b2], &mut used, &mut rng))
                else {
                    continue;
                };
                counted += 1;
                let mut deck: Vec<Card> = (0..52u8)
                    .filter(|&i| !used[i as usize])
                    .map(Card::from_index)
                    .collect();
                let total = ndraw[b0] + ndraw[b1] + ndraw[b2];
                for i in 0..total {
                    let j = i + rng.below(deck.len() - i);
                    deck.swap(i, j);
                }
                let mut off = 0;
                let f0 = draw_and_final(h0, ndraw[b0], &deck, &mut off);
                let f1 = draw_and_final(h1, ndraw[b1], &deck, &mut off);
                let f2 = draw_and_final(h2, ndraw[b2], &deck, &mut off);
                acc += game.award(&[f0, f1, f2])[0];
            }
            if counted == 0 {
                1.0 / 3.0
            } else {
                acc / counted as f64
            }
        })
        .collect();

    (eq2, eq3)
}

pub const MAX_SEATS: usize = 8;

/// Position names for 6-max (kept for back-compat with existing callers).
pub const POSITIONS: [&str; 6] = ["UTG", "HJ", "CO", "BTN", "SB", "BB"];

/// Position names for an `n`-handed table (action order, UTG → BB). Short-handed
/// tables take the last `seats` of the full order, so 3-max = BTN/SB/BB, 4-max =
/// CO/BTN/SB/BB, etc. (Previously underflowed for seats < 6.)
pub fn position_names(seats: usize) -> Vec<String> {
    let all = ["UTG", "UTG1", "UTG2", "HJ", "CO", "BTN", "SB", "BB"];
    let n = seats.clamp(2, all.len());
    all[all.len() - n..].iter().map(|s| s.to_string()).collect()
}

#[derive(Clone, Copy)]
pub struct SixMaxConfig {
    pub seats: usize,
    pub eff: f64,
    pub sb: f64,
    pub bb: f64,
    pub ante: f64, // big-blind ante: DEAD money posted by the BB (not live commit)
    /// Allow open-limping (call when no one has raised). Enabled for MTT, where the
    /// dead ante makes completing the blind correct; disabled for cash (no ante).
    pub allow_limp: bool,
    pub raise_cap: u8,
    /// Max players allowed to voluntarily enter the pot (cap on multiway showdown).
    pub max_in: u8,
    pub format: Format,
    /// Multi-size bet lattice (kept as fixed arrays so the config stays `Copy`).
    /// Open "to" amounts (bb); 3-bet/4-bet multipliers on the current bet level.
    /// Each size caps to all-in when it exceeds the stack (so short stacks collapse
    /// to a jam); the 5-bet is always all-in. Lattice: 2 opens + 2 three-bets +
    /// single 4-bet (balances size-vs-size richness against tree size / convergence).
    pub open_to: [f64; 2],
    /// Deployed single open size (bb) per seat: when `> 0`, that seat opens to this
    /// one size (plus a jam) instead of the `open_to` lattice. Used to ship the GTO
    /// per-position winning sizes. 0 = fall back to `open_to`.
    pub open_size_by_seat: [f64; MAX_SEATS],
    /// Open-jam (first-in all-in) is offered as an opening size only when the
    /// effective stack is at most this many bb. Deeper than this, open-jamming is
    /// ~always -EV: it contributes nothing to a sane strategy and its high-variance
    /// branch slows convergence and leaves erratic per-class frequencies. Gating it
    /// out at depth yields a clean fold/raise open and lower real-game exploitability.
    /// Re-raise jams (3-bet/4-bet/5-bet up the ladder) are unaffected.
    pub open_jam_max_bb: f64,
    pub threebet_mult: [f64; 2],
    pub fourbet_mult: [f64; 1],
    /// When true (deep stacks only), the leaf is replaced by a real draw + ≤3-way
    /// post-draw betting round (each active player draws {pat,1,2,3}; one post-draw
    /// bet size + jam), solved over real cards. Default false = all-in equity leaf.
    pub post_draw: bool,
    /// Post-draw bet size as a fraction of the pot.
    pub post_bet_frac: f64,
}

impl SixMaxConfig {
    pub fn new(format: Format, seats: usize, eff: u32) -> Self {
        SixMaxConfig {
            seats,
            eff: eff as f64,
            sb: 0.5,
            bb: 1.0,
            ante: match format {
                Format::Mtt => 1.5, // 1.5bb big-blind ante (dead) + the 1bb blind
                Format::Cash => 0.0,
            },
            // Limping is OFF: with the all-in-equity leaf it degenerates (the nuts
            // trap-limp, since raising can't extract value without post-draw betting).
            // The dead-ante fix below is what correctly widens BB/blind defense. Re-enable
            // only alongside a converged multiway post-draw engine. (`with_limp` can flip it.)
            allow_limp: false,
            raise_cap: 4, // open, 3bet, 4bet, 5bet-jam
            max_in: seats as u8, // default: no cap (full table can enter)
            format,
            open_to: [2.0, 3.0],
            open_size_by_seat: [0.0; MAX_SEATS],
            // Open-jam is a real opening size only in push/fold territory (≤30bb);
            // beyond that it's noise (see open_jam_max_bb docs). 0 = jam at any depth.
            open_jam_max_bb: 30.0,
            threebet_mult: [2.5, 3.5],
            fourbet_mult: [2.5],
            post_draw: false,
            post_bet_frac: 0.75,
        }
    }

    /// Set the maximum number of players that may see the draw (multiway cap).
    pub fn with_max_in(mut self, m: u8) -> Self {
        self.max_in = m;
        self
    }

    /// Deploy a single GTO open size (bb) per seat (0 entries fall back to `open_to`).
    /// Each set seat then opens to {that size, jam} instead of the 2/3 lattice.
    pub fn with_open_sizes(mut self, sizes: [f64; MAX_SEATS]) -> Self {
        self.open_size_by_seat = sizes;
        self
    }

    /// Enable the real draw + post-draw betting round (deep stacks only).
    pub fn with_post_draw(mut self, on: bool) -> Self {
        self.post_draw = on;
        self
    }

    /// Enable open-limping. Only sound WITH post-draw betting (the all-in-equity leaf
    /// makes limping degenerate — the nuts trap-limp). Off by default.
    pub fn with_limp(mut self, on: bool) -> Self {
        self.allow_limp = on;
        self
    }

    /// Whether a real post-draw betting round applies at this depth (needs chips
    /// behind, mirroring the heads-up engine's ≥50bb gate).
    fn post_draw_active(&self) -> bool {
        self.post_draw && self.eff >= 50.0
    }

    fn sb_seat(&self) -> usize {
        self.seats - 2
    }
    fn bb_seat(&self) -> usize {
        self.seats - 1
    }
    /// Dead money a seat posted that is NOT part of its live commit: the BB's ante.
    /// Charged against that seat's net at terminals (it's already in the pot).
    fn ante_of(&self, seat: usize) -> f64 {
        if seat == self.bb_seat() {
            self.ante
        } else {
            0.0
        }
    }
}

const FOLD: usize = 0;
const CALL: usize = 1;
/// Raise actions are `RAISE0, RAISE0+1, ...` — one per legal bet size at the node.
const RAISE0: usize = 2;
/// Maximum distinct raise sizes offered at any single node.
const MAX_RAISE_SIZES: usize = 4;
/// History radix: each action appends `history*RADIX + (action+1)`. Must exceed the
/// largest action index (`RAISE0 + MAX_RAISE_SIZES - 1`) plus the +1 offset.
const RADIX: u128 = 8;

// ---- post-draw subgame (draw decisions + a ≤3-way betting round) ----
const NUM_DRAW: usize = 4; // pat / draw1 / draw2 / draw3
const PHASE_DRAW: u8 = 0;
const PHASE_BET: u8 = 1;
const PFOLD: usize = 0; // post-draw fold
const PCALLCHK: usize = 1; // post-draw call (facing a bet) or check (not facing)
const PBET: usize = 2; // post-draw bet (not facing) or raise-jam (facing)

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
    /// Bitmask of seats that have voluntarily entered the pot (called a bet or
    /// raised); used to cap how many players can see the draw.
    in_mask: u32,
    n_in: u8,
}


impl State {
    fn root(cfg: &SixMaxConfig) -> State {
        let mut invested = [0.0; MAX_SEATS];
        invested[cfg.sb_seat()] = cfg.sb;
        invested[cfg.bb_seat()] = cfg.bb; // LIVE blind only; the ante is dead (see pot)
        // When limping is on, the BB will see limped multiway pots for free, so count
        // it as in-pot from the start to keep the ≤max_in showdown cap honest. Cash
        // (no limp) starts with an empty in-mask exactly as before.
        let (in_mask, n_in): (u32, u8) = if cfg.allow_limp {
            (1u32 << cfg.bb_seat(), 1)
        } else {
            (0, 0)
        };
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
            in_mask,
            n_in,
        }
    }

    fn pot(&self, cfg: &SixMaxConfig) -> f64 {
        (0..cfg.seats).map(|i| self.invested[i]).sum::<f64>() + cfg.ante
    }
}

/// The legal raise "to" amounts at a node, by raise count: opens use the absolute
/// `open_to` lattice; 3-bets/4-bets multiply the current bet level; 5-bet+ is a jam.
/// Each size caps to all-in and duplicates collapse, so short stacks reduce to a
/// single jam. Returns a stack buffer + count (no allocation in the hot loop).
fn raise_targets(cfg: &SixMaxConfig, raises: u8, bet_to: f64, seat: usize) -> ([f64; MAX_RAISE_SIZES], usize) {
    let mut out = [0.0f64; MAX_RAISE_SIZES];
    let mut n = 0usize;
    // raw candidate "to" amounts for this raise level (before cap/dedup).
    let mut raw = [0.0f64; MAX_RAISE_SIZES];
    let mut rn = 0usize;
    match raises {
        0 => {
            let deployed = seat < MAX_SEATS && cfg.open_size_by_seat[seat] > 0.0;
            if deployed {
                // ship the GTO winning size for this seat (plus a jam).
                raw[rn] = cfg.open_size_by_seat[seat];
                rn += 1;
            } else {
                for &s in cfg.open_to.iter() {
                    raw[rn] = s;
                    rn += 1;
                }
            }
            // open-jam (all-in) is a real opening size only in push/fold territory;
            // deeper than `open_jam_max_bb` it's ~always -EV and only pollutes
            // convergence, so gate it out of the open action set. At short stacks the
            // cap/dedup below collapses it into the small open when they coincide.
            if cfg.eff <= cfg.open_jam_max_bb + 1e-9 {
                raw[rn] = cfg.eff;
                rn += 1;
            }
        }
        1 => for &m in cfg.threebet_mult.iter() {
            raw[rn] = bet_to * m;
            rn += 1;
        },
        2 => for &m in cfg.fourbet_mult.iter() {
            raw[rn] = bet_to * m;
            rn += 1;
        },
        _ => {
            raw[0] = cfg.eff; // 5-bet jam
            rn = 1;
        }
    }
    for i in 0..rn {
        let t = raw[i].min(cfg.eff);
        if t > bet_to + 1e-9 {
            let mut dup = false;
            for k in 0..n {
                if (out[k] - t).abs() < 1e-6 {
                    dup = true;
                    break;
                }
            }
            if !dup && n < MAX_RAISE_SIZES {
                out[n] = t;
                n += 1;
            }
        }
    }
    // sort ascending (n ≤ 3)
    for a in 0..n {
        for b in (a + 1)..n {
            if out[b] < out[a] {
                out.swap(a, b);
            }
        }
    }
    (out, n)
}

/// Legal actions at the current state (indices into [fold, call, raise]).
///
/// Open-limping is disallowed (no GTO 2-7 open-limps): when no one has raised yet,
/// a non-big-blind player may only fold or raise. The big blind with its option
/// may check (call) or raise. Once there is a raise, calling is allowed normally.
fn legal_actions(cfg: &SixMaxConfig, s: &State) -> Vec<usize> {
    let p = s.to_act;
    let mut acts = Vec::with_capacity(3);
    let facing = s.bet_to - s.invested[p];
    let no_raise_yet = s.raises == 0;
    let is_bb = p == cfg.bb_seat();

    // ≤MAX_IN players may enter the pot: a not-yet-entered player blocked by the
    // cap can only fold (they cannot become the 4th to see the draw).
    let already_in = s.in_mask & (1 << p) != 0;
    let capped = !already_in && s.n_in >= cfg.max_in;

    if facing > 1e-9 {
        acts.push(FOLD);
    }
    if capped {
        // must fold when facing a bet; if somehow not facing one, check is forced.
        if facing <= 1e-9 {
            acts.push(CALL);
        }
        return acts;
    }
    // CALL/check. An open-limp (no raise yet, non-BB completing the blind) is allowed
    // only when limping is enabled (MTT, where the dead ante makes it correct); the
    // BB's option (check) and a normal call facing a raise are always allowed.
    let open_limp = no_raise_yet && !is_bb;
    if !open_limp || cfg.allow_limp {
        acts.push(CALL);
    }
    // Raise: one action per legal bet size, if under the cap and there is room.
    if s.raises < cfg.raise_cap && cfg.eff > s.bet_to + 1e-9 {
        let (_, nt) = raise_targets(cfg, s.raises, s.bet_to, s.to_act);
        for j in 0..nt {
            acts.push(RAISE0 + j);
        }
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

/// State of the post-draw subgame (draw decisions, then a ≤3-way betting round).
/// Carries preflop `invested` so the pot and showdown payoffs are correct.
#[derive(Clone)]
struct PostState {
    folded: [bool; MAX_SEATS],
    invested: [f64; MAX_SEATS],
    /// Post-draw action order (active seats, SB-first); fixed for the subgame.
    order: Vec<usize>,
    phase: u8,
    cursor: usize, // draw phase: index in `order` of the next player to draw
    to_act: usize, // bet phase: seat to act
    bet_to: f64,   // current bet level (starts at the matched preflop amount)
    raises: u8,
    num_to_act: i32,
    num_active: usize,
    history: u128,
    draw_off: usize, // cursor into the post-draw deck stock
}

impl PostState {
    /// Build from a preflop "betting closed" state (all active players matched).
    fn enter(cfg: &SixMaxConfig, s: &State) -> PostState {
        let sb = cfg.sb_seat();
        let mut order = Vec::new();
        for k in 0..cfg.seats {
            let seat = (sb + k) % cfg.seats;
            if !s.folded[seat] {
                order.push(seat);
            }
        }
        PostState {
            folded: s.folded,
            invested: s.invested,
            order,
            phase: PHASE_DRAW,
            cursor: 0,
            to_act: 0,
            bet_to: s.bet_to, // all active matched this amount
            raises: 0,
            num_to_act: 0,
            num_active: s.num_active,
            history: s.history,
            draw_off: 0,
        }
    }

    fn pot(&self, cfg: &SixMaxConfig) -> f64 {
        self.invested[..cfg.seats].iter().sum::<f64>() + cfg.ante
    }

    /// Acting seat `order[cursor]` draws `k`: advance to the next drawer, or open
    /// the betting round once everyone has drawn.
    fn after_draw(&self, cfg: &SixMaxConfig, k: usize) -> PostState {
        let mut n = self.clone();
        n.history = self.history * RADIX + (k as u128 + 1);
        n.draw_off += k;
        n.cursor += 1;
        if n.cursor >= n.order.len() {
            n.phase = PHASE_BET;
            n.to_act = n.order[0]; // SB-first
            n.num_to_act = n.num_active as i32;
        }
        n
    }

    /// Legal post-draw betting actions (constants) for the seat to act.
    fn post_legal(&self, cfg: &SixMaxConfig) -> Vec<usize> {
        let p = self.to_act;
        let facing = self.bet_to - self.invested[p];
        let mut acts = Vec::with_capacity(3);
        if facing > 1e-9 {
            acts.push(PFOLD);
        }
        acts.push(PCALLCHK); // call (facing) or check (not facing)
        if self.raises < 2 && cfg.eff > self.bet_to + 1e-9 {
            acts.push(PBET); // bet (not facing) or raise-jam (facing)
        }
        acts
    }

    fn next_in_order(&self) -> usize {
        let idx = self.order.iter().position(|&x| x == self.to_act).unwrap();
        for step in 1..=self.order.len() {
            let q = self.order[(idx + step) % self.order.len()];
            if !self.folded[q] {
                return q;
            }
        }
        self.to_act
    }

    fn post_apply(&self, cfg: &SixMaxConfig, action: usize) -> PostState {
        let mut n = self.clone();
        let p = self.to_act;
        n.history = self.history * RADIX + (action as u128 + 1);
        match action {
            PFOLD => {
                n.folded[p] = true;
                n.num_active -= 1;
                n.num_to_act -= 1;
            }
            PCALLCHK => {
                n.invested[p] = self.bet_to.min(cfg.eff);
                n.num_to_act -= 1;
            }
            _ => {
                // PBET: a fresh bet (not facing) or a raise-to-jam (facing).
                let facing = self.bet_to - self.invested[p];
                let to = if facing > 1e-9 {
                    cfg.eff // raise = jam (bounds the post-draw tree)
                } else {
                    (self.invested[p] + cfg.post_bet_frac * self.pot(cfg)).min(cfg.eff)
                };
                n.invested[p] = to;
                n.bet_to = to;
                n.raises += 1;
                let mut cnt = 0i32;
                for &q in &self.order {
                    if q != p && !n.folded[q] {
                        cnt += 1;
                    }
                }
                n.num_to_act = cnt;
            }
        }
        n.to_act = n.next_in_order();
        n
    }
}

/// Apply draw action `k` to `hand`, drawing the first `k` cards of `stock`.
fn draw_hand(game: &dyn Game, hand: [Card; 5], k: usize, stock: &[Card]) -> [Card; 5] {
    if k == 0 {
        return hand;
    }
    let kept = game.keep_given_draw(hand, k); // 5-k cards
    let mut out = [hand[0]; 5];
    for (i, &c) in kept.iter().enumerate() {
        out[i] = c;
    }
    for i in 0..k {
        out[kept.len() + i] = stock[i];
    }
    out
}

/// Sample an action index from a strategy distribution.
fn sample_idx(strat: &[f64], rng: &mut SplitMix64) -> usize {
    let r = (rng.next_u64() as f64) / (u64::MAX as f64);
    let mut acc = 0.0;
    for (i, &p) in strat.iter().enumerate() {
        acc += p;
        if r <= acc {
            return i;
        }
    }
    strat.len() - 1
}

fn apply(cfg: &SixMaxConfig, s: &State, action: usize) -> State {
    let mut n = s.clone();
    let p = s.to_act;
    n.history = s.history * RADIX + (action as u128 + 1);
    match action {
        FOLD => {
            n.folded[p] = true;
            n.num_active -= 1;
            n.num_to_act -= 1;
            // With limping, the in-pot count tracks LIVE committed players (so the
            // ≤max_in showdown cap stays correct when an entrant later folds). Cash
            // keeps the original entry-only counting (untouched).
            if cfg.allow_limp && n.in_mask & (1 << p) != 0 {
                n.in_mask &= !(1 << p);
                n.n_in -= 1;
            }
        }
        CALL => {
            let facing = s.bet_to - s.invested[p];
            let target = s.bet_to.min(cfg.eff);
            n.invested[p] = target;
            if n.invested[p] >= cfg.eff - 1e-9 {
                n.allin[p] = true;
            }
            // calling a live bet is a voluntary entry into the pot
            if facing > 1e-9 && n.in_mask & (1 << p) == 0 {
                n.in_mask |= 1 << p;
                n.n_in += 1;
            }
            n.num_to_act -= 1;
        }
        a => {
            // RAISE0 + j : the j-th legal bet size at this node.
            let j = a - RAISE0;
            let (tgts, nt) = raise_targets(cfg, s.raises, s.bet_to, s.to_act);
            let to = tgts[j.min(nt.saturating_sub(1))];
            n.invested[p] = to;
            n.bet_to = to;
            n.raises += 1;
            if to >= cfg.eff - 1e-9 {
                n.allin[p] = true;
            }
            if n.in_mask & (1 << p) == 0 {
                n.in_mask |= 1 << p;
                n.n_in += 1;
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

pub struct SixMaxSolver<'a> {
    cfg: SixMaxConfig,
    nodes: HashMap<(u128, u8), Node>,
    game: &'a dyn Game,
    /// Sum of Linear-CFR+ iteration weights, for the average-regret bound.
    total_weight: f64,
}

impl<'a> SixMaxSolver<'a> {
    pub fn new(cfg: SixMaxConfig, game: &'a dyn Game) -> Self {
        SixMaxSolver {
            cfg,
            nodes: HashMap::new(),
            game,
            total_weight: 0.0,
        }
    }

    /// Mean per-seat average-regret bound (mbb), covering ALL nodes (preflop +
    /// post-draw). Each seat traverses ~`W/seats` of the total iteration weight
    /// `W = Σ_t w_t`, so its folk bound is `seat_sumᵢ / (W/seats)` and the mean
    /// over seats is `(1/seats)·Σᵢ seat_sumᵢ·seats/W = Σ_I maxₐ R⁺(I,a) / W`.
    /// (The previous `/(W·seats)` normalization understated this by ×seats.)
    /// → 0 as the solver converges. Used as the convergence figure for post-draw
    /// solves (the sampled best-response is impractical through that subgame);
    /// valid only together with the importance-weighted stratified sampling in
    /// [`SixMaxSolver::solve`].
    pub fn regret_bound_mbb(&self) -> f64 {
        if self.total_weight <= 0.0 {
            return f64::INFINITY;
        }
        let mut sum = 0.0;
        for n in self.nodes.values() {
            let mx = n.regret.iter().cloned().fold(0.0f64, f64::max);
            sum += mx;
        }
        (sum / self.total_weight) * 1000.0
    }

    pub fn game(&self) -> &dyn Game {
        self.game
    }

    /// Run `iters` external-sampling MCCFR iterations.
    ///
    /// Uses **importance-weighted stratified traverser-bucket sampling**: the
    /// traverser rotates over seats and its private hand is forced to cycle
    /// uniformly over all buckets, so rare-but-strong classes (e.g. pat 7s, 0.16%
    /// of hands) train as often as common ones. Forcing the bucket skews every
    /// visit frequency away from the deal distribution, so each iteration's
    /// accumulator increments (traverser regrets AND opponents' strat_sum) are
    /// reweighted by the likelihood ratio `p(bucket)·|nonempty|`; every
    /// expectation then matches vanilla external sampling, which is what makes
    /// the folk-theorem bound in [`Self::regret_bound_mbb`] and the average
    /// strategy unbiased. Within one traverser infoset the factor is constant,
    /// so regret-matching's strategy trajectory there is unchanged — the
    /// correction fixes the cross-bucket bookkeeping (the reported bound and the
    /// opponent-side average-strategy weighting), not the exploration benefit.
    pub fn solve(&mut self, table: &BucketTable, iters: u64, seed: u64) {
        let mut rng = SplitMix64::new(seed);
        let nb = table.num_buckets();
        // Some games have unreachable pre-buckets (e.g. Archie's "made 6-low + pair":
        // a made low has five distinct ranks, so it can never be paired). Stratified
        // traverser-bucket sampling must cycle over only the NON-EMPTY pools — an empty
        // pool has no hand to force-deal, and asking for one divides by zero in
        // `deal_stratified`. For games whose every bucket is populated this list is
        // `0..nb` in order, so behavior (and output) is byte-identical.
        let nonempty: Vec<usize> = (0..nb).filter(|&b| !table.pools[b].is_empty()).collect();
        let prior = table.pre_prior();
        for t in 0..iters {
            let traverser = (t as usize) % self.cfg.seats;
            let target_bucket = nonempty[((t as usize) / self.cfg.seats) % nonempty.len()];
            let (hands, deck) =
                deal_stratified(&mut rng, self.cfg.seats, traverser, target_bucket, table);
            let buckets: Vec<u8> = hands.iter().map(|h| table.bucket_of(h)).collect();
            let root = State::root(&self.cfg);
            // Linear CFR+: weight iteration t's contribution by (t+1), which makes
            // later (better-trained) iterations dominate and accelerates
            // convergence on the rarely-reached late-position nodes.
            let weight = (t + 1) as f64;
            // total_weight stays the sum of the NOMINAL weights: the importance
            // factor below corrects each increment's expectation, so the folk
            // bound's denominator is Σ w_t, not Σ w_t·iw_t.
            self.total_weight += weight;
            // Likelihood ratio of the forced traverser bucket vs the deal prior
            // (uniform over `nonempty` ⇒ ratio = p(b)·|nonempty|).
            let iw = prior[target_bucket] * nonempty.len() as f64;
            self.es(&root, traverser, &hands, &buckets, &deck, table, weight * iw, &mut rng);
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn es(
        &mut self,
        s: &State,
        traverser: usize,
        hands: &[[Card; 5]],
        buckets: &[u8],
        deck: &[Card],
        table: &BucketTable,
        weight: f64,
        rng: &mut SplitMix64,
    ) -> f64 {
        if is_terminal(s) {
            // Real post-draw subgame (deep stacks, ≥2 players in) replaces the
            // all-in equity leaf when enabled.
            if self.cfg.post_draw_active() && s.num_active >= 2 && s.num_to_act <= 0 {
                let ps = PostState::enter(&self.cfg, s);
                return self.es_post(&ps, traverser, hands, deck, table, weight, rng);
            }
            return terminal_util(self.game, &self.cfg, s, traverser, hands, table, rng);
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
                util[i] = self.es(&child, traverser, hands, buckets, deck, table, weight, rng);
                node_util += strat[i] * util[i];
            }
            let node = self.nodes.get_mut(&key).unwrap();
            for i in 0..na {
                // Linear CFR+: weight the regret increment by the iteration weight.
                node.regret[i] = (node.regret[i] + weight * (util[i] - node_util)).max(0.0);
            }
            node_util
        } else {
            // accumulate average strategy (linear-weighted), sample one action
            {
                let node = self.nodes.get_mut(&key).unwrap();
                for i in 0..na {
                    node.strat_sum[i] += weight * strat[i];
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
            self.es(&child, traverser, hands, buckets, deck, table, weight, rng)
        }
    }

    /// External-sampling MCCFR over the post-draw subgame (draw decisions + a ≤3-way
    /// post-draw betting round + real-card showdown). `hands` are the live hands
    /// (updated as players draw); `deck` is the post-draw card stock.
    #[allow(clippy::too_many_arguments)]
    fn es_post(
        &mut self,
        ps: &PostState,
        traverser: usize,
        hands: &[[Card; 5]],
        deck: &[Card],
        table: &BucketTable,
        weight: f64,
        rng: &mut SplitMix64,
    ) -> f64 {
        // terminal: only one player left (others folded post-draw), or betting closed.
        if ps.num_active == 1 {
            let w = (0..self.cfg.seats).find(|&i| !ps.folded[i]).unwrap();
            let pot = ps.pot(&self.cfg);
            let mine = ps.invested[traverser] + self.cfg.ante_of(traverser);
            return if traverser == w { pot - mine } else { -mine };
        }
        if ps.phase == PHASE_BET && ps.num_to_act <= 0 {
            return self.post_showdown(ps, traverser, hands);
        }

        if ps.phase == PHASE_DRAW {
            let p = ps.order[ps.cursor];
            let pre_b = table.bucket_of(&hands[p]);
            let na = NUM_DRAW; // pat/1/2/3
            let key = (ps.history, pre_b);
            let strat = self.node_strat(key, na);
            if p == traverser {
                let mut util = [0.0f64; NUM_DRAW];
                let mut node_util = 0.0;
                for k in 0..na {
                    let nh = draw_hand(self.game, hands[p], k, &deck[ps.draw_off..]);
                    let mut nhands = hands.to_vec();
                    nhands[p] = nh;
                    let nps = ps.after_draw(&self.cfg, k);
                    util[k] = self.es_post(&nps, traverser, &nhands, deck, table, weight, rng);
                    node_util += strat[k] * util[k];
                }
                self.update_regret(key, na, &util, node_util, weight);
                node_util
            } else {
                self.accumulate_strat(key, na, &strat, weight);
                let k = sample_idx(&strat, rng);
                let nh = draw_hand(self.game, hands[p], k, &deck[ps.draw_off..]);
                let mut nhands = hands.to_vec();
                nhands[p] = nh;
                let nps = ps.after_draw(&self.cfg, k);
                self.es_post(&nps, traverser, &nhands, deck, table, weight, rng)
            }
        } else {
            // post-draw betting
            let p = ps.to_act;
            let post_b = self.game.post_bucket(hands[p]) as u8;
            let actions = ps.post_legal(&self.cfg);
            let na = actions.len();
            let key = (ps.history, post_b);
            let strat = self.node_strat(key, na);
            if p == traverser {
                let mut util = vec![0.0f64; na];
                let mut node_util = 0.0;
                for (i, &a) in actions.iter().enumerate() {
                    let nps = ps.post_apply(&self.cfg, a);
                    util[i] = self.es_post(&nps, traverser, hands, deck, table, weight, rng);
                    node_util += strat[i] * util[i];
                }
                self.update_regret(key, na, &util, node_util, weight);
                node_util
            } else {
                self.accumulate_strat(key, na, &strat, weight);
                let i = sample_idx(&strat, rng);
                let nps = ps.post_apply(&self.cfg, actions[i]);
                self.es_post(&nps, traverser, hands, deck, table, weight, rng)
            }
        }
    }

    /// Real-card showdown at the end of the post-draw round: split the pot by
    /// `game.award` over the active players' final hands.
    fn post_showdown(&self, ps: &PostState, traverser: usize, hands: &[[Card; 5]]) -> f64 {
        let pot = ps.pot(&self.cfg);
        let mine = ps.invested[traverser] + self.cfg.ante_of(traverser);
        let actives: Vec<usize> = (0..self.cfg.seats).filter(|&i| !ps.folded[i]).collect();
        let finals: Vec<[Card; 5]> = actives.iter().map(|&i| hands[i]).collect();
        let shares = self.game.award(&finals);
        if let Some(pos) = actives.iter().position(|&i| i == traverser) {
            shares[pos] * pot - mine
        } else {
            -mine
        }
    }

    // --- small node-table helpers shared by es_post ---
    fn node_strat(&mut self, key: (u128, u8), na: usize) -> Vec<f64> {
        let node = self.nodes.entry(key).or_insert_with(|| Node {
            regret: vec![0.0; na],
            strat_sum: vec![0.0; na],
        });
        if node.regret.len() != na {
            node.regret = vec![0.0; na];
            node.strat_sum = vec![0.0; na];
        }
        regret_match(&node.regret)
    }
    fn update_regret(&mut self, key: (u128, u8), na: usize, util: &[f64], node_util: f64, weight: f64) {
        let node = self.nodes.get_mut(&key).unwrap();
        for i in 0..na {
            node.regret[i] = (node.regret[i] + weight * (util[i] - node_util)).max(0.0);
        }
    }
    fn accumulate_strat(&mut self, key: (u128, u8), na: usize, strat: &[f64], weight: f64) {
        let node = self.nodes.get_mut(&key).unwrap();
        for i in 0..na {
            node.strat_sum[i] += weight * strat[i];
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

    /// Average strategy at an infoset for a given number of legal actions; falls
    /// back to uniform if the node was never visited (deep/rare nodes).
    fn sigma(&self, history: u128, bucket: u8, na: usize) -> Vec<f64> {
        match self.avg_strategy(history, bucket) {
            Some(s) if s.len() == na => s,
            _ => vec![1.0 / na as f64; na],
        }
    }
}

/// Expected payoff (bb) to `seat` at a terminal state for a fixed deal, averaging
/// the all-in draw showdown over `r` completions (fold-outs are exact).
fn expected_terminal(
    game: &dyn Game,
    cfg: &SixMaxConfig,
    s: &State,
    seat: usize,
    hands: &[[Card; 5]],
    table: &BucketTable,
    rng: &mut SplitMix64,
    r: usize,
) -> f64 {
    if s.num_active == 1 {
        let winner = (0..cfg.seats).find(|&i| !s.folded[i]).unwrap();
        let pot = s.pot(cfg);
        let mine = s.invested[seat] + cfg.ante_of(seat);
        return if seat == winner { pot - mine } else { -mine };
    }
    if s.folded[seat] {
        return -(s.invested[seat] + cfg.ante_of(seat));
    }
    let _ = r; // leaf is exact (precomputed table); no averaging needed
    terminal_util(game, cfg, s, seat, hands, table, rng)
}

/// Sample one action index from a strategy vector with `rng`.
#[inline]
fn sample_action(sig: &[f64], rng: &mut SplitMix64) -> usize {
    let x = (rng.next_u64() as f64) / (u64::MAX as f64);
    let mut acc = 0.0;
    for (i, &p) in sig.iter().enumerate() {
        acc += p;
        if x <= acc {
            return i;
        }
    }
    sig.len() - 1
}

/// Value to `br_seat` best-responding while OPPONENTS are **sampled** from their
/// average strategy (local best response). The BR seat expands+maximizes its own
/// actions (few per path); opponents sample one action, so cost is O(depth) not
/// O(tree). The all-in leaf is exact (precomputed), so there is no leaf noise.
/// When post-draw is enabled, the evaluation descends into the real post-draw
/// subgame (draw decisions + betting + real-card showdown) exactly like `es`,
/// using `deck` as the draw stock.
#[allow(clippy::too_many_arguments)]
fn br_value(
    cfg: &SixMaxConfig,
    solver: &SixMaxSolver,
    s: &State,
    br_seat: usize,
    buckets: &[u8],
    hands: &[[Card; 5]],
    deck: &[Card],
    table: &BucketTable,
    rng: &mut SplitMix64,
    r: usize,
) -> f64 {
    if is_terminal(s) {
        // Mirror `es`: the post-draw subgame replaces the all-in equity leaf.
        if cfg.post_draw_active() && s.num_active >= 2 && s.num_to_act <= 0 {
            let ps = PostState::enter(cfg, s);
            return br_value_post(cfg, solver, &ps, br_seat, hands, deck, table, rng, r);
        }
        return expected_terminal(solver.game(), cfg, s, br_seat, hands, table, rng, r);
    }
    let p = s.to_act;
    let actions = legal_actions(cfg, s);
    let na = actions.len();
    if p == br_seat {
        // estimate each action by averaging r opponent-sampled rollouts, then max
        // (the averaging curbs the max-over-noisy-estimates upward bias).
        let reps = r.max(1);
        let mut best = f64::NEG_INFINITY;
        for &a in &actions {
            let mut acc = 0.0;
            for _ in 0..reps {
                let child = apply(cfg, s, a);
                acc += br_value(cfg, solver, &child, br_seat, buckets, hands, deck, table, rng, r);
            }
            let v = acc / reps as f64;
            if v > best {
                best = v;
            }
        }
        best
    } else {
        let sig = solver.sigma(s.history, buckets[p], na);
        let chosen = sample_action(&sig, rng);
        let child = apply(cfg, s, actions[chosen]);
        br_value(cfg, solver, &child, br_seat, buckets, hands, deck, table, rng, r)
    }
}

/// `br_value` through the post-draw subgame: the BR seat maximizes over its draw
/// counts and betting actions (averaging `r` opponent-sampled rollouts each);
/// opponents draw/bet by sampling their average strategy. Read-only mirror of
/// `es_post` (same keys: draw nodes by pre-bucket, betting nodes by post-bucket).
#[allow(clippy::too_many_arguments)]
fn br_value_post(
    cfg: &SixMaxConfig,
    solver: &SixMaxSolver,
    ps: &PostState,
    br_seat: usize,
    hands: &[[Card; 5]],
    deck: &[Card],
    table: &BucketTable,
    rng: &mut SplitMix64,
    r: usize,
) -> f64 {
    if ps.num_active == 1 {
        let w = (0..cfg.seats).find(|&i| !ps.folded[i]).unwrap();
        let pot = ps.pot(cfg);
        let mine = ps.invested[br_seat] + cfg.ante_of(br_seat);
        return if br_seat == w { pot - mine } else { -mine };
    }
    if ps.phase == PHASE_BET && ps.num_to_act <= 0 {
        return solver.post_showdown(ps, br_seat, hands);
    }
    if ps.phase == PHASE_DRAW {
        let p = ps.order[ps.cursor];
        let pre_b = table.bucket_of(&hands[p]);
        if p == br_seat {
            let reps = r.max(1);
            let mut best = f64::NEG_INFINITY;
            for k in 0..NUM_DRAW {
                let nh = draw_hand(solver.game(), hands[p], k, &deck[ps.draw_off..]);
                let mut nhands = hands.to_vec();
                nhands[p] = nh;
                let nps = ps.after_draw(cfg, k);
                let mut acc = 0.0;
                for _ in 0..reps {
                    acc += br_value_post(cfg, solver, &nps, br_seat, &nhands, deck, table, rng, r);
                }
                let v = acc / reps as f64;
                if v > best {
                    best = v;
                }
            }
            best
        } else {
            let sig = solver.sigma(ps.history, pre_b, NUM_DRAW);
            let k = sample_action(&sig, rng);
            let nh = draw_hand(solver.game(), hands[p], k, &deck[ps.draw_off..]);
            let mut nhands = hands.to_vec();
            nhands[p] = nh;
            let nps = ps.after_draw(cfg, k);
            br_value_post(cfg, solver, &nps, br_seat, &nhands, deck, table, rng, r)
        }
    } else {
        let p = ps.to_act;
        let post_b = solver.game().post_bucket(hands[p]) as u8;
        let actions = ps.post_legal(cfg);
        let na = actions.len();
        if p == br_seat {
            let reps = r.max(1);
            let mut best = f64::NEG_INFINITY;
            for &a in &actions {
                let mut acc = 0.0;
                for _ in 0..reps {
                    let nps = ps.post_apply(cfg, a);
                    acc += br_value_post(cfg, solver, &nps, br_seat, hands, deck, table, rng, r);
                }
                let v = acc / reps as f64;
                if v > best {
                    best = v;
                }
            }
            best
        } else {
            let sig = solver.sigma(ps.history, post_b, na);
            let i = sample_action(&sig, rng);
            let nps = ps.post_apply(cfg, actions[i]);
            br_value_post(cfg, solver, &nps, br_seat, hands, deck, table, rng, r)
        }
    }
}

/// Value to `seat` under the all-average profile for a fixed deal: every player
/// (including `seat`) samples from the average strategy. Over many deals the mean
/// is the seat's expected value under the solved profile. Descends into the real
/// post-draw subgame when enabled (mirroring `es`/`br_value`).
#[allow(clippy::too_many_arguments)]
fn avg_value(
    cfg: &SixMaxConfig,
    solver: &SixMaxSolver,
    s: &State,
    seat: usize,
    buckets: &[u8],
    hands: &[[Card; 5]],
    deck: &[Card],
    table: &BucketTable,
    rng: &mut SplitMix64,
    r: usize,
) -> f64 {
    if is_terminal(s) {
        if cfg.post_draw_active() && s.num_active >= 2 && s.num_to_act <= 0 {
            let ps = PostState::enter(cfg, s);
            return avg_value_post(cfg, solver, &ps, seat, hands, deck, table, rng);
        }
        return expected_terminal(solver.game(), cfg, s, seat, hands, table, rng, r);
    }
    let p = s.to_act;
    let actions = legal_actions(cfg, s);
    let na = actions.len();
    let sig = solver.sigma(s.history, buckets[p], na);
    let chosen = sample_action(&sig, rng);
    let child = apply(cfg, s, actions[chosen]);
    avg_value(cfg, solver, &child, seat, buckets, hands, deck, table, rng, r)
}

/// `avg_value` through the post-draw subgame: every seat samples its average
/// strategy for draws and bets; real-card showdown at the end.
#[allow(clippy::too_many_arguments)]
fn avg_value_post(
    cfg: &SixMaxConfig,
    solver: &SixMaxSolver,
    ps: &PostState,
    seat: usize,
    hands: &[[Card; 5]],
    deck: &[Card],
    table: &BucketTable,
    rng: &mut SplitMix64,
) -> f64 {
    if ps.num_active == 1 {
        let w = (0..cfg.seats).find(|&i| !ps.folded[i]).unwrap();
        let pot = ps.pot(cfg);
        let mine = ps.invested[seat] + cfg.ante_of(seat);
        return if seat == w { pot - mine } else { -mine };
    }
    if ps.phase == PHASE_BET && ps.num_to_act <= 0 {
        return solver.post_showdown(ps, seat, hands);
    }
    if ps.phase == PHASE_DRAW {
        let p = ps.order[ps.cursor];
        let pre_b = table.bucket_of(&hands[p]);
        let sig = solver.sigma(ps.history, pre_b, NUM_DRAW);
        let k = sample_action(&sig, rng);
        let nh = draw_hand(solver.game(), hands[p], k, &deck[ps.draw_off..]);
        let mut nhands = hands.to_vec();
        nhands[p] = nh;
        let nps = ps.after_draw(cfg, k);
        avg_value_post(cfg, solver, &nps, seat, &nhands, deck, table, rng)
    } else {
        let p = ps.to_act;
        let post_b = solver.game().post_bucket(hands[p]) as u8;
        let actions = ps.post_legal(cfg);
        let sig = solver.sigma(ps.history, post_b, actions.len());
        let i = sample_action(&sig, rng);
        let nps = ps.post_apply(cfg, actions[i]);
        avg_value_post(cfg, solver, &nps, seat, hands, deck, table, rng)
    }
}

/// Per-seat ε-Nash certificate: the best-response gain (bb) of each seat against
/// the others' average strategies, estimated by Monte-Carlo over `deals` random
/// deals (the all-in leaf averaged over `r` draw completions per terminal).
///
/// Returns `(max_eps, per_seat_eps)` in big blinds. A small max ε certifies the
/// profile is an approximate Nash equilibrium: no seat can unilaterally gain more
/// than ~ε bb by deviating. (This is an exact-tree best response with a sampled
/// chance/showdown leaf, so ε is an MC estimate, not an a-priori bound.)
pub fn exploitability(
    solver: &SixMaxSolver,
    table: &BucketTable,
    deals: usize,
    r: usize,
    seed: u64,
) -> (f64, Vec<f64>) {
    use rayon::prelude::*;
    let cfg = *solver.config();
    // Parallel over deals; each deal seeds its own RNG by index for determinism.
    let per_deal: Vec<Vec<f64>> = (0..deals)
        .into_par_iter()
        .map(|d| {
            let mut rng = SplitMix64::new(seed ^ (d as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15));
            let (hands, deck) = deal_random(&mut rng, cfg.seats);
            let buckets: Vec<u8> = hands.iter().map(|h| table.bucket_of(h)).collect();
            (0..cfg.seats)
                .map(|seat| {
                    let root = State::root(&cfg);
                    let br =
                        br_value(&cfg, solver, &root, seat, &buckets, &hands, &deck, table, &mut rng, r);
                    let root2 = State::root(&cfg);
                    let av =
                        avg_value(&cfg, solver, &root2, seat, &buckets, &hands, &deck, table, &mut rng, r);
                    br - av
                })
                .collect()
        })
        .collect();
    let mut sum = vec![0.0f64; cfg.seats];
    for row in &per_deal {
        for (i, &v) in row.iter().enumerate() {
            sum[i] += v;
        }
    }
    let per: Vec<f64> = sum.iter().map(|&s| s / deals as f64).collect();
    let max = per.iter().cloned().fold(0.0f64, f64::max);
    (max, per)
}

/// Sequential ε-Nash certificate (no internal rayon), for use inside a parallel
/// batch of solves where nested parallelism is undesirable.
pub fn exploitability_seq(
    solver: &SixMaxSolver,
    table: &BucketTable,
    deals: usize,
    r: usize,
    seed: u64,
) -> (f64, Vec<f64>) {
    let cfg = *solver.config();
    let mut sum = vec![0.0f64; cfg.seats];
    for d in 0..deals {
        let mut rng = SplitMix64::new(seed ^ (d as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15));
        let (hands, deck) = deal_random(&mut rng, cfg.seats);
        let buckets: Vec<u8> = hands.iter().map(|h| table.bucket_of(h)).collect();
        for seat in 0..cfg.seats {
            let root = State::root(&cfg);
            let br = br_value(&cfg, solver, &root, seat, &buckets, &hands, &deck, table, &mut rng, r);
            let root2 = State::root(&cfg);
            let av = avg_value(&cfg, solver, &root2, seat, &buckets, &hands, &deck, table, &mut rng, r);
            sum[seat] += br - av;
        }
    }
    let per: Vec<f64> = sum.iter().map(|&s| s / deals as f64).collect();
    let max = per.iter().cloned().fold(0.0f64, f64::max);
    (max, per)
}

/// Deal `seats` random hands (no stratification) plus the remaining shuffled
/// stock (the post-draw draw deck), for unbiased exploitability sampling. The
/// WHOLE deck is shuffled so the stock is uniform, not the ordered tail.
fn deal_random(rng: &mut SplitMix64, seats: usize) -> (Vec<[Card; 5]>, Vec<Card>) {
    let mut deck: Vec<Card> = (0..52u8).map(Card::from_index).collect();
    for i in 0..deck.len() - 1 {
        let j = i + rng.below(deck.len() - i);
        deck.swap(i, j);
    }
    let hands = (0..seats)
        .map(|s| {
            let o = s * 5;
            [deck[o], deck[o + 1], deck[o + 2], deck[o + 3], deck[o + 4]]
        })
        .collect();
    let rest: Vec<Card> = deck[seats * 5..].to_vec();
    (hands, rest)
}

/// Deal `seats` hands: the traverser's hand is forced to be a random member of
/// `target_bucket`'s pool; the other seats are dealt randomly from the remainder.
fn deal_stratified(
    rng: &mut SplitMix64,
    seats: usize,
    traverser: usize,
    target_bucket: usize,
    table: &BucketTable,
) -> (Vec<[Card; 5]>, Vec<Card>) {
    let mut used = [false; 52];
    let mut hands = vec![[Card::from_index(0); 5]; seats];

    let pool = &table.pools[target_bucket];
    let th = pool[rng.below(pool.len())];
    for c in &th {
        used[c.index() as usize] = true;
    }
    hands[traverser] = th;

    let mut deck: Vec<Card> = (0..52u8)
        .filter(|&i| !used[i as usize])
        .map(Card::from_index)
        .collect();
    // full shuffle so both the dealt hands and the post-draw stock are random.
    for i in 0..deck.len().saturating_sub(1) {
        let j = i + rng.below(deck.len() - i);
        deck.swap(i, j);
    }
    let mut off = 0;
    for s in 0..seats {
        if s == traverser {
            continue;
        }
        hands[s] = [deck[off], deck[off + 1], deck[off + 2], deck[off + 3], deck[off + 4]];
        off += 5;
    }
    // remaining cards are the live post-draw stock.
    let rest: Vec<Card> = deck[off..].to_vec();
    (hands, rest)
}

/// Utility (bb) to `traverser` at a terminal state: a fold-out award or an
/// all-in draw showdown (one Monte-Carlo completion), generic over the game.
/// Each active player draws via `game.keep_given_draw` and the pot is split by
/// `game.award` (single-winner or split-pot).
fn terminal_util(
    game: &dyn Game,
    cfg: &SixMaxConfig,
    s: &State,
    traverser: usize,
    hands: &[[Card; 5]],
    table: &BucketTable,
    rng: &mut SplitMix64,
) -> f64 {
    let pot = s.pot(cfg);
    let mine = s.invested[traverser] + cfg.ante_of(traverser);
    if s.num_active == 1 {
        let winner = (0..cfg.seats).find(|&i| !s.folded[i]).unwrap();
        return if traverser == winner { pot - mine } else { -mine };
    }
    if s.folded[traverser] {
        return -mine;
    }
    let _ = (game, rng); // exact leaf below uses the precomputed table, no sampling
    // all-in showdown among active players (≤ MAX_IN of them): exact expected share
    // from the precomputed equity table keyed by pre-buckets.
    let me = table.bucket_of(&hands[traverser]);
    let others: Vec<u8> = (0..cfg.seats)
        .filter(|&i| i != traverser && !s.folded[i])
        .map(|i| table.bucket_of(&hands[i]))
        .collect();
    table.share_of(me, &others) * pot - mine
}

/// The history code for the opening (RFI) decision of `seat`: all earlier seats
/// fold, then `seat` is to act. Used to read out each position's opening range.
pub fn rfi_history(seat: usize) -> u128 {
    let mut h: u128 = 1;
    for _ in 0..seat {
        h = h * RADIX + (FOLD as u128 + 1);
    }
    h
}

/// Population-weighted open-size distribution for one opening position.
pub struct OpenSizing {
    pub position: String,
    pub sizes_bb: Vec<f64>,  // candidate open "to" amounts (bb), ascending
    pub size_freq: Vec<f64>, // fraction of ALL hands opened to each size
    pub fold_freq: f64,
    pub limp_freq: f64,
}

/// For each opener (UTG..SB), the population-weighted frequency of opening to each
/// candidate size (and folding / limping). Reads the solved RFI node strategies.
/// The node action layout is `[fold, (limp?), raise sizes...]`, so the raises are the
/// last `ns` entries; sizes are ascending so `size_freq[j]` matches `sizes_bb[j]`.
pub fn open_size_distribution(solver: &SixMaxSolver, table: &BucketTable) -> Vec<OpenSizing> {
    let cfg = *solver.config();
    let prior = table.pre_prior();
    let positions = position_names(cfg.seats);
    let mut out = Vec::new();
    for seat in 0..cfg.seats.saturating_sub(1) {
        let (sizes, ns) = raise_targets(&cfg, 0, cfg.bb, seat);
        let hist = rfi_history(seat);
        let mut size_freq = vec![0.0f64; ns];
        let (mut fold_freq, mut limp_freq) = (0.0f64, 0.0f64);
        for (b, &w) in prior.iter().enumerate() {
            let Some(s) = solver.avg_strategy(hist, b as u8) else { continue };
            let na = s.len();
            if na < ns + 1 {
                continue;
            }
            fold_freq += w * s[0];
            for k in 1..(na - ns) {
                limp_freq += w * s[k]; // open-limp (MTT only)
            }
            for j in 0..ns {
                size_freq[j] += w * s[na - ns + j];
            }
        }
        out.push(OpenSizing {
            position: positions.get(seat).cloned().unwrap_or_default(),
            sizes_bb: sizes[..ns].to_vec(),
            size_freq,
            fold_freq,
            limp_freq,
        });
    }
    out
}

/// Build a history code from an in-order sequence of action constants.
pub fn node_history(actions: &[usize]) -> u128 {
    let mut h: u128 = 1;
    for &a in actions {
        h = h * RADIX + (a as u128 + 1);
    }
    h
}

/// History for the node where `responder` faces the **canonical** open (the first
/// open size, `RAISE0`) from `opener`, everyone between folding. Used for the
/// size-collapsed `vs_open` summary read-out; the full size detail lives in `tree`.
pub fn vs_open_history(opener: usize, responder: usize) -> u128 {
    let mut acts = Vec::new();
    for _ in 0..opener {
        acts.push(FOLD);
    }
    acts.push(RAISE0); // opener opens (canonical size)
    for _ in (opener + 1)..responder {
        acts.push(FOLD);
    }
    node_history(&acts)
}

/// Action constants (exposed for read-out / labeling).
pub const A_FOLD: usize = FOLD;
pub const A_CALL: usize = CALL;
/// The canonical (first) raise action constant.
pub const A_RAISE: usize = RAISE0;

/// One legal action at a preflop decision node (in `legal_actions` order, which
/// matches the order of [`SixMaxSolver::avg_strategy`]'s returned vector).
#[derive(Clone, Debug)]
pub struct PreflopAction {
    /// "fold" | "check" | "call" | "raise" | "allin".
    pub kind: String,
    /// The "to" amount in bb (call/check = current bet level; raise = next size).
    pub size_bb: f64,
    /// History code of the child node reached by taking this action.
    pub child: u128,
}

/// A reachable decision node (one acting seat facing the current line). Covers the
/// preflop tree and, when post-draw is enabled, the draw + post-draw betting tree.
#[derive(Clone, Debug)]
pub struct PreflopNode {
    pub history: u128,
    pub seat: usize,
    pub bet_to: f64,
    pub raises: u8,
    pub actions: Vec<PreflopAction>,
    /// "pre" (keyed by pre-bucket: preflop betting + draw decisions) or "post"
    /// (keyed by post/made-hand bucket: post-draw betting).
    pub stage: &'static str,
}

/// Enumerate every reachable preflop **decision** node for `cfg` (the full action
/// rotation tree under the ≤`max_in` cap and raise cap). Each node carries its
/// acting seat and its legal actions with sizes and child-history pointers, so a
/// UI can walk the tree and a solver read-out can attach each node's strategy.
/// Terminal nodes are not emitted (they have no decision).
pub fn enumerate_preflop_tree(cfg: &SixMaxConfig) -> Vec<PreflopNode> {
    let mut out = Vec::new();
    let root = State::root(cfg);
    walk(cfg, &root, &mut out);
    out
}

fn walk(cfg: &SixMaxConfig, s: &State, out: &mut Vec<PreflopNode>) {
    if is_terminal(s) {
        // continue into the post-draw subgame when enabled (deep, ≥2 in, none all-in)
        if cfg.post_draw_active()
            && s.num_active >= 2
            && s.num_to_act <= 0
            && (0..cfg.seats).all(|i| s.folded[i] || !s.allin[i])
        {
            walk_post(cfg, &PostState::enter(cfg, s), out);
        }
        return;
    }
    let p = s.to_act;
    let legal = legal_actions(cfg, s);
    if legal.is_empty() {
        return;
    }
    let facing = s.bet_to - s.invested[p];
    let mut actions = Vec::with_capacity(legal.len());
    let mut children = Vec::with_capacity(legal.len());
    for &a in &legal {
        let child = apply(cfg, s, a);
        let (kind, size) = match a {
            FOLD => ("fold".to_string(), 0.0),
            CALL => {
                let k = if facing > 1e-9 { "call" } else { "check" };
                (k.to_string(), s.bet_to.min(cfg.eff))
            }
            _ => {
                let j = a - RAISE0;
                let (tgts, nt) = raise_targets(cfg, s.raises, s.bet_to, s.to_act);
                let to = tgts[j.min(nt.saturating_sub(1))];
                let k = if to >= cfg.eff - 1e-9 { "allin" } else { "raise" };
                (k.to_string(), to)
            }
        };
        actions.push(PreflopAction {
            kind,
            size_bb: size,
            child: child.history,
        });
        children.push(child);
    }
    out.push(PreflopNode {
        history: s.history,
        seat: p,
        bet_to: s.bet_to,
        raises: s.raises,
        actions,
        stage: "pre",
    });
    for c in &children {
        walk(cfg, c, out);
    }
}

/// Enumerate the post-draw public tree (draw decisions, then a ≤3-way betting
/// round). Draw nodes key by pre-bucket ("pre"); betting nodes key by the made-hand
/// post-bucket ("post").
fn walk_post(cfg: &SixMaxConfig, ps: &PostState, out: &mut Vec<PreflopNode>) {
    if ps.num_active == 1 {
        return; // fold-out terminal
    }
    if ps.phase == PHASE_BET && ps.num_to_act <= 0 {
        return; // showdown terminal
    }
    if ps.phase == PHASE_DRAW {
        let seat = ps.order[ps.cursor];
        let mut actions = Vec::with_capacity(NUM_DRAW);
        let mut kids = Vec::with_capacity(NUM_DRAW);
        for k in 0..NUM_DRAW {
            let n = ps.after_draw(cfg, k);
            actions.push(PreflopAction {
                kind: ["pat", "draw1", "draw2", "draw3"][k].to_string(),
                size_bb: k as f64,
                child: n.history,
            });
            kids.push(n);
        }
        out.push(PreflopNode {
            history: ps.history,
            seat,
            bet_to: 0.0,
            raises: 0,
            actions,
            stage: "pre", // draw decision keyed by pre-bucket
        });
        for n in &kids {
            walk_post(cfg, n, out);
        }
    } else {
        let seat = ps.to_act;
        let facing = ps.bet_to - ps.invested[seat];
        let legal = ps.post_legal(cfg);
        let mut actions = Vec::with_capacity(legal.len());
        let mut kids = Vec::with_capacity(legal.len());
        for &a in &legal {
            let n = ps.post_apply(cfg, a);
            let (kind, size) = match a {
                PFOLD => ("fold".to_string(), 0.0),
                PCALLCHK => {
                    let k = if facing > 1e-9 { "call" } else { "check" };
                    (k.to_string(), ps.bet_to)
                }
                _ => {
                    let to = if facing > 1e-9 {
                        cfg.eff
                    } else {
                        (ps.invested[seat] + cfg.post_bet_frac * ps.pot(cfg)).min(cfg.eff)
                    };
                    let k = if to >= cfg.eff - 1e-9 { "allin" } else { "bet" };
                    (k.to_string(), to)
                }
            };
            actions.push(PreflopAction { kind, size_bb: size, child: n.history });
            kids.push(n);
        }
        out.push(PreflopNode {
            history: ps.history,
            seat,
            bet_to: ps.bet_to,
            raises: ps.raises,
            actions,
            stage: "post", // betting decision keyed by made-hand bucket
        });
        for n in &kids {
            walk_post(cfg, n, out);
        }
    }
}

/// Reach-guided enumeration: emit each decision node (with all its actions), but
/// only descend into children whose **public-line reach** ≥ `thr`. `mix(history,
/// is_post, n)` returns the population-weighted action mix at a node (the caller
/// supplies it from the solved strategy). This keeps the post-draw tree small
/// (only realistic lines) instead of the full ~1.2M-node enumeration.
/// `thr_pre` bounds the preflop tree (keep realistic lines); `thr_post` (much
/// lower) bounds the post-draw subgame of each kept preflop close, so the bounded
/// draw + betting tree is retained even though its per-line reach is small.
pub fn enumerate_pruned(
    cfg: &SixMaxConfig,
    thr_pre: f64,
    thr_post: f64,
    mix: &dyn Fn(u128, bool, usize) -> Vec<f64>,
) -> Vec<PreflopNode> {
    let mut out = Vec::new();
    let root = State::root(cfg);
    walk_pruned(cfg, &root, 1.0, thr_pre, thr_post, mix, &mut out);
    out
}

fn walk_pruned(
    cfg: &SixMaxConfig,
    s: &State,
    reach: f64,
    thr: f64,
    thr_post: f64,
    mix: &dyn Fn(u128, bool, usize) -> Vec<f64>,
    out: &mut Vec<PreflopNode>,
) {
    if is_terminal(s) {
        if cfg.post_draw_active()
            && s.num_active >= 2
            && s.num_to_act <= 0
            && (0..cfg.seats).all(|i| s.folded[i] || !s.allin[i])
        {
            walk_post_pruned(cfg, &PostState::enter(cfg, s), reach, thr_post, mix, out);
        }
        return;
    }
    let p = s.to_act;
    let legal = legal_actions(cfg, s);
    if legal.is_empty() {
        return;
    }
    let facing = s.bet_to - s.invested[p];
    let m = mix(s.history, false, legal.len());
    let mut actions = Vec::with_capacity(legal.len());
    let mut kids: Vec<(State, f64)> = Vec::with_capacity(legal.len());
    for (idx, &a) in legal.iter().enumerate() {
        let child = apply(cfg, s, a);
        let (kind, size) = match a {
            FOLD => ("fold".to_string(), 0.0),
            CALL => {
                let k = if facing > 1e-9 { "call" } else { "check" };
                (k.to_string(), s.bet_to.min(cfg.eff))
            }
            _ => {
                let j = a - RAISE0;
                let (tgts, nt) = raise_targets(cfg, s.raises, s.bet_to, s.to_act);
                let to = tgts[j.min(nt.saturating_sub(1))];
                let k = if to >= cfg.eff - 1e-9 { "allin" } else { "raise" };
                (k.to_string(), to)
            }
        };
        actions.push(PreflopAction { kind, size_bb: size, child: child.history });
        kids.push((child, reach * m.get(idx).copied().unwrap_or(0.0)));
    }
    out.push(PreflopNode {
        history: s.history,
        seat: p,
        bet_to: s.bet_to,
        raises: s.raises,
        actions,
        stage: "pre",
    });
    for (c, cr) in kids {
        if cr >= thr {
            walk_pruned(cfg, &c, cr, thr, thr_post, mix, out);
        }
    }
}

fn walk_post_pruned(
    cfg: &SixMaxConfig,
    ps: &PostState,
    reach: f64,
    thr: f64,
    mix: &dyn Fn(u128, bool, usize) -> Vec<f64>,
    out: &mut Vec<PreflopNode>,
) {
    if ps.num_active == 1 || (ps.phase == PHASE_BET && ps.num_to_act <= 0) {
        return;
    }
    if ps.phase == PHASE_DRAW {
        let seat = ps.order[ps.cursor];
        let m = mix(ps.history, false, NUM_DRAW);
        let mut actions = Vec::with_capacity(NUM_DRAW);
        let mut kids = Vec::with_capacity(NUM_DRAW);
        for k in 0..NUM_DRAW {
            let n = ps.after_draw(cfg, k);
            actions.push(PreflopAction {
                kind: ["pat", "draw1", "draw2", "draw3"][k].to_string(),
                size_bb: k as f64,
                child: n.history,
            });
            kids.push((n, reach * m.get(k).copied().unwrap_or(0.0)));
        }
        out.push(PreflopNode {
            history: ps.history,
            seat,
            bet_to: 0.0,
            raises: 0,
            actions,
            stage: "pre",
        });
        for (n, cr) in kids {
            if cr >= thr {
                walk_post_pruned(cfg, &n, cr, thr, mix, out);
            }
        }
    } else {
        let seat = ps.to_act;
        let facing = ps.bet_to - ps.invested[seat];
        let legal = ps.post_legal(cfg);
        let m = mix(ps.history, true, legal.len());
        let mut actions = Vec::with_capacity(legal.len());
        let mut kids = Vec::with_capacity(legal.len());
        for (idx, &a) in legal.iter().enumerate() {
            let n = ps.post_apply(cfg, a);
            let (kind, size) = match a {
                PFOLD => ("fold".to_string(), 0.0),
                PCALLCHK => {
                    let k = if facing > 1e-9 { "call" } else { "check" };
                    (k.to_string(), ps.bet_to)
                }
                _ => {
                    let to = if facing > 1e-9 {
                        cfg.eff
                    } else {
                        (ps.invested[seat] + cfg.post_bet_frac * ps.pot(cfg)).min(cfg.eff)
                    };
                    let k = if to >= cfg.eff - 1e-9 { "allin" } else { "bet" };
                    (k.to_string(), to)
                }
            };
            actions.push(PreflopAction { kind, size_bb: size, child: n.history });
            kids.push((n, reach * m.get(idx).copied().unwrap_or(0.0)));
        }
        out.push(PreflopNode {
            history: ps.history,
            seat,
            bet_to: ps.bet_to,
            raises: ps.raises,
            actions,
            stage: "post",
        });
        for (n, cr) in kids {
            if cr >= thr {
                walk_post_pruned(cfg, &n, cr, thr, mix, out);
            }
        }
    }
}

#[cfg(test)]
mod bucket_consistency_test {
    use super::*;
    #[test]
    fn bucket_of_matches_pre_bucket() {
        let g = deuce_game::FiveLow;
        let table = BucketTable::build_for(&g);
        let hands = deuce_game::all_hands();
        let mut bad = 0;
        for i in (0..hands.len()).step_by(4999) {
            if table.bucket_of(&hands[i]) as usize != g.pre_bucket(hands[i]) {
                bad += 1;
            }
        }
        eprintln!("bucket_of mismatches (a5): {bad}");
        assert_eq!(bad, 0, "deuce-sixmax bucket_of is scrambled");
    }
}
