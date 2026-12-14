//! Builds the concrete 2-7 Single Draw game tree for an Opener(LP)-vs-BB spot.
//!
//! Structure: capped pre-draw raise ladder (fold / open / 3bet / 4bet / 5bet-jam)
//! -> when betting closes, the DRAW phase (BB draws, then opener draws, each a
//! public {pat,draw1,draw2} decision followed by a chance transition pre->post)
//! -> one post-draw betting round (>=50bb with chips behind) or a check-down
//! showdown -> equity-table showdown payoffs.
//!
//! Draw counts are public, so opener's draw + post-draw play branches on BB's
//! observed draw count (no node sharing across BB's draw actions).

use crate::config::{Format, Spot, TreeConfig, BIG_BLIND, BB_ANTE, SMALL_BLIND};
use crate::config::BetSizes;
use crate::precompute::{CardModel, DrawAction, NUM_DRAW_ACTIONS};
use crate::tree::{Matrix, NodeBody, NodeId, Tree, TreeArena};

const EPS: f64 = 1e-6;

const OPENER: usize = 0;
const BB: usize = 1;

struct Ctx<'a> {
    model: &'a CardModel,
    sizes: BetSizes,
    dead: f64, // external dead money from folded players (SB)
    bb_ante: f64, // BB ante (MTT): dead money posted BY the BB (charged to it at terminals)
    eff: f64,  // effective stack (max each player can invest)
    num_pre: usize,
    num_post: usize,
    allow_limp: bool, // offer the open-limp at the root
    open_jam: bool,   // offer an open-jam (all-in) at the root
    post_draw: bool,  // real post-draw betting round (else check-down leaf)
    ante_refund_compat: bool, // reproduce the pre-fix raise-war fold nets (see war_fold_nets)
}

/// Build the full solve tree for `spot` using the precomputed `model`. Bucket
/// dimensions are read from the model, so any [`Game`](crate::game::Game) works.
/// The tree shape comes from [`TreeConfig::for_spot`] (the recommended
/// production shape unless `DEUCE_HU_TREE=legacy`).
pub fn build_tree(spot: Spot, model: &CardModel) -> Tree {
    build_tree_with(spot, model, &TreeConfig::for_spot(spot))
}

/// Build the solve tree for `spot` with an explicit tree shape `cfg`
/// (open size, limp / open-jam / post-draw switches).
pub fn build_tree_with(spot: Spot, model: &CardModel, cfg: &TreeConfig) -> Tree {
    let sizes: BetSizes = cfg.sizes;
    let dead = SMALL_BLIND; // external dead money (folded SB)
    // The BB ante is the BB's OWN dead money: in the pot, charged to the BB at
    // terminals (so folding forfeits it — which is what makes antes widen defense).
    // It is NOT part of the BB's live commit, so the BB still owes its blind to a raise.
    let bb_ante = match spot.format {
        Format::Mtt => BB_ANTE,
        Format::Cash => 0.0,
    };
    let bb_init = BIG_BLIND; // LIVE blind only
    let eff = spot.depth_bb;
    let ctx = Ctx {
        model,
        sizes,
        dead,
        bb_ante,
        eff,
        num_pre: model.pre_prior.len(),
        num_post: model.equity.share.len(),
        // Open-limping is only non-degenerate when a post-draw betting street
        // exists to play the limped pot (ADR-0016); the legacy config gates both
        // to >=50bb, the recommended one enables both everywhere.
        allow_limp: cfg.allow_limp,
        open_jam: cfg.open_jam,
        post_draw: cfg.post_draw_betting,
        ante_refund_compat: cfg.ante_refund_compat,
    };

    let mut a = TreeArena::new();
    // Pre-draw root: opener to act, opener invested 0, BB invested bb_init.
    let invested = [0.0, bb_init];
    let root = build_opener_open(&mut a, &ctx, invested);

    let pre_prior = model.pre_prior.clone();
    a.finish(root, [pre_prior.clone(), pre_prior])
}

// ---- pre-draw betting ----

/// Opener's opening decision: Fold or Open.
fn build_opener_open(a: &mut TreeArena, ctx: &Ctx, invested: [f64; 2]) -> NodeId {
    let sp = [ctx.num_pre, ctx.num_pre];
    // Fold: opener gives up, BB wins the dead money.
    let fold = fold_terminal(a, sp, 0.0, ctx.dead, "open:fold");
    // Open to size (capped at all-in).
    let open_to = cap(ctx.sizes.open_to, ctx.eff);
    let mut inv = invested;
    inv[OPENER] = open_to;
    let after_open = build_bb_vs_open(a, ctx, inv);
    // Children order is fixed for export: [fold, open, (limp), (jam)]. Exporters
    // identify the optional children by node label ("bb-vs-limp" /
    // "bb-vs-openjam"), never by position alone.
    let mut children = vec![fold, after_open];
    if ctx.allow_limp {
        // Limp = opener just completes to the big blind (matches BB's live blind).
        let mut linv = invested;
        linv[OPENER] = BIG_BLIND;
        children.push(build_bb_vs_limp(a, ctx, linv));
    }
    if ctx.open_jam && ctx.eff > open_to + EPS {
        // Open-jam: the opener moves all-in; BB folds or calls.
        let mut jinv = invested;
        jinv[OPENER] = ctx.eff;
        children.push(build_bb_vs_openjam(a, ctx, jinv));
    }
    a.push(
        sp,
        NodeBody::Decision {
            player: OPENER,
            children,
        },
        "opener-open",
    )
}

/// BB facing the opener's open-jam: Fold or Call (all-in).
fn build_bb_vs_openjam(a: &mut TreeArena, ctx: &Ctx, invested: [f64; 2]) -> NodeId {
    let sp = [ctx.num_pre, ctx.num_pre];
    let (o_net, b_net) = fold_nets(ctx, invested, BB);
    let fold = fold_terminal(a, sp, o_net, b_net, "bb:fold-vopenjam");
    let mut call_inv = invested;
    call_inv[BB] = ctx.eff;
    let call = build_draw(a, ctx, call_inv);
    a.push(
        sp,
        NodeBody::Decision {
            player: BB,
            children: vec![fold, call],
        },
        "bb-vs-openjam",
    )
}

// ---- limp line (open-limp) ----

/// Node label of the limper's decision facing the BB's iso number `i` (index
/// into [`BetSizes::iso_ladder`]): `opener-vs-iso` (the ~pot iso),
/// `opener-vs-iso-big` (the large iso / jam), `opener-vs-iso-3` (study control).
pub fn opener_vs_iso_label(i: usize) -> &'static str {
    match i {
        0 => "opener-vs-iso",
        1 => "opener-vs-iso-big",
        _ => "opener-vs-iso-3",
    }
}

/// BB facing a limp (both in for 1bb): Check (→ limped pot) or one iso-raise per
/// size in the iso lattice (smallest first). Sizes that cap to the same all-in
/// collapse into the first of them.
fn build_bb_vs_limp(a: &mut TreeArena, ctx: &Ctx, invested: [f64; 2]) -> NodeId {
    let sp = [ctx.num_pre, ctx.num_pre];
    // Check -> betting closes at the limp; play the limped pot (draw + post-draw).
    let mut children = vec![build_draw(a, ctx, invested)];
    let mut seen: Vec<f64> = Vec::new();
    for (i, (iso, iso3)) in ctx.sizes.iso_ladder().into_iter().enumerate() {
        if let Some(iso_to) = raise_to(ctx, iso, invested[OPENER]) {
            if seen.iter().any(|&x| (x - iso_to).abs() < 1e-9) {
                continue;
            }
            seen.push(iso_to);
            let mut inv = invested;
            inv[BB] = iso_to;
            children.push(build_opener_vs_iso(a, ctx, inv, iso3, opener_vs_iso_label(i)));
        }
    }
    a.push(sp, NodeBody::Decision { player: BB, children }, "bb-vs-limp")
}

/// Opener (the limper) facing BB's iso-raise: Fold, Call, 3bet (to `iso_3bet_to`,
/// capped at all-in; absent when the iso is already all-in).
fn build_opener_vs_iso(a: &mut TreeArena, ctx: &Ctx, invested: [f64; 2], iso_3bet_to: f64, label: &str) -> NodeId {
    let sp = [ctx.num_pre, ctx.num_pre];
    let mut children = Vec::new();
    // Fold -> BB wins.
    let (o_net, b_net) = fold_nets(ctx, invested, OPENER);
    children.push(fold_terminal(a, sp, o_net, b_net, "o:fold-viso"));
    // Call -> draw.
    let mut call_inv = invested;
    call_inv[OPENER] = invested[BB];
    children.push(build_draw(a, ctx, call_inv));
    // 3bet the iso.
    if let Some(three_to) = raise_to(ctx, iso_3bet_to, invested[BB]) {
        let mut inv = invested;
        inv[OPENER] = three_to;
        children.push(build_bb_vs_iso3bet(a, ctx, inv));
    }
    a.push(sp, NodeBody::Decision { player: OPENER, children }, label)
}

/// BB facing the opener's re-raise over the iso: Fold, Call, Jam.
fn build_bb_vs_iso3bet(a: &mut TreeArena, ctx: &Ctx, invested: [f64; 2]) -> NodeId {
    let sp = [ctx.num_pre, ctx.num_pre];
    let mut children = Vec::new();
    let (o_net, b_net) = fold_nets(ctx, invested, BB);
    children.push(fold_terminal(a, sp, o_net, b_net, "bb:fold-viso3b"));
    let mut call_inv = invested;
    call_inv[BB] = invested[OPENER];
    children.push(build_draw(a, ctx, call_inv));
    if ctx.eff > invested[OPENER] + EPS {
        let mut inv = invested;
        inv[BB] = ctx.eff;
        children.push(build_opener_vs_jam(a, ctx, inv));
    }
    a.push(sp, NodeBody::Decision { player: BB, children }, "bb-vs-iso3bet")
}

/// Node label of the opener's decision facing a BB 3-bet over the open:
/// `opener-vs-3bet` for the primary 3-bet (`BetSizes::three_bet_to`), and for an
/// extra 3-bet (`BetSizes::extra_three_bets`) `opener-vs-3bet-jam` when it is
/// all-in, else `opener-vs-3bet-small` / `opener-vs-3bet-big` relative to the
/// (capped) primary.
pub fn opener_vs_3bet_label(primary: bool, three_to: f64, primary_to: f64, eff: f64) -> &'static str {
    if primary {
        "opener-vs-3bet"
    } else if three_to >= eff - EPS {
        "opener-vs-3bet-jam"
    } else if three_to < primary_to {
        "opener-vs-3bet-small"
    } else {
        "opener-vs-3bet-big"
    }
}

/// BB facing the open: Fold, Call, 3bet (primary), then one child per extra
/// 3-bet size (`BetSizes::extra_three_bets`, off in production). Sizes that
/// cap to the same amount collapse into the first of them.
fn build_bb_vs_open(a: &mut TreeArena, ctx: &Ctx, invested: [f64; 2]) -> NodeId {
    let sp = [ctx.num_pre, ctx.num_pre];
    let mut children = Vec::new();

    // Fold -> opener wins pot.
    let (o_net, b_net) = fold_nets(ctx, invested, BB);
    let fold = fold_terminal(a, sp, o_net, b_net, "bb:fold");
    children.push(fold);

    // Call -> betting closes, go to draw.
    let mut call_inv = invested;
    call_inv[BB] = invested[OPENER];
    let call = build_draw(a, ctx, call_inv);
    children.push(call);

    // 3bets (if room to raise): primary first, then the extra sizes.
    let mut seen: Vec<f64> = Vec::new();
    let mut primary_to = f64::INFINITY;
    for (i, (three, four)) in ctx.sizes.three_bet_ladder().into_iter().enumerate() {
        if let Some(three_to) = raise_to(ctx, three, invested[OPENER]) {
            if seen.iter().any(|&x| (x - three_to).abs() < 1e-9) {
                continue;
            }
            seen.push(three_to);
            if i == 0 {
                primary_to = three_to;
            }
            let label = opener_vs_3bet_label(i == 0, three_to, primary_to, ctx.eff);
            let mut inv = invested;
            inv[BB] = three_to;
            children.push(build_opener_vs_3bet(a, ctx, inv, four, label));
        }
    }

    a.push(
        sp,
        NodeBody::Decision {
            player: BB,
            children,
        },
        "bb-vs-open",
    )
}

/// Opener facing a 3-bet: Fold, Call, 4bet (to `four_bet_to`, capped at
/// all-in; absent when the 3-bet is already all-in).
fn build_opener_vs_3bet(a: &mut TreeArena, ctx: &Ctx, invested: [f64; 2], four_bet_to: f64, label: &str) -> NodeId {
    let sp = [ctx.num_pre, ctx.num_pre];
    let mut children = Vec::new();

    // Fold -> BB wins.
    let (o_net, b_net) = war_fold_nets(ctx, invested, OPENER);
    children.push(fold_terminal(a, sp, o_net, b_net, "o:fold-v3b"));
    // Call -> draw.
    let mut call_inv = invested;
    call_inv[OPENER] = invested[BB];
    children.push(build_draw(a, ctx, call_inv));
    // 4bet.
    if let Some(four_to) = raise_to(ctx, four_bet_to, invested[BB]) {
        let mut inv = invested;
        inv[OPENER] = four_to;
        children.push(build_bb_vs_4bet(a, ctx, inv));
    }

    a.push(
        sp,
        NodeBody::Decision {
            player: OPENER,
            children,
        },
        label,
    )
}

/// BB facing the 4-bet: Fold, Call, Jam.
fn build_bb_vs_4bet(a: &mut TreeArena, ctx: &Ctx, invested: [f64; 2]) -> NodeId {
    let sp = [ctx.num_pre, ctx.num_pre];
    let mut children = Vec::new();

    let (o_net, b_net) = war_fold_nets(ctx, invested, BB);
    children.push(fold_terminal(a, sp, o_net, b_net, "bb:fold-v4b"));
    let mut call_inv = invested;
    call_inv[BB] = invested[OPENER];
    children.push(build_draw(a, ctx, call_inv));
    // Jam (all-in) if there is room.
    if ctx.eff > invested[OPENER] + EPS {
        let mut inv = invested;
        inv[BB] = ctx.eff;
        children.push(build_opener_vs_jam(a, ctx, inv));
    }

    a.push(
        sp,
        NodeBody::Decision {
            player: BB,
            children,
        },
        "bb-vs-4bet",
    )
}

/// Opener facing the 5-bet jam: Fold or Call (all-in).
fn build_opener_vs_jam(a: &mut TreeArena, ctx: &Ctx, invested: [f64; 2]) -> NodeId {
    let sp = [ctx.num_pre, ctx.num_pre];
    let (o_net, b_net) = war_fold_nets(ctx, invested, OPENER);
    let fold = fold_terminal(a, sp, o_net, b_net, "o:fold-vjam");
    let mut call_inv = invested;
    call_inv[OPENER] = ctx.eff.min(invested[BB]); // call all-in
    let call = build_draw(a, ctx, call_inv);
    a.push(
        sp,
        NodeBody::Decision {
            player: OPENER,
            children: vec![fold, call],
        },
        "opener-vs-jam",
    )
}

// ---- draw phase ----

/// Both players are in for `invested`; build BB draw -> opener draw -> post-draw.
fn build_draw(a: &mut TreeArena, ctx: &Ctx, invested: [f64; 2]) -> NodeId {
    // BB (OOP) draws first. Node space: both pre.
    let sp = [ctx.num_pre, ctx.num_pre];
    let mut bb_children = Vec::with_capacity(NUM_DRAW_ACTIONS);
    for (ai, action) in DrawAction::ALL.iter().enumerate() {
        // BB transition pre->post for this action.
        let matrix = transition_matrix(ctx, ai);
        // child of the transition is opener's draw decision (BB now post).
        let opener_draw = build_opener_draw(a, ctx, invested);
        let trans = a.push(
            [ctx.num_pre, ctx.num_pre],
            NodeBody::Transition {
                player: BB,
                matrix,
                child: opener_draw,
            },
            format!("bb-draw-{}", action.label()),
        );
        bb_children.push(trans);
    }
    a.push(
        sp,
        NodeBody::Decision {
            player: BB,
            children: bb_children,
        },
        "bb-draw",
    )
}

/// Opener's draw decision (opener pre = 13, BB already post = 10).
fn build_opener_draw(a: &mut TreeArena, ctx: &Ctx, invested: [f64; 2]) -> NodeId {
    let sp = [ctx.num_pre, ctx.num_post];
    let mut children = Vec::with_capacity(NUM_DRAW_ACTIONS);
    for (ai, action) in DrawAction::ALL.iter().enumerate() {
        let matrix = transition_matrix(ctx, ai);
        let post = build_post_draw(a, ctx, invested);
        let trans = a.push(
            [ctx.num_pre, ctx.num_post],
            NodeBody::Transition {
                player: OPENER,
                matrix,
                child: post,
            },
            format!("opener-draw-{}", action.label()),
        );
        children.push(trans);
    }
    a.push(
        sp,
        NodeBody::Decision {
            player: OPENER,
            children,
        },
        "opener-draw",
    )
}

// ---- post-draw ----

/// After both draws: a post-draw betting round (if depth/chips allow) else showdown.
fn build_post_draw(a: &mut TreeArena, ctx: &Ctx, invested: [f64; 2]) -> NodeId {
    let rem0 = ctx.eff - invested[OPENER];
    let rem1 = ctx.eff - invested[BB];
    let betting = post_draw_betting_enabled(ctx) && rem0 > EPS && rem1 > EPS;
    if !betting {
        return showdown(a, ctx, invested);
    }
    // OOP (BB) acts first: Check or Bet.
    build_pd_oop_first(a, ctx, invested)
}

fn build_pd_oop_first(a: &mut TreeArena, ctx: &Ctx, invested: [f64; 2]) -> NodeId {
    let sp = [ctx.num_post, ctx.num_post];
    // Check -> opener acts; then one Bet child per lattice size.
    let mut children = vec![build_pd_ip_after_check(a, ctx, invested)];
    for bet_to in bet_tos(ctx, invested, BB) {
        let mut inv = invested;
        inv[BB] = bet_to;
        children.push(build_pd_vs_bet(a, ctx, inv, OPENER));
    }
    a.push(sp, NodeBody::Decision { player: BB, children }, "pd-bb")
}

fn build_pd_ip_after_check(a: &mut TreeArena, ctx: &Ctx, invested: [f64; 2]) -> NodeId {
    let sp = [ctx.num_post, ctx.num_post];
    // Opener: Check (showdown) or one Bet child per lattice size.
    let mut children = vec![showdown(a, ctx, invested)];
    for bet_to in bet_tos(ctx, invested, OPENER) {
        let mut inv = invested;
        inv[OPENER] = bet_to;
        children.push(build_pd_vs_bet(a, ctx, inv, BB));
    }
    a.push(sp, NodeBody::Decision { player: OPENER, children }, "pd-opener-check")
}

/// `caller` faces a bet: Fold, Call, then sized raises (each a multiple of the bet
/// wager, capped at all-in). A raise that caps to all-in is offered as a jam.
fn build_pd_vs_bet(a: &mut TreeArena, ctx: &Ctx, invested: [f64; 2], caller: usize) -> NodeId {
    let sp = [ctx.num_post, ctx.num_post];
    let bettor = 1 - caller;
    let mut children = Vec::new();

    // Fold.
    let (o_net, b_net) = fold_nets(ctx, invested, caller);
    children.push(fold_terminal(a, sp, o_net, b_net, "pd-fold"));
    // Call -> showdown.
    let mut call_inv = invested;
    call_inv[caller] = invested[bettor].min(ctx.eff);
    children.push(showdown(a, ctx, call_inv));

    // Sized raises: raise "to" = caller_base + mult × bet_wager, capped to all-in.
    let base = invested[caller];
    let bet_wager = invested[bettor] - base;
    let mut raise_tos: Vec<f64> = Vec::new();
    for &mult in &ctx.sizes.post_draw_raise_mults {
        let to = (base + mult * bet_wager).min(ctx.eff);
        // must exceed the bet to be a legal raise, and be distinct from prior raises
        if to > invested[bettor] + EPS && !raise_tos.iter().any(|&x| (x - to).abs() < 1e-6) {
            raise_tos.push(to);
        }
    }
    for to in raise_tos {
        let mut inv = invested;
        inv[caller] = to;
        if to >= ctx.eff - EPS {
            // raise caps to all-in -> jam
            children.push(build_pd_vs_jam(a, ctx, inv, bettor));
        } else {
            children.push(build_pd_vs_raise(a, ctx, inv, bettor));
        }
    }

    a.push(sp, NodeBody::Decision { player: caller, children }, "pd-vs-bet")
}

/// `caller` faces a sized raise: Fold, Call, or Jam (all-in). Caps the raise depth.
fn build_pd_vs_raise(a: &mut TreeArena, ctx: &Ctx, invested: [f64; 2], caller: usize) -> NodeId {
    let sp = [ctx.num_post, ctx.num_post];
    let raiser = 1 - caller;
    let mut children = Vec::new();
    let (o_net, b_net) = fold_nets(ctx, invested, caller);
    children.push(fold_terminal(a, sp, o_net, b_net, "pd-fold-vraise"));
    let mut call_inv = invested;
    call_inv[caller] = invested[raiser].min(ctx.eff);
    children.push(showdown(a, ctx, call_inv));
    if ctx.eff > invested[raiser] + EPS {
        let mut inv = invested;
        inv[caller] = ctx.eff;
        children.push(build_pd_vs_jam(a, ctx, inv, raiser));
    }
    a.push(sp, NodeBody::Decision { player: caller, children }, "pd-vs-raise")
}

/// `caller` faces an all-in jam: Fold or Call.
fn build_pd_vs_jam(a: &mut TreeArena, ctx: &Ctx, invested: [f64; 2], caller: usize) -> NodeId {
    let sp = [ctx.num_post, ctx.num_post];
    let jammer = 1 - caller;
    let (o_net, b_net) = fold_nets(ctx, invested, caller);
    let fold = fold_terminal(a, sp, o_net, b_net, "pd-fold-vjam");
    let mut call_inv = invested;
    call_inv[caller] = invested[jammer].min(ctx.eff);
    let call = showdown(a, ctx, call_inv);
    a.push(
        sp,
        NodeBody::Decision {
            player: caller,
            children: vec![fold, call],
        },
        "pd-vs-jam",
    )
}

// ---- terminals ----

fn showdown(a: &mut TreeArena, ctx: &Ctx, invested: [f64; 2]) -> NodeId {
    let sp = [ctx.num_post, ctx.num_post];
    let p = pot(ctx, invested);
    let mut p0 = vec![vec![0.0; ctx.num_post]; ctx.num_post];
    let mut p1 = vec![vec![0.0; ctx.num_post]; ctx.num_post];
    for b0 in 0..ctx.num_post {
        for b1 in 0..ctx.num_post {
            let eq0 = ctx.model.equity.share[b0][b1]; // opener equity
            p0[b0][b1] = eq0 * p - invested[OPENER];
            p1[b0][b1] = (1.0 - eq0) * p - invested[BB] - ctx.bb_ante;
        }
    }
    a.push(sp, NodeBody::Terminal { p0, p1 }, "showdown")
}

fn fold_terminal(
    a: &mut TreeArena,
    sp: [usize; 2],
    opener_net: f64,
    bb_net: f64,
    label: &str,
) -> NodeId {
    let p0 = vec![vec![opener_net; sp[1]]; sp[0]];
    let p1 = vec![vec![bb_net; sp[1]]; sp[0]];
    a.push(sp, NodeBody::Terminal { p0, p1 }, label.to_string())
}

// ---- helpers ----

fn pot(ctx: &Ctx, invested: [f64; 2]) -> f64 {
    invested[OPENER] + invested[BB] + ctx.dead + ctx.bb_ante
}

/// Net results when `folder` folds. The folder always has the lower investment
/// (they declined to match a bet), so the winner reclaims their own chips as part
/// of the pot: `winner_net = pot - invested[winner] = invested[folder] + dead`,
/// `folder_net = -invested[folder]`.
fn fold_nets(ctx: &Ctx, invested: [f64; 2], folder: usize) -> (f64, f64) {
    let winner = 1 - folder;
    let p = pot(ctx, invested);
    // The BB is charged its ante regardless of who wins (it posted it, dead).
    let ante = [0.0, ctx.bb_ante];
    let mut net = [0.0; 2];
    net[winner] = p - invested[winner] - ante[winner];
    net[folder] = -invested[folder] - ante[folder];
    (net[OPENER], net[BB])
}

/// Fold nets for the open-line raise war (opener folds to the 3-bet / 5-bet jam,
/// BB folds to the 4-bet). These terminals used to hand-roll the nets without
/// charging the BB its ante (`o:fold-v3b`/`o:fold-vjam` paid the BB `pot -
/// invested[BB]`, `bb:fold-v4b` charged it only `invested[BB]`), so in MTT the
/// BB's 1.5bb ante was refunded on exactly these lines and the terminal sums were
/// `dead + ante` instead of `dead` — a non-constant-sum game that made opening
/// artificially worse than limping. `ctx.ante_refund_compat` reproduces the old
/// numbers bit-for-bit; otherwise this is [`fold_nets`]. Cash (ante 0) is
/// identical either way.
fn war_fold_nets(ctx: &Ctx, invested: [f64; 2], folder: usize) -> (f64, f64) {
    if ctx.ante_refund_compat {
        let p = pot(ctx, invested);
        if folder == OPENER {
            (-invested[OPENER], p - invested[BB])
        } else {
            (p - invested[OPENER], -invested[BB])
        }
    } else {
        fold_nets(ctx, invested, folder)
    }
}

fn post_draw_betting_enabled(ctx: &Ctx) -> bool {
    // From the TreeConfig (legacy: eff >= 50, mirroring Spot::has_post_draw_betting).
    ctx.post_draw
}

/// A raise "to" target, capped at the effective stack; `None` if there is no room
/// to raise above the current level.
fn raise_to(ctx: &Ctx, target: f64, current_to: f64) -> Option<f64> {
    if ctx.eff <= current_to + EPS {
        return None;
    }
    Some(target.min(ctx.eff).max(current_to))
}

fn cap(v: f64, eff: f64) -> f64 {
    v.min(eff)
}

/// Post-draw bet "to" amount for `player`, or `None` if no chips to bet.
/// Post-draw bet "to" amounts for `player`: one per pot-fraction in the lattice,
/// each capped to all-in, deduped (so sizes collapse when stacks are shallow),
/// ascending. Empty when the player has no chips behind.
fn bet_tos(ctx: &Ctx, invested: [f64; 2], player: usize) -> Vec<f64> {
    let rem = ctx.eff - invested[player];
    if rem <= EPS {
        return Vec::new();
    }
    let p = pot(ctx, invested);
    let mut tos: Vec<f64> = Vec::new();
    for &frac in &ctx.sizes.post_draw_bet_fracs {
        let bet = (frac * p).min(rem);
        let to = invested[player] + bet;
        if to > invested[player] + EPS && !tos.iter().any(|&x| (x - to).abs() < 1e-6) {
            tos.push(to);
        }
    }
    tos.sort_by(|a, b| a.partial_cmp(b).unwrap());
    tos
}

/// The 13x10 transition matrix `T[pre][post]` for draw action index `ai`.
fn transition_matrix(ctx: &Ctx, ai: usize) -> Matrix {
    (0..ctx.num_pre)
        .map(|pre| ctx.model.transition.t[pre][ai].clone())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tiny_model() -> CardModel {
        // Load the cached model; tests require it to be built once.
        CardModel::load("../../ranges/card_model.json")
            .or_else(|| CardModel::load("ranges/card_model.json"))
            .expect("run `cargo run -p deuce-game --release --example build_model` first")
    }

    #[test]
    fn tree_builds_and_is_bounded() {
        let m = tiny_model();
        for spot in Spot::all_for(Format::Cash) {
            let tree = build_tree(spot, &m);
            assert!(tree.nodes.len() > 10);
            let isets = tree.infoset_count();
            assert!(
                isets < 100_000,
                "infoset count {isets} too large for depth {}",
                spot.depth_bb
            );
        }
        for spot in Spot::all_for(Format::Mtt) {
            let tree = build_tree(spot, &m);
            assert!(tree.infoset_count() < 100_000);
        }
    }

    fn root_child_labels(tree: &Tree) -> Vec<String> {
        match &tree.nodes[tree.root].body {
            NodeBody::Decision { children, .. } => {
                children.iter().map(|&c| tree.nodes[c].label.clone()).collect()
            }
            _ => unreachable!(),
        }
    }

    fn assert_constant_sum(tree: &Tree, what: &str) -> usize {
        let mut n = 0;
        for node in &tree.nodes {
            if let NodeBody::Terminal { p0, p1 } = &node.body {
                n += 1;
                for (r0, r1) in p0.iter().zip(p1) {
                    for (a, b) in r0.iter().zip(r1) {
                        assert!(
                            (a + b - SMALL_BLIND).abs() < 1e-9,
                            "{what}: {} sums to {}",
                            node.label,
                            a + b
                        );
                    }
                }
            }
        }
        n
    }

    /// Labels of every node reachable in `tree`.
    fn labels(tree: &Tree) -> std::collections::BTreeSet<String> {
        tree.nodes.iter().map(|n| n.label.clone()).collect()
    }

    /// Every terminal's payoffs must sum to the external dead money (the folded
    /// SB), in cash AND MTT, at every production depth, on every line — open,
    /// raise war, open-jam, limp, both iso sizes (and a 3-iso control): the BB
    /// ante is the BB's own chips, so it may never be created or refunded.
    /// Guards the raise-war fold terminals that used to refund the ante.
    #[test]
    fn every_terminal_is_constant_sum() {
        let m = tiny_model();
        let mut spots = Spot::all_for(Format::Cash);
        spots.extend(Spot::all_for(Format::Mtt));
        for spot in spots {
            let what = format!("{} {}", spot.format.slug(), spot.depth_bb);
            // production tree (limp, two isos, open-jam at <=25bb)
            let cfg = TreeConfig::recommended(spot);
            let tree = build_tree_with(spot, &m, &cfg);
            assert!(assert_constant_sum(&tree, &what) > 0);
            let l = labels(&tree);
            assert!(l.contains("opener-vs-iso") && l.contains("opener-vs-iso-big"), "{what}: both isos");
            assert_eq!(l.contains("bb-vs-openjam"), spot.depth_bb <= 25.0, "{what}: open-jam gate");
            // forced open-jam + 3-iso control at every depth
            let mut c3 = cfg;
            c3.open_jam = true;
            c3.sizes.extra_isos[1] = (c3.sizes.iso_to + 1.0, c3.sizes.iso_3bet_to + 3.0);
            let t3 = build_tree_with(spot, &m, &c3);
            assert_constant_sum(&t3, &format!("{what} ctl"));
            assert!(labels(&t3).contains("bb-vs-openjam"));
            // legacy shape too
            assert_constant_sum(&build_tree_with(spot, &m, &TreeConfig::legacy(spot)), &format!("{what} legacy"));
            // production BB 3-bet lattice: 3.4x + a small 2.5x 3-bet (each with
            // its own 4-bet), plus the 3-bet jam (unless the 3.4x is all-in)
            let cr = cfg;
            let l = labels(&tree);
            assert!(l.contains("opener-vs-3bet") && l.contains("opener-vs-3bet-small"), "{what}: small 3-bet");
            let want_jam = cr.sizes.three_bet_to < spot.depth_bb;
            assert_eq!(l.contains("opener-vs-3bet-jam"), want_jam, "{what}: 3-bet jam gate");
            assert!(!l.contains("opener-vs-3bet-big"), "{what}");
            // the single-3-bet (pre-check) tree
            let mut c1 = cfg;
            c1.sizes.extra_three_bets = [(0.0, 0.0); 3];
            let t1 = build_tree_with(spot, &m, &c1);
            assert_constant_sum(&t1, &format!("{what} single3b"));
            assert!(!labels(&t1).iter().any(|x| x.starts_with("opener-vs-3bet-")), "{what}");
            // a big extra 3-bet and a 3-bet jam on top of the small one, any depth
            let mut cb = cr;
            cb.sizes.extra_three_bets = [cr.sizes.extra_three_bets[0], (cr.sizes.three_bet_to * 1.4, cr.sizes.three_bet_to * 3.0), (spot.depth_bb, spot.depth_bb)];
            assert_constant_sum(&build_tree_with(spot, &m, &cb), &format!("{what} big3b"));
        }
    }

    /// The BB-vs-open node offers fold, call, the primary 3-bet, then one child
    /// per extra 3-bet (production: 2.5x and the jam); the opener answers each sized 3-bet
    /// with fold / call / 4-bet and the 3-bet jam with fold / call.
    #[test]
    fn bb_vs_open_children_follow_the_3bet_ladder() {
        let m = tiny_model();
        let kids_of = |tree: &Tree, n: usize| -> Vec<String> {
            let NodeBody::Decision { children, .. } = &tree.nodes[n].body else { unreachable!() };
            children.iter().map(|&c| tree.nodes[c].label.clone()).collect()
        };
        for (fmt, d) in [(Format::Cash, 100u32), (Format::Mtt, 40), (Format::Mtt, 20)] {
            let spot = Spot::new(fmt, d);
            let cfg = TreeConfig::recommended(spot);
            let mut c1 = cfg;
            c1.sizes.extra_three_bets = [(0.0, 0.0); 3];
            let single = build_tree_with(spot, &m, &c1);
            let bb = single.nodes.iter().position(|n| n.label == "bb-vs-open").unwrap();
            assert_eq!(kids_of(&single, bb), ["bb:fold", "bb-draw", "opener-vs-3bet"], "single {d}");
            let cr = cfg;
            let small = (2.5f64 * cr.sizes.open_to * 10.0).round() / 10.0;
            assert_eq!(cr.sizes.three_bet_ladder()[1].0, small);
            let tree = build_tree_with(spot, &m, &cr);
            let bb = tree.nodes.iter().position(|n| n.label == "bb-vs-open").unwrap();
            let kids = kids_of(&tree, bb);
            let want = vec!["bb:fold", "bb-draw", "opener-vs-3bet", "opener-vs-3bet-small", "opener-vs-3bet-jam"];
            assert_eq!(kids, want, "rich {} {d}", fmt.slug());
            let NodeBody::Decision { children, .. } = &tree.nodes[bb].body else { unreachable!() };
            for (k, &c) in children.iter().enumerate().skip(2) {
                let n = kids_of(&tree, c).len();
                assert_eq!(n, if k == 4 { 2 } else { 3 }, "{} {d} 3-bet #{k}", fmt.slug());
            }
        }
    }

    /// The BB-vs-limp node offers check + one child per distinct iso size, in
    /// ladder order, with the labels the exporters key on.
    #[test]
    fn bb_vs_limp_children_follow_the_iso_ladder() {
        let m = tiny_model();
        for (fmt, d, n_iso3) in [(Format::Cash, 100u32, 3usize), (Format::Mtt, 40, 3), (Format::Mtt, 20, 2), (Format::Mtt, 10, 2)] {
            let spot = Spot::new(fmt, d);
            let tree = build_tree_with(spot, &m, &TreeConfig::recommended(spot));
            let limp = tree.nodes.iter().position(|n| n.label == "bb-vs-limp").unwrap();
            let NodeBody::Decision { children, .. } = &tree.nodes[limp].body else { unreachable!() };
            let kids: Vec<&str> = children.iter().map(|&c| tree.nodes[c].label.as_str()).collect();
            assert_eq!(kids, ["bb-draw", "opener-vs-iso", "opener-vs-iso-big"], "{d}");
            // small iso: fold/call/3bet; big iso: fold/call(/3bet unless all-in)
            for (k, want) in [(1usize, 3usize), (2, n_iso3)] {
                let NodeBody::Decision { children: c, .. } = &tree.nodes[children[k]].body else { unreachable!() };
                assert_eq!(c.len(), want, "{} {d} iso #{k}", fmt.slug());
            }
        }
    }

    #[test]
    fn production_sizes_scale_with_the_open() {
        let s = Spot::new(Format::Cash, 100);
        let b = BetSizes::for_spot(s).with_scaled_ladder(2.5);
        assert_eq!((b.three_bet_to, b.four_bet_to), (8.5, 19.0));
        let b = BetSizes::for_spot(s).with_scaled_ladder(2.2);
        assert_eq!((b.three_bet_to, b.four_bet_to), (7.5, 16.8));
        let c = BetSizes::for_spot(s).with_two_isos(s);
        assert_eq!(c.iso_ladder(), vec![(3.5, 10.0), (6.0, 17.5)]);
        let m = Spot::new(Format::Mtt, 40);
        assert_eq!(BetSizes::for_spot(m).with_two_isos(m).iso_ladder(), vec![(5.0, 14.5), (9.0, 26.0)]);
        let m = Spot::new(Format::Mtt, 20);
        assert_eq!(BetSizes::for_spot(m).with_two_isos(m).iso_ladder()[1].0, 20.0);
    }

    /// The extra 3-bets follow the open when the ladder is rescaled; the jam
    /// stays the jam.
    #[test]
    fn extra_three_bets_rescale_with_the_open() {
        let s = Spot::new(Format::Mtt, 30);
        let b = BetSizes::for_spot(s).with_scaled_ladder(4.0).with_rich_three_bets(s);
        assert_eq!(b.three_bet_ladder(), vec![(13.6, 30.4), (10.0, 22.3), (f64::INFINITY, f64::INFINITY)]);
        assert_eq!(b.with_scaled_ladder(2.75).three_bet_ladder()[1], (6.9, 15.4));
        for o in [2.0, 2.2, 2.3, 2.5, 2.75, 3.0, 3.5, 4.5, 5.0, 5.5, 6.0, 6.5, 7.0] {
            let fresh = BetSizes::for_spot(s).with_scaled_ladder(o).with_rich_three_bets(s);
            assert_eq!(b.with_scaled_ladder(o).three_bet_ladder(), fresh.three_bet_ladder(), "{o}");
        }
        let c = Spot::new(Format::Cash, 100);
        assert_eq!(
            crate::config::recommended_sizes_for("deuce", c).three_bet_ladder()[..2],
            [(crate::config::recommended_sizes_for("deuce", c).three_bet_to, crate::config::recommended_sizes_for("deuce", c).four_bet_to), (
                ((2.5 * crate::config::recommended_open_to_for("deuce", c) * 10.0f64).round() / 10.0),
                ((2.235 * ((2.5 * crate::config::recommended_open_to_for("deuce", c) * 10.0f64).round() / 10.0) * 10.0f64).round() / 10.0)
            )]
        );
        assert_eq!(crate::config::recommended_sizes_for("deuce", c).three_bet_ladder()[2].0, f64::INFINITY);
    }

    /// The compat switch really reproduces the old (ante-refunding) terminals.
    #[test]
    fn ante_refund_compat_reproduces_old_nets() {
        let m = tiny_model();
        let spot = Spot::new(Format::Mtt, 40);
        let mut cfg = TreeConfig::legacy(spot);
        cfg.ante_refund_compat = true;
        let tree = build_tree_with(spot, &m, &cfg);
        let bad = tree.nodes.iter().any(|n| match &n.body {
            NodeBody::Terminal { p0, p1 } if n.label == "o:fold-v3b" => {
                (p0[0][0] + p1[0][0] - (SMALL_BLIND + BB_ANTE)).abs() < 1e-9
            }
            _ => false,
        });
        assert!(bad, "compat must keep the old dead+ante sum on o:fold-v3b");
    }

    #[test]
    fn legacy_gates_limp_to_50bb() {
        let m = tiny_model();
        let deep = build_tree_with(Spot::new(Format::Cash, 100), &m, &TreeConfig::legacy(Spot::new(Format::Cash, 100)));
        assert_eq!(root_child_labels(&deep), ["open:fold", "bb-vs-open", "bb-vs-limp"]);
        let s = Spot::new(Format::Mtt, 30);
        let short = build_tree_with(s, &m, &TreeConfig::legacy(s));
        assert_eq!(root_child_labels(&short), ["open:fold", "bb-vs-open"]);
    }

    #[test]
    fn recommended_trees_are_bounded_and_have_limp_and_jam() {
        let m = tiny_model();
        let mut spots = Spot::all_for(Format::Cash);
        spots.extend(Spot::all_for(Format::Mtt));
        for spot in spots {
            let cfg = TreeConfig::recommended(spot);
            let tree = build_tree_with(spot, &m, &cfg);
            assert!(tree.infoset_count() < 100_000, "{} {}bb", spot.format.slug(), spot.depth_bb);
            let labels = root_child_labels(&tree);
            assert!(labels.contains(&"bb-vs-limp".to_string()));
            assert_eq!(labels.contains(&"bb-vs-openjam".to_string()), spot.depth_bb <= 25.0);
        }
    }
}
