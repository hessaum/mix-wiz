//! Quick driver: solve one HU spot with the real-card MCCFR engine and report
//! the snowing structure (pat rate by blocker tier), the post-draw bluff, and a
//! conservative exploitability certificate.
//!
//! Usage: humc <game> <cash|mtt> <depth> [iters]

use deuce_game::abstraction::{PostBucket, PreBucket};
use deuce_game::config::{Format, Spot};
use deuce_humc::{exploitability_mbb, BlkKind, BucketTables, Solver, NBLK};
use std::sync::Arc;

fn mp_game(slug: &str) -> Box<dyn deuce_game::game::Game> {
    match slug {
        "deuce" => Box::new(deuce_game::SevenLow),
        "a5" => Box::new(deuce_game::FiveLow),
        "high" => Box::new(deuce_game::FiveHigh),
        "badeucy" => Box::new(deuce_game::SplitDraw::badeucy()),
        "badacey" => Box::new(deuce_game::SplitDraw::badacey()),
        "archie" => Box::new(deuce_game::Archie),
        other => {
            eprintln!("unknown game '{other}'");
            std::process::exit(1);
        }
    }
}

fn fmt(s: &str) -> Format {
    match s {
        "mtt" => Format::Mtt,
        _ => Format::Cash,
    }
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let slug = a.get(1).map(|s| s.as_str()).unwrap_or("deuce");
    let format = fmt(a.get(2).map(|s| s.as_str()).unwrap_or("cash"));
    let depth: u32 = a.get(3).and_then(|s| s.parse().ok()).unwrap_or(100);
    let iters: u64 = a.get(4).and_then(|s| s.parse().ok()).unwrap_or(2_000_000);

    let game = mp_game(slug);
    let blk = BlkKind::of_slug(slug);
    let split = matches!(slug, "badeucy" | "badacey" | "archie");
    let spot = Spot::new(format, depth);
    eprintln!("building bucket tables for {slug} ...");
    let tables = Arc::new(BucketTables::build_for(game.as_ref()));
    let mut solver = Solver::with_tables(game.as_ref(), tables, blk, split, spot, 0xC0FFEE);

    eprintln!("solving {slug} {} {depth}bb to {iters} iters ...", format.slug());
    // Convergence curve in one process (resumable run; one precompute).
    let mut done = 0u64;
    let mut ckpt = 1_000_000u64;
    println!("\nconvergence (exploitability upper bound):");
    while done < iters {
        let step = ckpt.min(iters - done);
        solver.run(step);
        done += step;
        let rb = solver.regret_bound_mbb();
        println!("  {:>9} iters:  avg-regret bound ≤ {:>7.1} mbb", done, rb);
        ckpt = (ckpt * 2).min(8_000_000);
    }

    println!(
        "\n=== {slug} {} {depth}bb — real-card MCCFR ({iters} iters) ===",
        format.slug()
    );

    // Opener (IP) snow: pat% on weak drawing classes, by blocker tier, vs BB draw count.
    let weak = [
        ("draw2_weak", PreBucket::Draw2Weak.index()),
        ("draw3_plus", PreBucket::Draw3Plus.index()),
    ];
    println!("\nIP snow (pat%) by blocker tier — opener's draw vs BB's draw count:");
    println!("(higher tier = more snow-blocker low cards held)");
    for (name, pre) in weak {
        println!("  {name}:");
        for bb_k in 0..4 {
            let node = solver.opener_draw_after(bb_k);
            print!("    vs BB draw {bb_k}:  ");
            for blk in 0..NBLK {
                let s = solver.avg(node, pre * NBLK + blk);
                print!("blk{blk}={:>4.0}%  ", s[0] * 100.0); // action 0 = pat
            }
            println!();
        }
    }

    // OOP (BB) snow for comparison.
    println!("\nOOP snow (pat%) by blocker tier — BB's draw node (single-raised pot):");
    for (name, pre) in weak {
        print!("  {name}:  ");
        for blk in 0..NBLK {
            let s = solver.avg(solver.tree().bb_draw_called, pre * NBLK + blk);
            print!("blk{blk}={:>4.0}%  ", s[0] * 100.0);
        }
        println!();
    }

    // Post-draw bluff: opener's bet% on busted, after patting (snow) vs after drawing.
    // Navigate: opener_draw_after(bb_k) -> [opener_k] (post-draw, BB to act) -> [0] check -> opener check/bet node.
    println!("\nIP post-draw BET% on busted/paired (the snow's bluff), by blocker tier:");
    let busted = PostBucket::WorseOrBusted.index();
    let paired = PostBucket::Paired.index();
    for (lbl, opener_k) in [("after PAT (snow)", 0usize), ("after DRAW 3", 3usize)] {
        let od = solver.opener_draw_after(1); // BB drew 1
        let post_draw = solver.children_of(od);
        if opener_k >= post_draw.len() {
            continue;
        }
        let bb_node = post_draw[opener_k];
        let bb_children = solver.children_of(bb_node);
        if bb_children.is_empty() {
            println!("  {lbl}: (no post-draw betting at this depth)");
            continue;
        }
        let opener_node = bb_children[0]; // BB checked -> opener acts
        let na = solver.num_actions(opener_node);
        if na < 2 {
            continue;
        }
        print!("  {lbl}:  busted ");
        for blk in 0..NBLK {
            let s = solver.avg(opener_node, busted * NBLK + blk);
            print!("blk{blk}={:>4.0}%  ", s[1] * 100.0); // action 1 = bet
        }
        print!("| paired ");
        for blk in 0..NBLK {
            let s = solver.avg(opener_node, paired * NBLK + blk);
            print!("blk{blk}={:>3.0}% ", s[1] * 100.0);
        }
        println!();
    }

    // Certificates: the bias-free abstract-game regret bound (the real convergence
    // proof) + a real-game MC best-response (biased high by compounded max-of-noise).
    let rb = solver.regret_bound_mbb();
    let eps_lo = exploitability_mbb(&solver, 12_000, 16, 0x1234);
    let ev = solver.game_value(20_000, 0x77) * 1000.0;
    println!(
        "\nopener EV ≈ {:+.1} mbb\nabstract-game exploitability ≤ {:.1} mbb (avg-regret bound, →0 = converged)\nreal-game MC best-response ≲ {:.1} mbb (upper bound, estimator-biased high)",
        ev, rb, eps_lo
    );
}
