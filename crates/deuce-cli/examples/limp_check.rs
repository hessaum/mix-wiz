//! Validation: solve a few HU spots and print the opener root [fold/open/limp]
//! mix per display class, to confirm the post-draw street de-degenerates the
//! limp (ADR-0016: without post-draw the nuts trap-limp ~100%).

use deuce_abstract::HandClass;
use deuce_game::abstraction::PreBucket;
use deuce_game::{build_tree, CardModel, Format, Spot};
use deuce_solver::solve;

fn main() {
    let model = CardModel::load("ranges/card_model.json")
        .expect("build ranges/card_model.json first");
    let iters = 60_000;
    for spot in [Spot::new(Format::Cash, 100), Spot::new(Format::Cash, 25)] {
        let tree = build_tree(spot, &model);
        let sol = solve(&tree, iters);
        let root = tree.root;
        let na = sol.nactions(root);
        let labels: &[&str] = if na == 3 { &["fold", "open", "limp"] } else { &["fold", "open"] };
        println!(
            "\n=== CASH {}bb (root actions: {}) exploit {:.3} mbb ===",
            spot.depth_bb as u32, na, sol.exploitability_mbb
        );
        println!("{:<8} {}", "class", labels.join("    "));
        for hc in HandClass::ALL {
            let subs: Vec<PreBucket> = PreBucket::ALL
                .iter()
                .copied()
                .filter(|b| b.display_class() == hc)
                .collect();
            let wsum: f64 = subs.iter().map(|b| model.pre_prior[b.index()]).sum();
            let mut acc = vec![0.0; na];
            if wsum > 0.0 {
                for b in &subs {
                    let w = model.pre_prior[b.index()];
                    let s = sol.strategy(root, b.index());
                    for a in 0..na {
                        acc[a] += w * s[a];
                    }
                }
                for a in 0..na {
                    acc[a] /= wsum;
                }
            }
            let cells: Vec<String> = acc.iter().map(|v| format!("{:>5.0}%", v * 100.0)).collect();
            println!("{:<8} {}", hc.slug(), cells.join("  "));
        }
    }
}
