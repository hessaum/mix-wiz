//! Heads-up external-sampling MCCFR over **real cards**.
//!
//! Unlike the vector-CFR engine (`deuce-solver`), which carries independent
//! per-player bucket-reach vectors and a card-removal-free equity leaf, this
//! solver samples a real deal from a shared 52-card deck every iteration. Card
//! removal is therefore present everywhere: in which (hero, villain) hand pairs
//! co-occur (range distortion), in the draws (you can't draw a card someone
//! holds), and in the exact showdown. This is what lets *blocker-aware snowing*
//! emerge — the effect the vector engine structurally cannot represent.
//!
//! Strategies are still keyed by a finite abstraction (so they generalize and the
//! tables stay small), but the abstraction for the draw and post-draw decisions is
//! refined with a **blocker tier** (how many cards in the snow-relevant region the
//! holding contains), so the solver can snow more with good blockers. The betting
//! tree mirrors `deuce-game::tree_build` exactly (same sizes, same ladder), so
//! results are directly comparable to the production vector-CFR ranges.

use deuce_eval::Card;
use deuce_game::config::{BetSizes, Format, Spot, BB_ANTE, BIG_BLIND, SMALL_BLIND};
use deuce_game::game::Game;
use rand::Rng;
use rand::SeedableRng;
use rand_chacha::ChaCha8Rng;
use rayon::prelude::*;
use serde::Serialize;
use std::collections::BTreeMap;
use std::sync::Arc;

const OPENER: usize = 0;
const BB: usize = 1;
const EPS: f64 = 1e-6;
/// Draw actions: pat(0), draw1, draw2, draw3.
const NUM_DRAW: usize = 4;
/// Blocker tiers (0..=4, the last meaning "4 or more").
pub const NBLK: usize = 5;

/// How the blocker tier is computed for a game (which cards remove opponent outs).
#[derive(Clone, Copy)]
pub enum BlkKind {
    /// 2-7 / Badeucy: low cards 2..=7 block opponent lows.
    Deuce,
    /// A-5 / Badacey: wheel cards A,2,3,4,5.
    AceFive,
    /// 5-card high: high cards T..A block opponent's high hands.
    High,
}

impl BlkKind {
    pub fn of_slug(slug: &str) -> BlkKind {
        match slug {
            "a5" | "badacey" | "archie" => BlkKind::AceFive,
            "high" => BlkKind::High,
            _ => BlkKind::Deuce,
        }
    }

    /// Blocker tier of a holding, capped to `NBLK-1`.
    pub fn tier(self, hand: [Card; 5]) -> usize {
        let in_region = |r: u8| match self {
            BlkKind::Deuce => (2..=7).contains(&r),
            BlkKind::AceFive => r == 14 || (2..=5).contains(&r),
            BlkKind::High => (10..=14).contains(&r),
        };
        let n = hand.iter().filter(|c| in_region(c.rank())).count();
        n.min(NBLK - 1)
    }
}

// ---------------- public betting tree (cards carried at solve time) ----------------

#[derive(Clone, Debug)]
enum Node {
    /// A betting decision by `player`. `post` keys by post-bucket (else pre-bucket);
    /// `blk` folds the blocker tier into the info-set key.
    Decision {
        player: u8,
        post: bool,
        blk: bool,
        children: Vec<usize>,
    },
    /// A draw decision by `player`: `children[k]` continues after drawing `k` cards.
    /// Always keyed by pre-bucket × blocker tier.
    Draw { player: u8, children: Vec<usize> },
    /// Showdown: real-card award over the two final hands.
    Showdown { invested: [f64; 2] },
    /// A fold: fixed net payoff to [opener, bb].
    Fold { net: [f64; 2] },
}

struct Ctx {
    sizes: BetSizes,
    dead: f64,    // external dead money (folded SB)
    bb_ante: f64, // BB ante (MTT): dead money posted BY the BB, charged to it at terminals
    eff: f64,
}

/// The built public tree plus the marks needed to report/extract strategies.
pub struct Tree {
    nodes: Vec<Node>,
    pub root: usize,
    /// BB's draw node in the single-raised (open-called) pot.
    pub bb_draw_called: usize,
}

struct Builder {
    nodes: Vec<Node>,
    ctx: Ctx,
}

impl Builder {
    fn push(&mut self, n: Node) -> usize {
        let id = self.nodes.len();
        self.nodes.push(n);
        id
    }

    fn pot(&self, inv: [f64; 2]) -> f64 {
        inv[OPENER] + inv[BB] + self.ctx.dead + self.ctx.bb_ante
    }

    fn fold_nets(&self, inv: [f64; 2], folder: usize) -> [f64; 2] {
        let winner = 1 - folder;
        let p = self.pot(inv);
        let ante = [0.0, self.ctx.bb_ante]; // BB charged its ante either way
        let mut net = [0.0; 2];
        net[winner] = p - inv[winner] - ante[winner];
        net[folder] = -inv[folder] - ante[folder];
        net
    }

    fn fold_node(&mut self, inv: [f64; 2], folder: usize) -> usize {
        let net = self.fold_nets(inv, folder);
        self.push(Node::Fold { net })
    }

    fn raise_to(&self, target: f64, current_to: f64) -> Option<f64> {
        if self.ctx.eff <= current_to + EPS {
            return None;
        }
        Some(target.min(self.ctx.eff).max(current_to))
    }

    fn post_betting_enabled(&self) -> bool {
        self.ctx.eff >= 50.0
    }

    fn bet_to(&self, inv: [f64; 2], player: usize) -> Option<f64> {
        let rem = self.ctx.eff - inv[player];
        if rem <= EPS {
            return None;
        }
        let p = self.pot(inv);
        // Snow engine uses a single post-draw bet size (0.75 pot = lattice index 2).
        let bet = (self.ctx.sizes.post_draw_bet_fracs[2] * p).min(rem);
        Some(inv[player] + bet)
    }

    // ---- pre-draw betting (mirrors deuce-game::tree_build) ----

    fn opener_open(&mut self, inv: [f64; 2]) -> usize {
        let fold = self.fold_node(inv, OPENER); // opener folds pre = gives up nothing it owns; net 0/dead
        let open_to = self.ctx.sizes.open_to.min(self.ctx.eff);
        let mut o = inv;
        o[OPENER] = open_to;
        let after = self.bb_vs_open(o);
        self.push(Node::Decision {
            player: OPENER as u8,
            post: false,
            blk: false,
            children: vec![fold, after],
        })
    }

    fn bb_vs_open(&mut self, inv: [f64; 2]) -> usize {
        let mut children = Vec::new();
        children.push(self.fold_node(inv, BB));
        let mut call = inv;
        call[BB] = inv[OPENER];
        let (draw, _mark) = self.draw_phase(call);
        children.push(draw);
        if let Some(three) = self.raise_to(self.ctx.sizes.three_bet_to, inv[OPENER]) {
            let mut i = inv;
            i[BB] = three;
            children.push(self.opener_vs_3bet(i));
        }
        self.push(Node::Decision {
            player: BB as u8,
            post: false,
            blk: false,
            children,
        })
    }

    fn opener_vs_3bet(&mut self, inv: [f64; 2]) -> usize {
        let mut children = Vec::new();
        children.push(self.fold_node(inv, OPENER));
        let mut call = inv;
        call[OPENER] = inv[BB];
        let (draw, _) = self.draw_phase(call);
        children.push(draw);
        if let Some(four) = self.raise_to(self.ctx.sizes.four_bet_to, inv[BB]) {
            let mut i = inv;
            i[OPENER] = four;
            children.push(self.bb_vs_4bet(i));
        }
        self.push(Node::Decision {
            player: OPENER as u8,
            post: false,
            blk: false,
            children,
        })
    }

    fn bb_vs_4bet(&mut self, inv: [f64; 2]) -> usize {
        let mut children = Vec::new();
        children.push(self.fold_node(inv, BB));
        let mut call = inv;
        call[BB] = inv[OPENER];
        let (draw, _) = self.draw_phase(call);
        children.push(draw);
        if self.ctx.eff > inv[OPENER] + EPS {
            let mut i = inv;
            i[BB] = self.ctx.eff;
            children.push(self.opener_vs_jam(i));
        }
        self.push(Node::Decision {
            player: BB as u8,
            post: false,
            blk: false,
            children,
        })
    }

    fn opener_vs_jam(&mut self, inv: [f64; 2]) -> usize {
        let fold = self.fold_node(inv, OPENER);
        let mut call = inv;
        call[OPENER] = self.ctx.eff.min(inv[BB]);
        let (draw, _) = self.draw_phase(call);
        self.push(Node::Decision {
            player: OPENER as u8,
            post: false,
            blk: false,
            children: vec![fold, draw],
        })
    }

    // ---- draw phase: BB draws, then opener draws, then post-draw ----

    fn draw_phase(&mut self, inv: [f64; 2]) -> (usize, usize) {
        // BB draw decision: each draw-count child leads to opener's draw decision.
        let mut bb_children = Vec::with_capacity(NUM_DRAW);
        for _k in 0..NUM_DRAW {
            let opener_draw = self.opener_draw(inv);
            bb_children.push(opener_draw);
        }
        let id = self.push(Node::Draw {
            player: BB as u8,
            children: bb_children,
        });
        (id, id)
    }

    fn opener_draw(&mut self, inv: [f64; 2]) -> usize {
        let mut children = Vec::with_capacity(NUM_DRAW);
        for _k in 0..NUM_DRAW {
            let post = self.post_draw(inv);
            children.push(post);
        }
        self.push(Node::Draw {
            player: OPENER as u8,
            children,
        })
    }

    // ---- post-draw betting ----

    fn post_draw(&mut self, inv: [f64; 2]) -> usize {
        let rem0 = self.ctx.eff - inv[OPENER];
        let rem1 = self.ctx.eff - inv[BB];
        if !(self.post_betting_enabled() && rem0 > EPS && rem1 > EPS) {
            return self.push(Node::Showdown { invested: inv });
        }
        self.pd_oop_first(inv)
    }

    fn pd_oop_first(&mut self, inv: [f64; 2]) -> usize {
        let check = self.pd_ip_after_check(inv);
        let mut children = vec![check];
        if let Some(bet) = self.bet_to(inv, BB) {
            let mut i = inv;
            i[BB] = bet;
            children.push(self.pd_vs_bet(i, OPENER));
        }
        self.push(Node::Decision {
            player: BB as u8,
            post: true,
            blk: true,
            children,
        })
    }

    fn pd_ip_after_check(&mut self, inv: [f64; 2]) -> usize {
        let check = self.push(Node::Showdown { invested: inv });
        let mut children = vec![check];
        if let Some(bet) = self.bet_to(inv, OPENER) {
            let mut i = inv;
            i[OPENER] = bet;
            children.push(self.pd_vs_bet(i, BB));
        }
        self.push(Node::Decision {
            player: OPENER as u8,
            post: true,
            blk: true,
            children,
        })
    }

    fn pd_vs_bet(&mut self, inv: [f64; 2], caller: usize) -> usize {
        let bettor = 1 - caller;
        let mut children = Vec::new();
        children.push(self.fold_node(inv, caller));
        let mut call = inv;
        call[caller] = inv[bettor].min(self.ctx.eff);
        children.push(self.push(Node::Showdown { invested: call }));
        if self.ctx.eff > inv[bettor] + EPS {
            let mut i = inv;
            i[caller] = self.ctx.eff;
            children.push(self.pd_vs_jam(i, bettor));
        }
        self.push(Node::Decision {
            player: caller as u8,
            post: true,
            blk: true,
            children,
        })
    }

    fn pd_vs_jam(&mut self, inv: [f64; 2], caller: usize) -> usize {
        let jammer = 1 - caller;
        let fold = self.fold_node(inv, caller);
        let mut call = inv;
        call[caller] = inv[jammer].min(self.ctx.eff);
        let showdown = self.push(Node::Showdown { invested: call });
        self.push(Node::Decision {
            player: caller as u8,
            post: true,
            blk: true,
            children: vec![fold, showdown],
        })
    }
}

/// Build the heads-up tree for `spot`, mirroring the production betting ladder.
pub fn build_tree(spot: Spot) -> Tree {
    let dead = SMALL_BLIND; // external dead money (folded SB)
    let bb_ante = match spot.format {
        Format::Mtt => BB_ANTE, // BB ante: dead, charged to the BB at terminals
        Format::Cash => 0.0,
    };
    let bb_init = BIG_BLIND; // LIVE blind only
    let ctx = Ctx {
        sizes: BetSizes::for_spot(spot),
        dead,
        bb_ante,
        eff: spot.depth_bb,
    };
    let mut b = Builder {
        nodes: Vec::new(),
        ctx,
    };
    let root = b.opener_open([0.0, bb_init]);
    // locate the single-raised-pot BB draw node: root -> open -> bb_vs_open -> call child.
    let bb_vs_open = match &b.nodes[root] {
        Node::Decision { children, .. } => children[1],
        _ => unreachable!(),
    };
    let bb_draw_called = match &b.nodes[bb_vs_open] {
        Node::Decision { children, .. } => children[1],
        _ => unreachable!(),
    };
    Tree {
        nodes: b.nodes,
        root,
        bb_draw_called,
    }
}

// ---------------- solver ----------------

/// Flat regret/strategy storage, one table per decision/draw node.
struct Layout {
    offset: Vec<usize>, // usize::MAX for terminals
    na: Vec<usize>,
    dim: Vec<usize>,
    total: usize,
}

impl Layout {
    fn build(tree: &Tree, num_pre: usize, num_post: usize) -> Layout {
        let n = tree.nodes.len();
        let mut offset = vec![usize::MAX; n];
        let mut na = vec![0; n];
        let mut dim = vec![0; n];
        let mut total = 0;
        for (id, node) in tree.nodes.iter().enumerate() {
            let (d, a) = match node {
                Node::Decision {
                    post, blk, children, ..
                } => {
                    let base = if *post { num_post } else { num_pre };
                    let d = base * if *blk { NBLK } else { 1 };
                    (d, children.len())
                }
                Node::Draw { children, .. } => (num_pre * NBLK, children.len()),
                _ => continue,
            };
            offset[id] = total;
            dim[id] = d;
            na[id] = a;
            total += d * a;
        }
        Layout {
            offset,
            na,
            dim,
            total,
        }
    }
}

/// Colex-indexed pre/post bucket of every 5-card hand: the one-time per-game
/// precompute that keeps the hot loop free of the draw-enumeration classifier.
/// Built once per game and shared (via `Arc`) across all stack-depth solves.
pub struct BucketTables {
    binom: [[u32; 6]; 53],
    pre_table: Vec<u8>,
    post_table: Vec<u8>,
}

impl BucketTables {
    pub fn build_for(game: &dyn Game) -> BucketTables {
        let mut binom = [[0u32; 6]; 53];
        for n in 0..53usize {
            binom[n][0] = 1;
            for k in 1..6usize {
                binom[n][k] = if n == 0 { 0 } else { binom[n - 1][k] + binom[n - 1][k - 1] };
            }
        }
        let hands = deuce_game::all_hands();
        let pairs: Vec<(u32, u8, u8)> = hands
            .par_iter()
            .map(|&h| {
                (
                    colex5_idx(h, &binom) as u32,
                    game.pre_bucket(h) as u8,
                    game.post_bucket(h) as u8,
                )
            })
            .collect();
        let mut pre_table = vec![0u8; hands.len()];
        let mut post_table = vec![0u8; hands.len()];
        for (cx, pre, post) in pairs {
            pre_table[cx as usize] = pre;
            post_table[cx as usize] = post;
        }
        BucketTables {
            binom,
            pre_table,
            post_table,
        }
    }

    /// Load cached tables for `slug` from `dir` (raw `u8` files), else build and
    /// cache them. The expensive draw-enumeration precompute runs at most once.
    pub fn load_or_build(game: &dyn Game, slug: &str, dir: &str) -> BucketTables {
        let pre_path = format!("{dir}/{slug}_humc_pre.bin");
        let post_path = format!("{dir}/{slug}_humc_post.bin");
        let n = 2_598_960usize;
        if let (Ok(pre), Ok(post)) = (std::fs::read(&pre_path), std::fs::read(&post_path)) {
            if pre.len() == n && post.len() == n {
                let mut binom = [[0u32; 6]; 53];
                for nn in 0..53usize {
                    binom[nn][0] = 1;
                    for k in 1..6usize {
                        binom[nn][k] =
                            if nn == 0 { 0 } else { binom[nn - 1][k] + binom[nn - 1][k - 1] };
                    }
                }
                let t = BucketTables {
                    binom,
                    pre_table: pre,
                    post_table: post,
                };
                // The cache files carry no version/params header, so a length
                // check alone would happily serve buckets from an OLD game
                // definition (silently corrupting every solve). Spot-check the
                // content against the CURRENT `pre_bucket`/`post_bucket` on a
                // deterministic sample of hands; any mismatch forces a rebuild.
                let hands = deuce_game::all_hands();
                let valid = (0..hands.len()).step_by(9973).all(|i| {
                    let h = hands[i];
                    let cx = colex5_idx(h, &t.binom);
                    t.pre_table[cx] == game.pre_bucket(h) as u8
                        && t.post_table[cx] == game.post_bucket(h) as u8
                });
                if valid {
                    return t;
                }
                eprintln!(
                    "warning: stale {slug} bucket cache in {dir} (game definition changed); rebuilding"
                );
            }
        }
        let t = BucketTables::build_for(game);
        std::fs::create_dir_all(dir).ok();
        std::fs::write(&pre_path, &t.pre_table).ok();
        std::fs::write(&post_path, &t.post_table).ok();
        t
    }

    /// Population weight of each pre-bucket (fraction of all 2.6M hands).
    pub fn pre_prior(&self, num_pre: usize) -> Vec<f64> {
        let mut counts = vec![0u64; num_pre];
        for &b in &self.pre_table {
            counts[b as usize] += 1;
        }
        let total: u64 = counts.iter().sum();
        counts.iter().map(|&c| c as f64 / total as f64).collect()
    }
}

pub struct Solver<'a> {
    game: &'a dyn Game,
    blk: BlkKind,
    split: bool,
    tree: Tree,
    layout: Layout,
    regret: Vec<f64>,
    strat: Vec<f64>,
    dead: f64,
    bb_ante: f64,
    tables: Arc<BucketTables>,
    t: u64,
    rng: ChaCha8Rng,
}

impl<'a> Solver<'a> {
    /// Convenience: build the bucket tables then the solver (single-spot use).
    pub fn new(game: &'a dyn Game, blk: BlkKind, split: bool, spot: Spot, seed: u64) -> Solver<'a> {
        Solver::with_tables(
            game,
            Arc::new(BucketTables::build_for(game)),
            blk,
            split,
            spot,
            seed,
        )
    }

    /// Build a solver sharing pre-built bucket tables (the batch path).
    pub fn with_tables(
        game: &'a dyn Game,
        tables: Arc<BucketTables>,
        blk: BlkKind,
        split: bool,
        spot: Spot,
        seed: u64,
    ) -> Solver<'a> {
        let tree = build_tree(spot);
        let layout = Layout::build(&tree, game.num_pre(), game.num_post());
        let regret = vec![0.0; layout.total];
        let strat = vec![0.0; layout.total];
        Solver {
            game,
            blk,
            split,
            tree,
            layout,
            regret,
            strat,
            dead: SMALL_BLIND,
            bb_ante: match spot.format {
                Format::Mtt => BB_ANTE,
                Format::Cash => 0.0,
            },
            tables,
            t: 0,
            rng: ChaCha8Rng::seed_from_u64(seed),
        }
    }

    #[inline]
    fn pre_b(&self, hand: [Card; 5]) -> usize {
        self.tables.pre_table[colex5_idx(hand, &self.tables.binom)] as usize
    }

    #[inline]
    fn post_b(&self, hand: [Card; 5]) -> usize {
        self.tables.post_table[colex5_idx(hand, &self.tables.binom)] as usize
    }

    /// Info-set index for a node given the acting player's hand (O(1) lookups).
    fn iset(&self, id: usize, hand: [Card; 5]) -> usize {
        match &self.tree.nodes[id] {
            Node::Decision { post, blk, .. } => {
                let base = if *post { self.post_b(hand) } else { self.pre_b(hand) };
                if *blk {
                    base * NBLK + self.blk.tier(hand)
                } else {
                    base
                }
            }
            Node::Draw { .. } => self.pre_b(hand) * NBLK + self.blk.tier(hand),
            _ => 0,
        }
    }

    /// Regret-matching strategy into a stack buffer (no allocation).
    fn strat_into(&self, off: usize, idx: usize, na: usize, out: &mut [f64; NUM_DRAW]) {
        let base = off + idx * na;
        let mut sum = 0.0;
        for a in 0..na {
            let r = self.regret[base + a].max(0.0);
            out[a] = r;
            sum += r;
        }
        if sum > 0.0 {
            for v in out.iter_mut().take(na) {
                *v /= sum;
            }
        } else {
            let u = 1.0 / na as f64;
            for v in out.iter_mut().take(na) {
                *v = u;
            }
        }
    }

    /// Average strategy into a stack buffer (no allocation).
    fn avg_into(&self, id: usize, idx: usize, out: &mut [f64; NUM_DRAW]) -> usize {
        let off = self.layout.offset[id];
        let na = self.layout.na[id];
        let base = off + idx * na;
        let mut sum = 0.0;
        for a in 0..na {
            out[a] = self.strat[base + a];
            sum += out[a];
        }
        if sum > 0.0 {
            for v in out.iter_mut().take(na) {
                *v /= sum;
            }
        } else {
            let u = 1.0 / na as f64;
            for v in out.iter_mut().take(na) {
                *v = u;
            }
        }
        na
    }

    /// Apply draw action `k` to `hand`, drawing the first `k` cards of `src`.
    fn do_draw(&self, hand: [Card; 5], k: usize, src: &[Card]) -> [Card; 5] {
        if k == 0 {
            return hand;
        }
        let kept = self.game.keep_given_draw(hand, k); // 5-k cards
        let mut out = [hand[0]; 5];
        for (i, &c) in kept.iter().enumerate() {
            out[i] = c;
        }
        for i in 0..k {
            out[kept.len() + i] = src[i];
        }
        out
    }

    fn net(&self, inv: [f64; 2], ip: [Card; 5], oop: [Card; 5], upd: usize) -> f64 {
        let pot = inv[OPENER] + inv[BB] + self.dead + self.bb_ante;
        let (s0, s1) = if self.split {
            let sh = self.game.award(&[ip, oop]);
            (sh[0], sh[1])
        } else {
            let a = self.game.strength(ip);
            let b = self.game.strength(oop);
            if a > b {
                (1.0, 0.0)
            } else if a < b {
                (0.0, 1.0)
            } else {
                (0.5, 0.5)
            }
        };
        let net = [s0 * pot - inv[OPENER], s1 * pot - inv[BB] - self.bb_ante];
        net[upd]
    }

    /// External-sampling traversal; returns value to player `upd`. `reach` is the
    /// traverser's own reach probability to this node — used only to weight the
    /// average-strategy accumulation (s += t·reach·σ), as ES-MCCFR requires; the
    /// returned value is unaffected. The (≤4) children are copied onto the stack
    /// so the tree borrow ends before the mutable update (no per-visit alloc).
    fn cfr(
        &mut self,
        id: usize,
        upd: usize,
        ip: [Card; 5],
        oop: [Card; 5],
        src: &[Card],
        t: f64,
        reach: f64,
    ) -> f64 {
        let mut ch = [0usize; NUM_DRAW];
        let (is_draw, player, nch) = match &self.tree.nodes[id] {
            Node::Fold { net } => return net[upd],
            Node::Showdown { invested } => {
                let inv = *invested;
                return self.net(inv, ip, oop, upd);
            }
            Node::Decision { player, children, .. } => {
                let n = children.len();
                ch[..n].copy_from_slice(children);
                (false, *player as usize, n)
            }
            Node::Draw { player, children } => {
                let n = children.len();
                ch[..n].copy_from_slice(children);
                (true, *player as usize, n)
            }
        };

        let hand = if player == OPENER { ip } else { oop };
        let idx = self.iset(id, hand);
        let off = self.layout.offset[id];
        let na = self.layout.na[id];
        let mut sigma = [0.0f64; NUM_DRAW];
        self.strat_into(off, idx, na, &mut sigma);

        if player == upd {
            let mut util = [0.0f64; NUM_DRAW];
            let mut node_util = 0.0;
            for a in 0..nch {
                let v = if is_draw {
                    let nh = self.do_draw(hand, a, src);
                    let (nip, noop) = if player == OPENER { (nh, oop) } else { (ip, nh) };
                    self.cfr(ch[a], upd, nip, noop, &src[a..], t, reach * sigma[a])
                } else {
                    self.cfr(ch[a], upd, ip, oop, src, t, reach * sigma[a])
                };
                util[a] = v;
                node_util += sigma[a] * v;
            }
            let base = off + idx * na;
            for a in 0..nch {
                let r = &mut self.regret[base + a];
                *r = (*r + (util[a] - node_util)).max(0.0);
                self.strat[base + a] += t * reach * sigma[a];
            }
            node_util
        } else {
            let a = sample(&sigma, &mut self.rng);
            if is_draw {
                let nh = self.do_draw(hand, a, src);
                let (nip, noop) = if player == OPENER { (nh, oop) } else { (ip, nh) };
                self.cfr(ch[a], upd, nip, noop, &src[a..], t, reach)
            } else {
                self.cfr(ch[a], upd, ip, oop, src, t, reach)
            }
        }
    }

    /// Run `iters` more MCCFR iterations (resumable: the iteration weight `t`
    /// continues across calls so convergence curves don't reset the average).
    pub fn run(&mut self, iters: u64) {
        for _ in 0..iters {
            self.t += 1;
            let t = self.t;
            let upd = (t % 2) as usize;
            let (ip, oop, src) = deal(&mut self.rng);
            self.cfr(self.tree.root, upd, ip, oop, &src, t as f64, 1.0);
        }
    }

    /// Average strategy at `(node, info-set index)`.
    pub fn avg(&self, id: usize, idx: usize) -> Vec<f64> {
        let off = self.layout.offset[id];
        let na = self.layout.na[id];
        let base = off + idx * na;
        let mut s = vec![0.0; na];
        let mut sum = 0.0;
        for a in 0..na {
            s[a] = self.strat[base + a];
            sum += s[a];
        }
        if sum > 0.0 {
            for v in &mut s {
                *v /= sum;
            }
        } else {
            for v in &mut s {
                *v = 1.0 / na as f64;
            }
        }
        s
    }

    pub fn tree(&self) -> &Tree {
        &self.tree
    }

    /// Average-regret convergence figure for the **abstract-game** exploitability,
    /// in mbb. With alternating updates each player is the updater for `T_i = t/2`
    /// iterations and its regrets are accumulated unweighted, so the folk bound is
    /// exploitability = NashConv/2 ≤ (S₀/T₀ + S₁/T₁)/2 = (S₀+S₁)/t = sum/t
    /// (the previous `/2t` normalization understated it by ×2). Because the
    /// stored regrets are MCCFR *samples*, this is the sampled folk bound — it
    /// matches the deterministic bound in expectation and → 0 as the solver
    /// converges, but it is an estimate, not an a-priori guarantee.
    pub fn regret_bound_mbb(&self) -> f64 {
        if self.t == 0 {
            return f64::INFINITY;
        }
        let mut sum = 0.0;
        for id in 0..self.tree.nodes.len() {
            let off = self.layout.offset[id];
            if off == usize::MAX {
                continue;
            }
            let na = self.layout.na[id];
            let dim = self.layout.dim[id];
            for row in 0..dim {
                let base = off + row * na;
                let mut mx = 0.0f64;
                for a in 0..na {
                    if self.regret[base + a] > mx {
                        mx = self.regret[base + a];
                    }
                }
                sum += mx;
            }
        }
        (sum / self.t as f64) * 1000.0
    }

    pub fn num_actions(&self, id: usize) -> usize {
        self.layout.na[id]
    }

    /// The opener's draw node reached after BB draws `bb_k` in the single-raised pot.
    pub fn opener_draw_after(&self, bb_k: usize) -> usize {
        match &self.tree.nodes[self.tree.bb_draw_called] {
            Node::Draw { children, .. } => children[bb_k],
            _ => unreachable!(),
        }
    }

    /// Children of a Decision/Draw node (empty for terminals).
    pub fn children_of(&self, id: usize) -> Vec<usize> {
        match &self.tree.nodes[id] {
            Node::Decision { children, .. } | Node::Draw { children, .. } => children.clone(),
            _ => Vec::new(),
        }
    }

    /// Average-strategy game value to the opener (bb), by Monte-Carlo play-out.
    pub fn game_value(&self, samples: usize, seed: u64) -> f64 {
        let mut rng = ChaCha8Rng::seed_from_u64(seed);
        let mut acc = 0.0;
        for _ in 0..samples {
            let (ip, oop, src) = deal(&mut rng);
            acc += self.play_avg(self.tree.root, ip, oop, &src, &mut rng);
        }
        acc / samples as f64
    }

    fn play_avg(&self, id: usize, ip: [Card; 5], oop: [Card; 5], src: &[Card], rng: &mut ChaCha8Rng) -> f64 {
        match &self.tree.nodes[id] {
            Node::Fold { net } => net[OPENER],
            Node::Showdown { invested } => self.net(*invested, ip, oop, OPENER),
            Node::Decision { player, children, .. } => {
                let player = *player as usize;
                let hand = if player == OPENER { ip } else { oop };
                let idx = self.iset(id, hand);
                let mut s = [0.0f64; NUM_DRAW];
                self.avg_into(id, idx, &mut s);
                let a = sample(&s, rng);
                self.play_avg(children[a], ip, oop, src, rng)
            }
            Node::Draw { player, children } => {
                let player = *player as usize;
                let hand = if player == OPENER { ip } else { oop };
                let idx = self.iset(id, hand);
                let mut s = [0.0f64; NUM_DRAW];
                self.avg_into(id, idx, &mut s);
                let k = sample(&s, rng);
                let nh = self.do_draw(hand, k, src);
                let (nip, noop) = if player == OPENER { (nh, oop) } else { (ip, nh) };
                self.play_avg(children[k], nip, noop, &src[k..], rng)
            }
        }
    }

    /// Monte-Carlo best-response value for `br` vs the average strategy. The
    /// opponent's betting actions are enumerated (exact, weighted by the average);
    /// draws are sampled with `resample` resamples on the BR player's own draw to
    /// damp the max-of-noise upward bias (a conservative ε upper bound remains).
    pub fn br_value(&self, br: usize, samples: usize, resample: usize, seed: u64) -> f64 {
        let mut rng = ChaCha8Rng::seed_from_u64(seed ^ (br as u64).wrapping_mul(0x9E3779B97F4A7C15));
        let mut acc = 0.0;
        for _ in 0..samples {
            let (ip, oop, src) = deal(&mut rng);
            acc += self.br(self.tree.root, br, ip, oop, &src, resample);
        }
        acc / samples as f64
    }

    fn br(
        &self,
        id: usize,
        br: usize,
        ip: [Card; 5],
        oop: [Card; 5],
        src: &[Card],
        resample: usize,
    ) -> f64 {
        match &self.tree.nodes[id] {
            Node::Fold { net } => net[br],
            Node::Showdown { invested } => self.net(*invested, ip, oop, br),
            Node::Decision { player, children, .. } => {
                let player = *player as usize;
                if player == br {
                    let mut best = f64::NEG_INFINITY;
                    for &c in children {
                        let v = self.br(c, br, ip, oop, src, resample);
                        if v > best {
                            best = v;
                        }
                    }
                    best
                } else {
                    let hand = if player == OPENER { ip } else { oop };
                    let idx = self.iset(id, hand);
                    let mut s = [0.0f64; NUM_DRAW];
                    let na = self.avg_into(id, idx, &mut s);
                    let mut v = 0.0;
                    for a in 0..na {
                        if s[a] > 0.0 {
                            v += s[a] * self.br(children[a], br, ip, oop, src, resample);
                        }
                    }
                    v
                }
            }
            Node::Draw { player, children } => {
                let player = *player as usize;
                let hand = if player == OPENER { ip } else { oop };
                if player == br {
                    // br picks the best draw count, then realises it. To avoid the
                    // max-of-noise upward bias we DECOUPLE: the first half of the
                    // sample windows SELECTS argmax-k, the second (independent) half
                    // EVALUATES it. The evaluation is then unbiased for the chosen k.
                    let nch = children.len();
                    let maxk = nch.saturating_sub(1); // ≤3 cards drawn
                    let span = src.len().saturating_sub(maxk).max(1);
                    let reps = resample.max(2).min(span);
                    let half = (reps / 2).max(1);
                    let stride = (span / reps).max(1);
                    let assess = |s: &Self, k: usize, lo: usize, hi: usize| -> f64 {
                        let mut acc = 0.0;
                        for r in lo..hi {
                            let win = &src[r * stride..];
                            let nh = s.do_draw(hand, k, win);
                            let (nip, noop) = if player == OPENER { (nh, oop) } else { (ip, nh) };
                            acc += s.br(children[k], br, nip, noop, &win[k..], resample);
                        }
                        acc / (hi - lo) as f64
                    };
                    // select argmax-k on windows [0, half)
                    let mut best_k = 0;
                    let mut best_sel = f64::NEG_INFINITY;
                    for k in 0..nch {
                        let m = assess(self, k, 0, half);
                        if m > best_sel {
                            best_sel = m;
                            best_k = k;
                        }
                    }
                    // evaluate the chosen k on the independent windows [half, reps)
                    assess(self, best_k, half, reps)
                } else {
                    let idx = self.iset(id, hand);
                    let mut s = [0.0f64; NUM_DRAW];
                    let na = self.avg_into(id, idx, &mut s);
                    let mut v = 0.0;
                    for k in 0..na {
                        if s[k] > 0.0 {
                            let nh = self.do_draw(hand, k, src);
                            let (nip, noop) = if player == OPENER { (nh, oop) } else { (ip, nh) };
                            v += s[k] * self.br(children[k], br, nip, noop, &src[k..], resample);
                        }
                    }
                    v
                }
            }
        }
    }
}

/// Exploitability (NashConv/2) in milli-big-blinds, as a conservative upper bound.
/// `resample` controls how many independent draw-completions average each BR draw
/// action — higher values damp the max-of-noise upward bias in the estimate.
pub fn exploitability_mbb(solver: &Solver, samples: usize, resample: usize, seed: u64) -> f64 {
    let u0 = solver.game_value(samples, seed ^ 0xABCD);
    let dead = solver.dead;
    // opener value under avg = u0; bb value under avg = dead - u0 (constant-sum).
    let br0 = solver.br_value(OPENER, samples, resample, seed);
    let br1 = solver.br_value(BB, samples, resample, seed);
    let u1 = dead - u0;
    let nash_conv = (br0 - u0) + (br1 - u1);
    (nash_conv / 2.0) * 1000.0
}

// ---------------- export ----------------

type ClassTable = BTreeMap<String, BTreeMap<String, f64>>;

#[derive(Serialize)]
pub struct ClassInfo {
    pub slug: String,
    pub label: String,
}

#[derive(Serialize)]
pub struct SpotRanges {
    pub rfi: ClassTable,
    pub bb_3bet: ClassTable,
    pub opener_vs_3bet: ClassTable,
}

#[derive(Serialize)]
pub struct DrawSolution {
    pub oop: ClassTable,
    pub ip: ClassTable,
}

/// The card-removal-aware snow report (the novel content vs the vector engine).
#[derive(Serialize)]
pub struct SnowReport {
    /// IP pat (snow) % by display class, conditioned on BB's public draw count
    /// (`[vs pat, vs draw1, vs draw2, vs draw3]`), blocker-aggregated.
    pub ip_pat_by_vs_draw: BTreeMap<String, Vec<f64>>,
    /// IP pat (snow) % by display class × blocker tier (`[blk0..blk4]`).
    pub ip_pat_by_blocker: BTreeMap<String, Vec<f64>>,
    /// OOP pat (snow) % by display class × blocker tier.
    pub oop_pat_by_blocker: BTreeMap<String, Vec<f64>>,
    /// Post-draw BET% on the worst (busted) hand by blocker tier, after standing
    /// pat (a snow) vs after drawing 3 — the credibility differential. (vs BB draw1.)
    pub ip_bluff_after_pat: Vec<f64>,
    pub ip_bluff_after_draw: Vec<f64>,
}

#[derive(Serialize)]
pub struct HumcFile {
    pub engine: String,
    pub game: String,
    pub format: String,
    pub depth_bb: u32,
    pub iterations: u64,
    pub opener_ev_bb: f64,
    /// Bias-free abstract-game exploitability bound (avg-regret), in mbb. →0 = converged.
    pub abstract_exploit_mbb: f64,
    pub post_draw_betting: bool,
    pub classes: Vec<ClassInfo>,
    pub class_weights: BTreeMap<String, f64>,
    pub ranges: SpotRanges,
    pub draws: DrawSolution,
    pub snow: SnowReport,
}

fn round4(x: f64) -> f64 {
    (x * 10_000.0).round() / 10_000.0
}

/// Extract a serializable range file from a solved [`Solver`].
pub fn export_spot(solver: &Solver, format: &str, depth: u32, iters: u64) -> HumcFile {
    let game = solver.game;
    let num_pre = game.num_pre();
    let num_post = game.num_post();
    let disp = game.display_classes();
    let ndisp = disp.len();

    // joint (pre-bucket, blocker-tier) population weights, and per-pre prior.
    let hands = deuce_game::all_hands();
    let mut wpb = vec![[0.0f64; NBLK]; num_pre];
    let mut pre_count = vec![0u64; num_pre];
    for &h in &hands {
        let p = solver.pre_b(h);
        let b = solver.blk.tier(h);
        wpb[p][b] += 1.0;
        pre_count[p] += 1;
    }
    let total: f64 = pre_count.iter().map(|&c| c as f64).sum();
    let pre_prior: Vec<f64> = pre_count.iter().map(|&c| c as f64 / total).collect();

    // pre-buckets belonging to each display class.
    let class_pres: Vec<Vec<usize>> = (0..ndisp)
        .map(|d| (0..num_pre).filter(|&p| game.pre_to_display(p) == d).collect())
        .collect();

    // class population weights.
    let mut class_weights = BTreeMap::new();
    for (d, (slug, _)) in disp.iter().enumerate() {
        let w: f64 = class_pres[d].iter().map(|&p| pre_prior[p]).sum();
        class_weights.insert(slug.clone(), round4(w));
    }

    // --- pre-draw betting ranges (keyed by pre-bucket, no blocker split) ---
    let agg_pre = |node: usize, labels: &[&str]| -> ClassTable {
        let mut out = ClassTable::new();
        for (d, (slug, _)) in disp.iter().enumerate() {
            let wsum: f64 = class_pres[d].iter().map(|&p| pre_prior[p]).sum();
            let mut row = BTreeMap::new();
            for (a, lab) in labels.iter().enumerate() {
                let mut acc = 0.0;
                if wsum > 0.0 {
                    for &p in &class_pres[d] {
                        let s = solver.avg(node, p);
                        if a < s.len() {
                            acc += pre_prior[p] * s[a];
                        }
                    }
                    acc /= wsum;
                }
                row.insert(lab.to_string(), round4(acc));
            }
            out.insert(slug.clone(), row);
        }
        out
    };

    let root = solver.tree().root;
    let bb_vs_open = solver.children_of(root)[1];
    let bb_children = solver.children_of(bb_vs_open);
    let rfi = agg_pre(root, &["fold", "open"]);
    let bb_3bet = agg_pre(bb_vs_open, &["fold", "call", "3bet"]);
    let opener_vs_3bet = if bb_children.len() >= 3 {
        agg_pre(bb_children[2], &["fold", "call", "4bet"])
    } else {
        ClassTable::new()
    };

    // --- draw strategies (keyed by pre-bucket × blocker tier) ---
    let labels = ["pat", "draw1", "draw2", "draw3"];
    // aggregate a draw node over (pre in class, blocker), weighted by wpb.
    let agg_draw = |node: usize| -> ClassTable {
        let mut out = ClassTable::new();
        for (d, (slug, _)) in disp.iter().enumerate() {
            let wsum: f64 = class_pres[d]
                .iter()
                .map(|&p| wpb[p].iter().sum::<f64>())
                .sum();
            let mut row = BTreeMap::new();
            for (a, lab) in labels.iter().enumerate() {
                let mut acc = 0.0;
                if wsum > 0.0 {
                    for &p in &class_pres[d] {
                        for b in 0..NBLK {
                            let s = solver.avg(node, p * NBLK + b);
                            if a < s.len() {
                                acc += wpb[p][b] * s[a];
                            }
                        }
                    }
                    acc /= wsum;
                }
                row.insert(lab.to_string(), round4(acc));
            }
            out.insert(slug.clone(), row);
        }
        out
    };

    let oop_draw_node = solver.tree().bb_draw_called;
    let oop_draws = agg_draw(oop_draw_node);

    // BB's marginal draw-count frequency (for aggregating IP-vs-bb_k).
    let mut pa = [0.0f64; NUM_DRAW];
    let mut wtot = 0.0;
    for p in 0..num_pre {
        for b in 0..NBLK {
            let w = wpb[p][b];
            wtot += w;
            let s = solver.avg(oop_draw_node, p * NBLK + b);
            for a in 0..NUM_DRAW.min(s.len()) {
                pa[a] += w * s[a];
            }
        }
    }
    if wtot > 0.0 {
        for a in 0..NUM_DRAW {
            pa[a] /= wtot;
        }
    }

    // IP draw aggregated over bb_k weighted by pa[bb_k].
    let mut ip_draws = ClassTable::new();
    for (d, (slug, _)) in disp.iter().enumerate() {
        let wsum: f64 = class_pres[d].iter().map(|&p| wpb[p].iter().sum::<f64>()).sum();
        let mut row = BTreeMap::new();
        for (a, lab) in labels.iter().enumerate() {
            let mut acc = 0.0;
            if wsum > 0.0 {
                for bb_k in 0..NUM_DRAW {
                    let node = solver.opener_draw_after(bb_k);
                    for &p in &class_pres[d] {
                        for b in 0..NBLK {
                            let s = solver.avg(node, p * NBLK + b);
                            if a < s.len() {
                                acc += pa[bb_k] * wpb[p][b] * s[a];
                            }
                        }
                    }
                }
                acc /= wsum;
            }
            row.insert(lab.to_string(), round4(acc));
        }
        ip_draws.insert(slug.clone(), row);
    }

    // --- snow report ---
    // IP pat% by class, conditioned on BB draw count (blocker-aggregated).
    let mut ip_pat_by_vs_draw = BTreeMap::new();
    for (d, (slug, _)) in disp.iter().enumerate() {
        let wsum: f64 = class_pres[d].iter().map(|&p| wpb[p].iter().sum::<f64>()).sum();
        let mut v = vec![0.0; NUM_DRAW];
        for bb_k in 0..NUM_DRAW {
            let node = solver.opener_draw_after(bb_k);
            let mut acc = 0.0;
            if wsum > 0.0 {
                for &p in &class_pres[d] {
                    for b in 0..NBLK {
                        acc += wpb[p][b] * solver.avg(node, p * NBLK + b)[0];
                    }
                }
                acc /= wsum;
            }
            v[bb_k] = round4(acc);
        }
        ip_pat_by_vs_draw.insert(slug.clone(), v);
    }

    // IP/OOP pat% by class × blocker tier.
    let pat_by_blocker = |ip: bool| -> BTreeMap<String, Vec<f64>> {
        let mut out = BTreeMap::new();
        for (d, (slug, _)) in disp.iter().enumerate() {
            let mut v = vec![0.0; NBLK];
            for b in 0..NBLK {
                let wsum: f64 = class_pres[d].iter().map(|&p| wpb[p][b]).sum();
                let mut acc = 0.0;
                if wsum > 0.0 {
                    for &p in &class_pres[d] {
                        let pat = if ip {
                            // aggregate over bb_k weighted by pa
                            let mut x = 0.0;
                            for bb_k in 0..NUM_DRAW {
                                x += pa[bb_k]
                                    * solver.avg(solver.opener_draw_after(bb_k), p * NBLK + b)[0];
                            }
                            x
                        } else {
                            solver.avg(oop_draw_node, p * NBLK + b)[0]
                        };
                        acc += wpb[p][b] * pat;
                    }
                    acc /= wsum;
                }
                v[b] = round4(acc);
            }
            out.insert(slug.clone(), v);
        }
        out
    };
    let ip_pat_by_blocker = pat_by_blocker(true);
    let oop_pat_by_blocker = pat_by_blocker(false);

    // Post-draw bluff (worst post-bucket bet%) by blocker, after pat vs after draw3,
    // vs a 1-card-drawing BB (where snowing matters most). Empty if no post-draw round.
    let worst = num_post - 1;
    let bluff = |opener_k: usize| -> Vec<f64> {
        let ip_draw = solver.opener_draw_after(1);
        let post = solver.children_of(ip_draw);
        if opener_k >= post.len() {
            return vec![];
        }
        let bb_node = solver.children_of(post[opener_k]); // BB post-draw decision
        if bb_node.is_empty() {
            return vec![]; // no post-draw betting (short stack)
        }
        let opener_node = bb_node[0]; // BB checked -> opener acts
        if solver.num_actions(opener_node) < 2 {
            return vec![];
        }
        (0..NBLK)
            .map(|b| round4(solver.avg(opener_node, worst * NBLK + b)[1]))
            .collect()
    };
    let ip_bluff_after_pat = bluff(0);
    let ip_bluff_after_draw = bluff(3);

    let classes = disp
        .iter()
        .map(|(slug, label)| ClassInfo {
            slug: slug.clone(),
            label: label.clone(),
        })
        .collect();

    HumcFile {
        engine: "mccfr-realcard".to_string(),
        game: game.slug().to_string(),
        format: format.to_string(),
        depth_bb: depth,
        iterations: iters,
        opener_ev_bb: round4(solver.game_value(20_000, 0x5151)),
        abstract_exploit_mbb: round4(solver.regret_bound_mbb()),
        post_draw_betting: depth >= 50,
        classes,
        class_weights,
        ranges: SpotRanges {
            rfi,
            bb_3bet,
            opener_vs_3bet,
        },
        draws: DrawSolution {
            oop: oop_draws,
            ip: ip_draws,
        },
        snow: SnowReport {
            ip_pat_by_vs_draw,
            ip_pat_by_blocker,
            oop_pat_by_blocker,
            ip_bluff_after_pat,
            ip_bluff_after_draw,
        },
    }
}

// ---------------- helpers ----------------

fn deal(rng: &mut ChaCha8Rng) -> ([Card; 5], [Card; 5], Vec<Card>) {
    let mut deck: Vec<Card> = (0..52).map(Card::from_index).collect();
    shuffle(&mut deck, rng);
    let ip = [deck[0], deck[1], deck[2], deck[3], deck[4]];
    let oop = [deck[5], deck[6], deck[7], deck[8], deck[9]];
    let src = deck[10..].to_vec();
    (ip, oop, src)
}

/// Colex rank of a 5-card hand (sorted raw card indices), matching the layout of
/// the scatter-built bucket tables.
#[inline]
fn colex5_idx(hand: [Card; 5], binom: &[[u32; 6]; 53]) -> usize {
    let mut a = [
        hand[0].index(),
        hand[1].index(),
        hand[2].index(),
        hand[3].index(),
        hand[4].index(),
    ];
    a.sort_unstable();
    (binom[a[0] as usize][1]
        + binom[a[1] as usize][2]
        + binom[a[2] as usize][3]
        + binom[a[3] as usize][4]
        + binom[a[4] as usize][5]) as usize
}

fn shuffle(deck: &mut [Card], rng: &mut ChaCha8Rng) {
    for i in (1..deck.len()).rev() {
        let j = rng.gen_range(0..=i);
        deck.swap(i, j);
    }
}

fn sample(sigma: &[f64], rng: &mut ChaCha8Rng) -> usize {
    let r: f64 = rng.gen::<f64>();
    let mut acc = 0.0;
    for (i, &p) in sigma.iter().enumerate() {
        acc += p;
        if r < acc {
            return i;
        }
    }
    sigma.len() - 1
}

#[cfg(test)]
mod tests {
    use super::*;
    use deuce_game::abstraction::PreBucket;
    use deuce_game::SevenLow;

    fn tables(g: &SevenLow) -> Arc<BucketTables> {
        // reuse the repo-root cache if present (fast), else build + cache.
        Arc::new(BucketTables::load_or_build(g, "deuce", "../../ranges"))
    }

    #[test]
    fn bucket_table_matches_classifier() {
        let g = SevenLow;
        let t = tables(&g);
        let s = Solver::with_tables(&g, t, BlkKind::Deuce, false, Spot::new(Format::Cash, 100), 1);
        let hands = deuce_game::all_hands();
        let mut bad = 0;
        for i in (0..hands.len()).step_by(997) {
            let h = hands[i];
            if s.pre_b(h) != g.pre_bucket(h) || s.post_b(h) != g.post_bucket(h) {
                bad += 1;
            }
        }
        assert_eq!(bad, 0, "colex bucket-table lookups disagree with classifier");
    }

    #[test]
    fn engine_snows_in_position_and_exports_cleanly() {
        let g = SevenLow;
        let t = tables(&g);
        let mut s =
            Solver::with_tables(&g, t, BlkKind::Deuce, false, Spot::new(Format::Cash, 100), 7);
        s.run(800_000);

        let d3 = PreBucket::Draw3Plus.index();
        // IP snow of trash vs a 1-card-drawing BB, blocker-aggregated.
        let ip_node = s.opener_draw_after(1);
        let ip_snow: f64 = (0..NBLK).map(|b| s.avg(ip_node, d3 * NBLK + b)[0]).sum::<f64>() / NBLK as f64;
        // OOP snow of the same trash.
        let oop_node = s.tree().bb_draw_called;
        let oop_snow: f64 = (0..NBLK).map(|b| s.avg(oop_node, d3 * NBLK + b)[0]).sum::<f64>() / NBLK as f64;
        assert!(ip_snow > 0.10, "IP should snow trash (got {ip_snow:.3})");
        assert!(
            ip_snow > oop_snow + 0.05,
            "IP should snow far more than OOP (ip {ip_snow:.3} vs oop {oop_snow:.3})"
        );

        // the convergence certificate is finite and the strategy is sane.
        assert!(s.regret_bound_mbb().is_finite());

        // export is well-formed.
        let f = export_spot(&s, "cash", 100, 800_000);
        // pat-7 opens almost always; trash almost never.
        let rfi = &f.ranges.rfi;
        assert!(rfi["pat7"]["open"] > 0.9, "pat7 should open");
        assert!(rfi["draw3_plus"]["open"] < 0.25, "trash should rarely open");
        // RFI freqs sum to 1.
        for acts in rfi.values() {
            let sum: f64 = acts.values().sum();
            assert!((sum - 1.0).abs() < 1e-2, "rfi freqs must sum to 1 ({sum})");
        }
        // snow arrays have the right shape.
        assert_eq!(f.snow.ip_pat_by_vs_draw["draw3_plus"].len(), NUM_DRAW);
        assert_eq!(f.snow.ip_pat_by_blocker["draw3_plus"].len(), NBLK);
        assert_eq!(f.snow.ip_bluff_after_pat.len(), NBLK); // post-draw betting at 100bb
    }
}
