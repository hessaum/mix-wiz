//! Heads-up **fixed-limit Triple Draw** tree: preflop bet -> draw1 -> bet ->
//! draw2 -> bet -> draw3 -> bet -> showdown (4 betting rounds, 3 public draws).
//!
//! Fixed-limit structure (standard 2-7 / A-5 / Badugi triple draw):
//!   - small bet pre-draw and after the 1st draw; **big bet (2x) after the 2nd
//!     and 3rd draws**,
//!   - each betting round capped at `raise_cap` raises (default 5),
//!   - draws use the multi-round card model (round 1 pre->post via
//!     `model.transition`, rounds 2/3 post->post via `model.transition_post`).
//!
//! Draw counts may be capped per phase for tractability (round 1 keeps all four;
//! later streets cap to a few) — the betting tree itself is exhaustive to the end
//! of the last possible action.

use crate::config::{Format, Spot, BB_ANTE, BIG_BLIND, SMALL_BLIND};
use crate::precompute::{CardModel, DrawAction, NUM_DRAW_ACTIONS};
use crate::tree::{Matrix, NodeBody, NodeId, Tree, TreeArena};

const EPS: f64 = 1e-6;
const OPENER: usize = 0; // SB / button — acts first preflop, last post-draw
const BB: usize = 1; // big blind — acts last preflop, first post-draw

struct Ctx<'a> {
    model: &'a CardModel,
    bb_ante: f64,
    eff: f64,
    num_pre: usize,
    num_post: usize,
    small_bet: f64,
    big_bet: f64,
    raise_cap: usize,
    draw_r1: usize,
    draw_late: usize,
}

/// Build a fixed-limit HU triple-draw tree for `spot`. Requires a multi-round
/// model (`transition_post` present). `raise_cap` = max raises per street.
pub fn build_triple_draw_limit(
    spot: Spot,
    model: &CardModel,
    raise_cap: usize,
    draw_r1: usize,
    draw_late: usize,
) -> Tree {
    assert!(
        model.transition_post.is_some(),
        "fixed-limit triple draw needs a multi-round card model"
    );
    let bb_ante = match spot.format {
        Format::Mtt => BB_ANTE,
        Format::Cash => 0.0,
    };
    let ctx = Ctx {
        model,
        bb_ante,
        eff: spot.depth_bb,
        num_pre: model.pre_prior.len(),
        num_post: model.equity.share.len(),
        small_bet: BIG_BLIND,       // 1 small bet = the big blind
        big_bet: 2.0 * BIG_BLIND,   // big bet = 2 small bets
        raise_cap: raise_cap.max(1),
        draw_r1: draw_r1.clamp(1, NUM_DRAW_ACTIONS),
        draw_late: draw_late.clamp(1, NUM_DRAW_ACTIONS),
    };
    let mut a = TreeArena::new();
    // SB posts small blind, BB posts big blind; both live (no dead money).
    let inv = [SMALL_BLIND, BIG_BLIND];
    let root = preflop(&mut a, &ctx, inv);
    let prior = model.pre_prior.clone();
    a.finish(root, [prior.clone(), prior])
}

// bet size for betting round r (0 = preflop, 1 = after draw1: small; 2,3: big).
fn bet_size(ctx: &Ctx, round: usize) -> f64 {
    if round <= 1 {
        ctx.small_bet
    } else {
        ctx.big_bet
    }
}

// ---- preflop: SB completes/raises, then the limit ladder ----

fn preflop(a: &mut TreeArena, ctx: &Ctx, inv: [f64; 2]) -> NodeId {
    let sp = [ctx.num_pre, ctx.num_pre];
    let bet = bet_size(ctx, 0);
    // SB (OPENER) owes the blind difference; options fold / call(complete) / raise.
    let (fo, fb) = fold_nets(ctx, inv, OPENER);
    let fold = fold_terminal(a, sp, fo, fb, "pf:sb-fold");
    // complete to BB -> BB option (check or raise)
    let mut ci = inv;
    ci[OPENER] = inv[BB];
    let call = preflop_bb_checked(a, ctx, ci);
    let mut children = vec![fold, call];
    // raise to BB + bet
    if let Some(to) = raise_to(ctx, inv, OPENER, inv[BB], bet) {
        let mut ri = inv;
        ri[OPENER] = to;
        children.push(facing_bet(a, ctx, ri, BB, 0, 1, true));
    }
    a.push(sp, NodeBody::Decision { player: OPENER, children }, "pf-sb")
}

// SB completed; BB acts: check (close preflop -> draw1) or raise.
fn preflop_bb_checked(a: &mut TreeArena, ctx: &Ctx, inv: [f64; 2]) -> NodeId {
    let sp = [ctx.num_pre, ctx.num_pre];
    let bet = bet_size(ctx, 0);
    let check = close_round(a, ctx, inv, 0, true);
    let mut children = vec![check];
    if let Some(to) = raise_to(ctx, inv, BB, inv[BB], bet) {
        let mut ri = inv;
        ri[BB] = to;
        children.push(facing_bet(a, ctx, ri, OPENER, 0, 1, true));
    }
    a.push(sp, NodeBody::Decision { player: BB, children }, "pf-bb-check")
}

// ---- generic fixed-limit raise ladder ----

/// `to_act` faces the opponent's larger investment. Fold / Call (closes the round)
/// / Raise (if under cap and chips behind). `round` selects the bet size and what
/// follows. `pre` = preflop card space (else post-draw).
fn facing_bet(
    a: &mut TreeArena,
    ctx: &Ctx,
    inv: [f64; 2],
    to_act: usize,
    round: usize,
    raises_used: usize,
    pre: bool,
) -> NodeId {
    let dim = if pre { ctx.num_pre } else { ctx.num_post };
    let sp = [dim, dim];
    let other = 1 - to_act;
    let bet = bet_size(ctx, round);
    // fold
    let (fo, fb) = fold_nets(ctx, inv, to_act);
    let fold = fold_terminal(a, sp, fo, fb, "vs-bet:fold");
    // call -> match -> close round
    let mut ci = inv;
    ci[to_act] = inv[other].min(ctx.eff);
    let call = close_round(a, ctx, ci, round, pre);
    let mut children = vec![fold, call];
    // raise (if cap not reached and both have chips behind)
    if raises_used < ctx.raise_cap {
        if let Some(to) = raise_to(ctx, inv, to_act, inv[other], bet) {
            let mut ri = inv;
            ri[to_act] = to;
            children.push(facing_bet(a, ctx, ri, other, round, raises_used + 1, pre));
        }
    }
    a.push(sp, NodeBody::Decision { player: to_act, children }, format!("r{round}-vs-bet"))
}

// post-draw betting round r (>=1): BB (OOP) acts first — check or bet.
fn postdraw_round(a: &mut TreeArena, ctx: &Ctx, inv: [f64; 2], round: usize) -> NodeId {
    // no chips behind -> betting closed, advance.
    if ctx.eff - inv[OPENER] <= EPS || ctx.eff - inv[BB] <= EPS {
        return close_round(a, ctx, inv, round, false);
    }
    let sp = [ctx.num_post, ctx.num_post];
    let bet = bet_size(ctx, round);
    let check = postdraw_bb_checked(a, ctx, inv, round);
    let mut children = vec![check];
    if let Some(to) = raise_to(ctx, inv, BB, inv[BB], bet) {
        let mut bi = inv;
        bi[BB] = to;
        children.push(facing_bet(a, ctx, bi, OPENER, round, 1, false));
    }
    a.push(sp, NodeBody::Decision { player: BB, children }, format!("r{round}-bet-bb"))
}

// BB checked; OPENER (IP) acts: check (close) or bet.
fn postdraw_bb_checked(a: &mut TreeArena, ctx: &Ctx, inv: [f64; 2], round: usize) -> NodeId {
    let sp = [ctx.num_post, ctx.num_post];
    let bet = bet_size(ctx, round);
    let close = close_round(a, ctx, inv, round, false);
    let mut children = vec![close];
    if let Some(to) = raise_to(ctx, inv, OPENER, inv[OPENER], bet) {
        let mut oi = inv;
        oi[OPENER] = to;
        children.push(facing_bet(a, ctx, oi, BB, round, 1, false));
    }
    a.push(sp, NodeBody::Decision { player: OPENER, children }, format!("r{round}-bet-o-check"))
}

/// A betting round closed (check-through or call): advance to the next draw, or
/// to showdown after the final (3rd-draw) round.
fn close_round(a: &mut TreeArena, ctx: &Ctx, inv: [f64; 2], round: usize, _pre: bool) -> NodeId {
    if round >= 3 {
        showdown(a, ctx, inv)
    } else {
        draw_round(a, ctx, inv, round + 1)
    }
}

// ---- draw round r (1..=3): BB draws, then opener draws, then betting ----

fn draw_round(a: &mut TreeArena, ctx: &Ctx, inv: [f64; 2], round: usize) -> NodeId {
    let from_pre = round == 1;
    let dim = if from_pre { ctx.num_pre } else { ctx.num_post };
    let sp = [dim, dim];
    let n_draw = if round == 1 { ctx.draw_r1 } else { ctx.draw_late };
    let mut bb_children = Vec::with_capacity(n_draw);
    for ai in 0..n_draw {
        let matrix = trans(ctx, from_pre, ai);
        let opener_draw = opener_draw(a, ctx, inv, round, from_pre);
        let trans_node = a.push(
            sp,
            NodeBody::Transition { player: BB, matrix, child: opener_draw },
            format!("r{round}-bb-draw-{}", DrawAction::ALL[ai].slug()),
        );
        bb_children.push(trans_node);
    }
    a.push(sp, NodeBody::Decision { player: BB, children: bb_children }, format!("r{round}-bb-draw"))
}

fn opener_draw(a: &mut TreeArena, ctx: &Ctx, inv: [f64; 2], round: usize, from_pre: bool) -> NodeId {
    let op_dim = if from_pre { ctx.num_pre } else { ctx.num_post };
    let sp = [op_dim, ctx.num_post];
    let n_draw = if round == 1 { ctx.draw_r1 } else { ctx.draw_late };
    let mut children = Vec::with_capacity(n_draw);
    for ai in 0..n_draw {
        let matrix = trans(ctx, from_pre, ai);
        let after = postdraw_round(a, ctx, inv, round);
        let trans_node = a.push(
            sp,
            NodeBody::Transition { player: OPENER, matrix, child: after },
            format!("r{round}-o-draw-{}", DrawAction::ALL[ai].slug()),
        );
        children.push(trans_node);
    }
    a.push(sp, NodeBody::Decision { player: OPENER, children }, format!("r{round}-o-draw"))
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
    inv[OPENER] + inv[BB] + ctx.bb_ante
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

/// Raise-to amount for `player` over a standing investment `standing`, by one
/// fixed `bet` (capped to all-in). None if no chips behind to raise.
fn raise_to(ctx: &Ctx, inv: [f64; 2], player: usize, standing: f64, bet: f64) -> Option<f64> {
    let rem = ctx.eff - inv[player];
    if rem <= EPS {
        return None;
    }
    let to = (standing + bet).min(ctx.eff);
    // must be a real increase over the player's current investment.
    if to - inv[player] <= EPS {
        None
    } else {
        Some(to)
    }
}

/// Draw transition matrix for action `ai`: round-1 pre->post, later rounds post->post.
fn trans(ctx: &Ctx, from_pre: bool, ai: usize) -> Matrix {
    if from_pre {
        (0..ctx.num_pre).map(|p| ctx.model.transition.t[p][ai].clone()).collect()
    } else {
        let tp = ctx.model.transition_post.as_ref().unwrap();
        (0..ctx.num_post).map(|p| tp.t[p][ai].clone()).collect()
    }
}
