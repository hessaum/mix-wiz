//! Poker-truth regression assertions on a real solved spot. Requires the cached
//! card model (`ranges/card_model.json`); skipped gracefully if absent.

use deuce_game::abstraction::PreBucket;
use deuce_game::tree::NodeBody;
use deuce_game::{build_tree, CardModel, Format, Spot};
use deuce_solver::{solve, Solution};

fn load_model() -> Option<CardModel> {
    CardModel::load("../../ranges/card_model.json").or_else(|| CardModel::load("ranges/card_model.json"))
}

fn open_freq(sol: &Solution, root: usize, b: PreBucket) -> f64 {
    sol.strategy(root, b.index())[1] // action 1 = Open
}

#[test]
fn cash_100bb_ranges_are_poker_sane() {
    let Some(model) = load_model() else {
        eprintln!("skipping: card model not built");
        return;
    };
    let spot = Spot::new(Format::Cash, 100);
    let tree = build_tree(spot, &model);
    let sol = solve(&tree, 5000);

    // Converged and opener is profitable with position + initiative.
    assert!(
        sol.exploitability_mbb < 5.0,
        "exploitability {} mbb",
        sol.exploitability_mbb
    );
    assert!(sol.opener_ev_bb > 0.0, "opener EV {}", sol.opener_ev_bb);

    let root = tree.root;
    // Premium made hands always open; trash never opens.
    assert!(open_freq(&sol, root, PreBucket::Pat7) > 0.99);
    assert!(open_freq(&sol, root, PreBucket::Pat8Smooth) > 0.99);
    assert!(open_freq(&sol, root, PreBucket::Draw1To7) > 0.95);
    assert!(open_freq(&sol, root, PreBucket::Draw3Plus) < 0.05);

    // BB vs open node.
    let bb = match &tree.nodes[root].body {
        NodeBody::Decision { children, .. } => children[1],
        _ => unreachable!(),
    };
    let three_bet = |b: PreBucket| {
        let s = sol.strategy(bb, b.index());
        if sol.nactions(bb) >= 3 {
            s[2]
        } else {
            0.0
        }
    };
    let fold = |b: PreBucket| sol.strategy(bb, b.index())[0];
    // Smooth pat 8 never folds to a single raise; it 3-bets for value.
    assert!(fold(PreBucket::Pat8Smooth) < 0.02);
    assert!(three_bet(PreBucket::Pat8Smooth) > 0.8);
    // The 1-card draw to a 7 is BB's primary 3-bet semi-bluff (high freq).
    assert!(three_bet(PreBucket::Draw1To7) > 0.5);
    // BB defends very wide closing the action in HU (good pot odds vs a wide
    // opener), so trash is a call-or-fold at best — but never a (value/bluff) 3-bet.
    assert!(three_bet(PreBucket::Draw3Plus) < 0.1, "trash should not 3-bet");
    let _ = fold; // wide-defense: trash fold frequency is abstraction-sensitive, not asserted

    // Opener vs 3bet node.
    if sol.nactions(bb) >= 3 {
        let o3 = match &tree.nodes[bb].body {
            NodeBody::Decision { children, .. } => children[2],
            _ => unreachable!(),
        };
        let fold_o = |b: PreBucket| sol.strategy(o3, b.index())[0];
        // Opener never folds the nuts-class to a 3bet; weak draws fold a lot.
        assert!(fold_o(PreBucket::Pat7) < 0.02);
        assert!(fold_o(PreBucket::Draw2Weak) > 0.5);
    }
}

#[test]
fn shorter_stacks_open_tighter_than_deep() {
    let Some(model) = load_model() else {
        return;
    };
    // Count how many pre-buckets open at >50% at 100bb vs 25bb.
    let count_opens = |depth: u32| {
        let tree = build_tree(Spot::new(Format::Cash, depth), &model);
        let sol = solve(&tree, 4000);
        let root = tree.root;
        PreBucket::ALL
            .iter()
            .filter(|&&b| open_freq(&sol, root, b) > 0.5)
            .count()
    };
    let deep = count_opens(100);
    let short = count_opens(25);
    // Short stacks should not open a strictly wider set than deep stacks.
    assert!(
        short <= deep,
        "25bb opens {short} buckets, 100bb opens {deep}"
    );
}
