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

use crate::config::{Format, Spot, BIG_BLIND, BB_ANTE, SMALL_BLIND};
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
    allow_limp: bool, // offer the open-limp (only where a post-draw street exists)
}

/// Build the full solve tree for `spot` using the precomputed `model`. Bucket
/// dimensions are read from the model, so any [`Game`](crate::game::Game) works.
pub fn build_tree(spot: Spot, model: &CardModel) -> Tree {
    let sizes = BetSizes::for_spot(spot);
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
        // exists to play the limped pot (ADR-0016); gate it to >=50bb.
        allow_limp: eff >= 50.0,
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
    // Children order is fixed for export: [fold, open, (limp)].
    let mut children = vec![fold, after_open];
    if ctx.allow_limp {
        // Limp = opener just completes to the big blind (matches BB's live blind).
        let mut linv = invested;
        linv[OPENER] = BIG_BLIND;
        children.push(build_bb_vs_limp(a, ctx, linv));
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

// ---- limp line (open-limp; only offered with a post-draw street) ----

/// BB facing a limp (both in for 1bb): Check (→ limped pot) or iso-Raise.
fn build_bb_vs_limp(a: &mut TreeArena, ctx: &Ctx, invested: [f64; 2]) -> NodeId {
    let sp = [ctx.num_pre, ctx.num_pre];
    // Check -> betting closes at the limp; play the limped pot (draw + post-draw).
    let mut children = vec![build_draw(a, ctx, invested)];
    // Iso-raise over the limp.
    if let Some(iso_to) = raise_to(ctx, ctx.sizes.iso_to, invested[OPENER]) {
        let mut inv = invested;
        inv[BB] = iso_to;
        children.push(build_opener_vs_iso(a, ctx, inv));
    }
    a.push(sp, NodeBody::Decision { player: BB, children }, "bb-vs-limp")
}

/// Opener (the limper) facing BB's iso-raise: Fold, Call, 3bet.
fn build_opener_vs_iso(a: &mut TreeArena, ctx: &Ctx, invested: [f64; 2]) -> NodeId {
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
    if let Some(three_to) = raise_to(ctx, ctx.sizes.iso_3bet_to, invested[BB]) {
        let mut inv = invested;
        inv[OPENER] = three_to;
        children.push(build_bb_vs_iso3bet(a, ctx, inv));
    }
    a.push(sp, NodeBody::Decision { player: OPENER, children }, "opener-vs-iso")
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

/// BB facing the open: Fold, Call, 3bet.
fn build_bb_vs_open(a: &mut TreeArena, ctx: &Ctx, invested: [f64; 2]) -> NodeId {
    let sp = [ctx.num_pre, ctx.num_pre];
    let mut children = Vec::new();
    let mut labels = Vec::new();

    // Fold -> opener wins pot.
    let (o_net, b_net) = fold_nets(ctx, invested, BB);
    let fold = fold_terminal(a, sp, o_net, b_net, "bb:fold");
    children.push(fold);
    labels.push("fold");

    // Call -> betting closes, go to draw.
    let mut call_inv = invested;
    call_inv[BB] = invested[OPENER];
    let call = build_draw(a, ctx, call_inv);
    children.push(call);
    labels.push("call");

    // 3bet (if room to raise).
    if let Some(three_to) = raise_to(ctx, ctx.sizes.three_bet_to, invested[OPENER]) {
        let mut inv = invested;
        inv[BB] = three_to;
        let child = build_opener_vs_3bet(a, ctx, inv);
        children.push(child);
        labels.push("3bet");
    }

    let _ = labels;
    a.push(
        sp,
        NodeBody::Decision {
            player: BB,
            children,
        },
        "bb-vs-open",
    )
}

/// Opener facing the 3-bet: Fold, Call, 4bet.
fn build_opener_vs_3bet(a: &mut TreeArena, ctx: &Ctx, invested: [f64; 2]) -> NodeId {
    let sp = [ctx.num_pre, ctx.num_pre];
    let mut children = Vec::new();

    // Fold -> BB wins.
    children.push(fold_terminal(
        a,
        sp,
        -invested[OPENER],
        pot(ctx, invested) - invested[BB],
        "o:fold-v3b",
    ));
    // Call -> draw.
    let mut call_inv = invested;
    call_inv[OPENER] = invested[BB];
    children.push(build_draw(a, ctx, call_inv));
    // 4bet.
    if let Some(four_to) = raise_to(ctx, ctx.sizes.four_bet_to, invested[BB]) {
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
        "opener-vs-3bet",
    )
}

/// BB facing the 4-bet: Fold, Call, Jam.
fn build_bb_vs_4bet(a: &mut TreeArena, ctx: &Ctx, invested: [f64; 2]) -> NodeId {
    let sp = [ctx.num_pre, ctx.num_pre];
    let mut children = Vec::new();

    children.push(fold_terminal(
        a,
        sp,
        pot(ctx, invested) - invested[OPENER],
        -invested[BB],
        "bb:fold-v4b",
    ));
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
    let fold = fold_terminal(
        a,
        sp,
        -invested[OPENER],
        pot(ctx, invested) - invested[BB],
        "o:fold-vjam",
    );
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

fn post_draw_betting_enabled(ctx: &Ctx) -> bool {
    // Mirrors Spot::has_post_draw_betting via the effective stack threshold.
    ctx.eff >= 50.0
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
}
