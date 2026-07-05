//! Triple-draw feasibility map: tree sizes across draw-action abstractions
//! (build-only, instant), plus a short solve on the smallest to gauge convergence.

use deuce_game::triple_draw::build_triple_draw_tree_cfg;
use deuce_game::{build_card_model, CardModel, Format, SevenLow, Spot};
use deuce_solver::solve;
use std::time::Instant;

fn main() {
    let cache = "ranges/td_deuce_card_model.json";
    let model = match CardModel::load(cache) {
        Some(m) if m.transition_post.is_some() => m,
        _ => {
            println!("building TD deuce model…");
            let m = build_card_model(&SevenLow);
            let _ = m.save(cache);
            m
        }
    };
    let spot = Spot::new(Format::Cash, 100);
    println!("Triple-draw HU tree sizes (cash 100bb), by (r1 draws, late draws):");
    for (r1, late) in [(4, 4), (4, 3), (4, 2), (3, 2), (4, 1), (2, 2)] {
        let tree = build_triple_draw_tree_cfg(spot, &model, r1, late);
        println!(
            "  r1={r1} late={late}: nodes={:>8} infosets={:>9}",
            tree.nodes.len(),
            tree.infoset_count()
        );
    }
    // Short solve on a tractable abstraction to gauge convergence speed.
    let tree = build_triple_draw_tree_cfg(spot, &model, 4, 2);
    println!("\nsolving r1=4 late=2 ({} infosets):", tree.infoset_count());
    for iters in [30_000u64, 80_000] {
        let t = Instant::now();
        let sol = solve(&tree, iters);
        println!(
            "  iters={iters}: exploit={:.3} mbb  ({:.0}s)",
            sol.exploitability_mbb,
            t.elapsed().as_secs_f64()
        );
    }
}
