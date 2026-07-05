//! Fixed-limit triple-draw feasibility: tree sizes for 2-7 TD HU across draw
//! abstractions (5-raise cap), plus a short solve to gauge convergence.

use deuce_game::{build_card_model, build_triple_draw_limit, CardModel, Format, SevenLow, Spot};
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
    // BUILD-ONLY size map (no solve). eprintln = unbuffered so sizes show live.
    // Only configs known to be RAM-safe to build (<=~1M nodes).
    eprintln!("Fixed-limit 2-7 TD HU (cash 100bb) infoset counts:");
    let configs = [
        (1usize, 1usize), (2, 1), (3, 1), (4, 1), (5, 1),
        (1, 2), (2, 2), (3, 2),
    ];
    for (cap, late) in configs {
        let t = Instant::now();
        let tree = build_triple_draw_limit(spot, &model, cap, 4, late);
        eprintln!(
            "  cap={cap} draws(4,{late}): nodes={:>9} infosets={:>10}  ({:.0}s)",
            tree.nodes.len(),
            tree.infoset_count(),
            t.elapsed().as_secs_f64()
        );
    }
    eprintln!("\nconvergence of the two solvable candidates (cash 100bb):");
    for (cap, late, iters) in [(2usize, 1usize, 60_000u64), (3, 1, 60_000)] {
        let tree = build_triple_draw_limit(spot, &model, cap, 4, late);
        let n = tree.infoset_count();
        let t = Instant::now();
        let sol = solve(&tree, iters);
        eprintln!(
            "  cap={cap} (4,{late}) {n} infosets, {iters} iters: exploit={:.4} mbb  EV={:+.3} bb  ({:.0}s)",
            sol.exploitability_mbb,
            sol.opener_ev_bb,
            t.elapsed().as_secs_f64()
        );
    }
    eprintln!("done.");
}
