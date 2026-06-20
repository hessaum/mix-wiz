//! Solve a single spot and print the headline ranges for a sanity check.
//! Usage: cargo run -p deuce-solver --release --example solve_one [iters]

use deuce_game::abstraction::PreBucket;
use deuce_game::tree::NodeBody;
use deuce_game::{build_tree, CardModel, Format, Spot};
use deuce_solver::solve;

fn main() {
    let iters: u64 = std::env::args()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or(2000);

    let model = CardModel::load("ranges/card_model.json")
        .expect("build the card model first (example build_model)");

    let spot = Spot::new(Format::Cash, 100);
    let tree = build_tree(spot, &model);
    println!(
        "Cash 100bb | nodes={} infosets={}",
        tree.nodes.len(),
        tree.infoset_count()
    );

    let t = std::time::Instant::now();
    let sol = solve(&tree, iters);
    println!(
        "solved {iters} iters in {:.2}s | opener EV {:+.4} bb | exploitability {:.2} mbb\n",
        t.elapsed().as_secs_f64(),
        sol.opener_ev_bb,
        sol.exploitability_mbb
    );

    // root = opener open decision: action 1 = Open
    let root = tree.root;
    println!("== Opener RFI (P open) ==");
    for (i, b) in PreBucket::ALL.iter().enumerate() {
        let s = sol.strategy(root, i);
        println!("  {:<22} open {:>5.1}%", b.label(), s[1] * 100.0);
    }

    // bb-vs-open node = open child of root
    let bb_node = match &tree.nodes[root].body {
        NodeBody::Decision { children, .. } => children[1],
        _ => unreachable!(),
    };
    println!("\n== BB vs open (P 3bet) ==");
    let bb_na = sol.nactions(bb_node); // [fold, call, 3bet?]
    for (i, b) in PreBucket::ALL.iter().enumerate() {
        let s = sol.strategy(bb_node, i);
        let p3 = if bb_na >= 3 { s[2] } else { 0.0 };
        println!(
            "  {:<22} fold {:>5.1}%  call {:>5.1}%  3bet {:>5.1}%",
            b.label(),
            s[0] * 100.0,
            s[1] * 100.0,
            p3 * 100.0
        );
    }

    // opener-vs-3bet = 3bet child of bb_node (if present)
    if bb_na >= 3 {
        let o3 = match &tree.nodes[bb_node].body {
            NodeBody::Decision { children, .. } => children[2],
            _ => unreachable!(),
        };
        println!("\n== Opener vs 3bet (fold/call/4bet) ==");
        let na = sol.nactions(o3);
        for (i, b) in PreBucket::ALL.iter().enumerate() {
            let s = sol.strategy(o3, i);
            let p4 = if na >= 3 { s[2] } else { 0.0 };
            println!(
                "  {:<22} fold {:>5.1}%  call {:>5.1}%  4bet {:>5.1}%",
                b.label(),
                s[0] * 100.0,
                s[1] * 100.0,
                p4 * 100.0
            );
        }
    }
}
