//! Heads-up **Triple Draw** tree: preflop bet -> draw1 -> bet -> draw2 -> bet ->
//! draw3 -> bet -> showdown (4 betting rounds, 3 public draws). Uses the multi-round
//! card model: round 1 draws transition pre->post (`model.transition`), rounds 2 & 3
//! redraw post->post (`model.transition_post`). Betting uses a reduced lattice
//! (check/bet, fold/call, one jam line) to keep the 4-round tree tractable.

use crate::config::{Format, Spot, BIG_BLIND, BB_ANTE, SMALL_BLIND};
use crate::precompute::{CardModel, DrawAction, NUM_DRAW_ACTIONS};
use crate::tree::{Matrix, NodeBody, NodeId, Tree, TreeArena};

const EPS: f64 = 1e-6;
const OPENER: usize = 0;
const BB: usize = 1;

struct Ctx<'a> {
    model: &'a CardModel,
    dead: f64,
    bb_ante: f64,
    eff: f64,
    num_pre: usize,
    num_post: usize,
    open_to: f64,
    pot_bet_frac: f64,      // post-draw bet size as a fraction of pot
    draw_actions_r1: usize, // # draw actions round 1 (<=NUM_DRAW_ACTIONS)
    draw_actions_late: usize, // # draw actions rounds 2 & 3
}

/// Build the HU triple-draw tree for `spot`. Requires a multi-round model
/// (`transition_post` present); panics otherwise.
/// Production triple-draw tree. Round 1 allows all four draws (pat/1/2/3); later
/// streets cap at draw-2 — a faithful, tractable abstraction (drawing 3 after the
/// first draw is rare/dominated). The full (4,4) tree is ~1.64M infosets and does
/// not converge at feasible compute; (4,2) is ~122k and converges to <0.01 mbb.
pub fn build_triple_draw_tree(spot: Spot, model: &CardModel) -> Tree {
    build_triple_draw_tree_cfg(spot, model, NUM_DRAW_ACTIONS, 3)
}

/// Triple-draw tree with a configurable draw-action cap per phase (to trade
/// fidelity for tractability: e.g. cap later streets to {pat,draw1,draw2}).
pub fn build_triple_draw_tree_cfg(
    spot: Spot,
    model: &CardModel,
    draw_actions_r1: usize,
    draw_actions_late: usize,
) -> Tree {
    assert!(model.transition_post.is_some(), "triple draw needs a multi-round card model");
    let bb_ante = match spot.format {
        Format::Mtt => BB_ANTE,
        Format::Cash => 0.0,
    };
    let ctx = Ctx {
        model,
        dead: SMALL_BLIND,
        bb_ante,
        eff: spot.depth_bb,
        num_pre: model.pre_prior.len(),
        num_post: model.equity.share.len(),
        open_to: 2.5_f64.min(spot.depth_bb),
        pot_bet_frac: 0.75,
        draw_actions_r1: draw_actions_r1.clamp(1, NUM_DRAW_ACTIONS),
        draw_actions_late: draw_actions_late.clamp(1, NUM_DRAW_ACTIONS),
    };
    let mut a = TreeArena::new();
    let invested = [0.0, BIG_BLIND];
    let root = build_pf_open(&mut a, &ctx, invested);
    let prior = model.pre_prior.clone();
    a.finish(root, [prior.clone(), prior])
}

// ---- preflop (reduced ladder: open / 3-bet-jam) ----

fn build_pf_open(a: &mut TreeArena, ctx: &Ctx, inv: [f64; 2]) -> NodeId {
    let sp = [ctx.num_pre, ctx.num_pre];
    let fold = fold_terminal(a, sp, 0.0, ctx.dead, "pf:fold");
    let mut i = inv;
    i[OPENER] = ctx.open_to;
    let after = build_pf_bb(a, ctx, i);
    a.push(sp, NodeBody::Decision { player: OPENER, children: vec![fold, after] }, "pf-open")
}

fn build_pf_bb(a: &mut TreeArena, ctx: &Ctx, inv: [f64; 2]) -> NodeId {
    let sp = [ctx.num_pre, ctx.num_pre];
    let (o, b) = fold_nets(ctx, inv, BB);
    let fold = fold_terminal(a, sp, o, b, "pf:bb-fold");
    let mut ci = inv;
    ci[BB] = inv[OPENER]; // call -> draw1
    let call = draw_round(a, ctx, ci, 1);
    let mut children = vec![fold, call];
    // 3-bet jam (all-in) if room
    if ctx.eff > inv[OPENER] + EPS {
        let mut ji = inv;
        ji[BB] = ctx.eff;
        children.push(build_pf_vs_jam(a, ctx, ji));
    }
    a.push(sp, NodeBody::Decision { player: BB, children }, "pf-bb")
}

fn build_pf_vs_jam(a: &mut TreeArena, ctx: &Ctx, inv: [f64; 2]) -> NodeId {
    let sp = [ctx.num_pre, ctx.num_pre];
    let (o, b) = fold_nets(ctx, inv, OPENER);
    let fold = fold_terminal(a, sp, o, b, "pf:o-fold-vjam");
    let mut ci = inv;
    ci[OPENER] = ctx.eff.min(inv[BB]);
    let call = draw_round(a, ctx, ci, 1); // all-in -> just draws + showdown (betting closed)
    a.push(sp, NodeBody::Decision { player: OPENER, children: vec![fold, call] }, "pf-o-vs-jam")
}

// ---- draw round r (1..=3): BB draws, then opener draws, then betting ----

fn draw_round(a: &mut TreeArena, ctx: &Ctx, inv: [f64; 2], round: usize) -> NodeId {
    // round 1: BB is pre (transition pre->post). rounds 2,3: BB is post (post->post).
    let from_pre = round == 1;
    let bb_dim = if from_pre { ctx.num_pre } else { ctx.num_post };
    let sp = [if from_pre { ctx.num_pre } else { ctx.num_post }, bb_dim];
    let n_draw = if round == 1 { ctx.draw_actions_r1 } else { ctx.draw_actions_late };
    let mut bb_children = Vec::with_capacity(n_draw);
    for ai in 0..n_draw {
        let matrix = trans(ctx, from_pre, ai);
        let opener_draw = build_opener_draw(a, ctx, inv, round, from_pre);
        let trans_node = a.push(
            sp,
            NodeBody::Transition { player: BB, matrix, child: opener_draw },
            format!("r{round}-bb-draw-{}", DrawAction::ALL[ai].slug()),
        );
        bb_children.push(trans_node);
    }
    a.push(sp, NodeBody::Decision { player: BB, children: bb_children }, format!("r{round}-bb-draw"))
}

fn build_opener_draw(a: &mut TreeArena, ctx: &Ctx, inv: [f64; 2], round: usize, from_pre: bool) -> NodeId {
    // opener still pre (round1) or post; BB now post.
    let op_dim = if from_pre { ctx.num_pre } else { ctx.num_post };
    let sp = [op_dim, ctx.num_post];
    let n_draw = if round == 1 { ctx.draw_actions_r1 } else { ctx.draw_actions_late };
    let mut children = Vec::with_capacity(n_draw);
    for ai in 0..n_draw {
        let matrix = trans(ctx, from_pre, ai);
        let after = bet_round(a, ctx, inv, round);
        let trans_node = a.push(
            sp,
            NodeBody::Transition { player: OPENER, matrix, child: after },
            format!("r{round}-o-draw-{}", DrawAction::ALL[ai].slug()),
        );
        children.push(trans_node);
    }
    a.push(sp, NodeBody::Decision { player: OPENER, children }, format!("r{round}-o-draw"))
}

// ---- betting round r at post-buckets (reduced: check/bet, fold/call) ----

/// What follows a closed betting round.
fn after_bet(a: &mut TreeArena, ctx: &Ctx, inv: [f64; 2], round: usize) -> NodeId {
    if round >= 3 {
        showdown(a, ctx, inv)
    } else {
        draw_round(a, ctx, inv, round + 1)
    }
}

fn bet_round(a: &mut TreeArena, ctx: &Ctx, inv: [f64; 2], round: usize) -> NodeId {
    let rem0 = ctx.eff - inv[OPENER];
    let rem1 = ctx.eff - inv[BB];
    // no chips behind (all-in preflop) -> just advance.
    if rem0 <= EPS || rem1 <= EPS {
        return after_bet(a, ctx, inv, round);
    }
    let sp = [ctx.num_post, ctx.num_post];
    // OOP (BB): Check or Bet.
    let check = build_ip_after_check(a, ctx, inv, round);
    let mut children = vec![check];
    if let Some(to) = bet_to(ctx, inv, BB) {
        let mut bi = inv;
        bi[BB] = to;
        children.push(build_vs_bet(a, ctx, bi, OPENER, round));
    }
    a.push(sp, NodeBody::Decision { player: BB, children }, format!("r{round}-bet-bb"))
}

fn build_ip_after_check(a: &mut TreeArena, ctx: &Ctx, inv: [f64; 2], round: usize) -> NodeId {
    let sp = [ctx.num_post, ctx.num_post];
    let close = after_bet(a, ctx, inv, round); // both check -> advance
    let mut children = vec![close];
    if let Some(to) = bet_to(ctx, inv, OPENER) {
        let mut bi = inv;
        bi[OPENER] = to;
        children.push(build_vs_bet(a, ctx, bi, BB, round));
    }
    a.push(sp, NodeBody::Decision { player: OPENER, children }, format!("r{round}-bet-o-check"))
}

/// `caller` faces a bet: Fold or Call (reduced — no raises).
fn build_vs_bet(a: &mut TreeArena, ctx: &Ctx, inv: [f64; 2], caller: usize, round: usize) -> NodeId {
    let sp = [ctx.num_post, ctx.num_post];
    let bettor = 1 - caller;
    let (o, b) = fold_nets(ctx, inv, caller);
    let fold = fold_terminal(a, sp, o, b, "bet-fold");
    let mut ci = inv;
    ci[caller] = inv[bettor].min(ctx.eff);
    let call = after_bet(a, ctx, ci, round); // call closes betting -> advance
    a.push(sp, NodeBody::Decision { player: caller, children: vec![fold, call] }, format!("r{round}-vs-bet"))
}

// ---- terminals / helpers ----

fn showdown(a: &mut TreeArena, ctx: &Ctx, inv: [f64; 2]) -> NodeId {
    let sp = [ctx.num_post, ctx.num_post];
    let p = pot(ctx, inv);
    let mut p0 = vec![vec![0.0; ctx.num_post]; ctx.num_post];
    let mut p1 = vec![vec![0.0; ctx.num_post]; ctx.num_post];
    for b0 in 0..ctx.num_post {
        for b1 in 0..ctx.num_post {
            let eq0 = ctx.model.equity.share[b0][b1];
            p0[b0][b1] = eq0 * p - inv[OPENER];
            p1[b0][b1] = (1.0 - eq0) * p - inv[BB] - ctx.bb_ante;
        }
    }
    a.push(sp, NodeBody::Terminal { p0, p1 }, "showdown")
}

fn fold_terminal(a: &mut TreeArena, sp: [usize; 2], o: f64, b: f64, label: &str) -> NodeId {
    let p0 = vec![vec![o; sp[1]]; sp[0]];
    let p1 = vec![vec![b; sp[1]]; sp[0]];
    a.push(sp, NodeBody::Terminal { p0, p1 }, label.to_string())
}

fn pot(ctx: &Ctx, inv: [f64; 2]) -> f64 {
    inv[OPENER] + inv[BB] + ctx.dead + ctx.bb_ante
}

fn fold_nets(ctx: &Ctx, inv: [f64; 2], folder: usize) -> (f64, f64) {
    let winner = 1 - folder;
    let p = pot(ctx, inv);
    let ante = [0.0, ctx.bb_ante];
    let mut net = [0.0; 2];
    net[winner] = p - inv[winner] - ante[winner];
    net[folder] = -inv[folder] - ante[folder];
    (net[OPENER], net[BB])
}

/// Post-draw bet "to" amount (one pot-fraction size, capped to all-in), or None.
fn bet_to(ctx: &Ctx, inv: [f64; 2], player: usize) -> Option<f64> {
    let rem = ctx.eff - inv[player];
    if rem <= EPS {
        return None;
    }
    let bet = (ctx.pot_bet_frac * pot(ctx, inv)).min(rem);
    if bet <= EPS {
        None
    } else {
        Some(inv[player] + bet)
    }
}

/// Draw transition matrix for action `ai`: round-1 uses pre->post, later rounds post->post.
fn trans(ctx: &Ctx, from_pre: bool, ai: usize) -> Matrix {
    if from_pre {
        (0..ctx.num_pre).map(|p| ctx.model.transition.t[p][ai].clone()).collect()
    } else {
        let tp = ctx.model.transition_post.as_ref().unwrap();
        (0..ctx.num_post).map(|p| tp.t[p][ai].clone()).collect()
    }
}

