//! Toy-tree validation of the vector CFR+ engine against hand-computed equilibria.

use deuce_game::tree::{NodeBody, TreeArena};
use deuce_solver::solve;

/// Polarized half-street bluff game (pot of two 0.5 antes, bet size 1).
///
/// Player 0 (bettor) holds Strong (0.5) or Weak (0.5); player 1 has one type.
/// Hand-computed GTO: bet all strong, bluff weak 50%, villain calls 50%, and the
/// game value to the bettor is +0.25.
fn bluff_game() -> deuce_game::tree::Tree {
    let mut a = TreeArena::new();
    let sp = [2usize, 1usize];

    // terminals
    let check = a.push(
        sp,
        NodeBody::Terminal {
            p0: vec![vec![0.5], vec![-0.5]], // S wins pot, W loses
            p1: vec![vec![-0.5], vec![0.5]],
        },
        "check",
    );
    let bet_fold = a.push(
        sp,
        NodeBody::Terminal {
            p0: vec![vec![0.5], vec![0.5]], // villain folds: bettor wins pot
            p1: vec![vec![-0.5], vec![-0.5]],
        },
        "bet-fold",
    );
    let bet_call = a.push(
        sp,
        NodeBody::Terminal {
            p0: vec![vec![1.5], vec![-1.5]], // showdown for the bigger pot
            p1: vec![vec![-1.5], vec![1.5]],
        },
        "bet-call",
    );

    // villain decision after a bet: Fold, Call
    let villain = a.push(
        sp,
        NodeBody::Decision {
            player: 1,
            children: vec![bet_fold, bet_call],
        },
        "villain",
    );
    // bettor root: Check, Bet
    let root = a.push(
        sp,
        NodeBody::Decision {
            player: 0,
            children: vec![check, villain],
        },
        "bettor",
    );

    a.finish(root, [vec![0.5, 0.5], vec![1.0]])
}

#[test]
fn bluff_game_matches_hand_solved_equilibrium() {
    let tree = bluff_game();
    // exploitability must strictly decrease with more iterations (genuine convergence)
    let e10k = solve(&tree, 10_000).exploitability_mbb;
    let e40k = solve(&tree, 40_000).exploitability_mbb;
    assert!(e40k < e10k, "exploitability not decreasing: {e10k} -> {e40k}");

    let sol = solve(&tree, 40_000);

    // game value to bettor ~ +0.25
    assert!(
        (sol.opener_ev_bb - 0.25).abs() < 0.01,
        "value {} != 0.25",
        sol.opener_ev_bb
    );
    // exploitability collapses toward 0
    assert!(
        sol.exploitability_mbb < 0.7,
        "exploitability {} mbb too high",
        sol.exploitability_mbb
    );

    // root = node 4 (bettor). actions [Check, Bet]. bucket 0 = Strong, 1 = Weak.
    let root = tree.root;
    let s_bet = sol.strategy(root, 0)[1];
    let w_bet = sol.strategy(root, 1)[1];
    assert!(s_bet > 0.98, "should value-bet strong always, got {s_bet}");
    assert!(
        (w_bet - 0.5).abs() < 0.05,
        "should bluff weak ~50%, got {w_bet}"
    );

    // villain node = node 3, bucket 0. actions [Fold, Call]. call ~50%.
    let call = sol.strategy(3, 0)[1];
    assert!((call - 0.5).abs() < 0.05, "villain call ~50%, got {call}");
}

/// Game with a chance transition that remaps player 0's bucket space.
/// Player 0 (one pre-bucket) chooses A or B.
///  - A: transition to a 2-bucket post space (70% bucket0 -> +1, 30% bucket1 -> -1)
///       => EV 0.4
///  - B: a direct terminal worth +0.3
/// Best choice is A (0.4 > 0.3); validates remap_forward/backward and BR.
fn transition_game() -> deuce_game::tree::Tree {
    let mut a = TreeArena::new();
    let pre = [1usize, 1usize];
    let post = [2usize, 1usize];

    let term_a = a.push(
        post,
        NodeBody::Terminal {
            p0: vec![vec![1.0], vec![-1.0]],
            p1: vec![vec![-1.0], vec![1.0]],
        },
        "A-showdown",
    );
    let trans = a.push(
        pre,
        NodeBody::Transition {
            player: 0,
            matrix: vec![vec![0.7, 0.3]], // pre bucket 0 -> post (0.7, 0.3)
            child: term_a,
        },
        "A-draw",
    );
    let term_b = a.push(
        pre,
        NodeBody::Terminal {
            p0: vec![vec![0.3]],
            p1: vec![vec![-0.3]],
        },
        "B",
    );
    let root = a.push(
        pre,
        NodeBody::Decision {
            player: 0,
            children: vec![trans, term_b],
        },
        "root",
    );

    a.finish(root, [vec![1.0], vec![1.0]])
}

#[test]
fn transition_game_values_propagate_through_remap() {
    let tree = transition_game();
    let sol = solve(&tree, 5_000);
    assert!(
        (sol.opener_ev_bb - 0.4).abs() < 1e-3,
        "value {} != 0.4",
        sol.opener_ev_bb
    );
    // should choose action A (the transition branch)
    assert!(sol.strategy(tree.root, 0)[0] > 0.98);
    assert!(sol.exploitability_mbb < 0.5);
}

#[test]
fn dominant_action_is_learned() {
    // single decision, single bucket, action 1 strictly better.
    let mut a = TreeArena::new();
    let sp = [1usize, 1usize];
    let lo = a.push(
        sp,
        NodeBody::Terminal {
            p0: vec![vec![0.0]],
            p1: vec![vec![0.0]],
        },
        "lo",
    );
    let hi = a.push(
        sp,
        NodeBody::Terminal {
            p0: vec![vec![1.0]],
            p1: vec![vec![-1.0]],
        },
        "hi",
    );
    let root = a.push(
        sp,
        NodeBody::Decision {
            player: 0,
            children: vec![lo, hi],
        },
        "root",
    );
    let tree = a.finish(root, [vec![1.0], vec![1.0]]);
    let sol = solve(&tree, 2000);
    assert!(sol.strategy(root, 0)[1] > 0.99);
    assert!((sol.opener_ev_bb - 1.0).abs() < 1e-2);
}

#[test]
fn solve_is_deterministic() {
    let tree = bluff_game();
    let a = solve(&tree, 3000);
    let b = solve(&tree, 3000);
    assert_eq!(a.avg, b.avg);
    assert_eq!(a.opener_ev_bb, b.opener_ev_bb);
}
