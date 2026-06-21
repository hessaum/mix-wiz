//! `deuce` — command line for the 2-7 Single Draw GTO solver.
//!
//! Commands:
//!   deuce build-model [path]              build + cache the card model
//!   deuce solve-all [iters] [outdir]      solve every spot, write range JSON + manifest
//!   deuce solve <cash|mtt> <depth> [it]   solve one spot, write its JSON
//!   deuce inspect <cash|mtt> <depth> [it] solve one spot, print ranges to the terminal

mod export;
mod sixmax_export;
mod variant_export;

use deuce_game::abstraction::PreBucket;
use deuce_game::tree::NodeBody;
use deuce_game::{build_tree, CardModel, Format, Spot, CASH_DEPTHS, MTT_DEPTHS};
use deuce_solver::solve;
use export::{export_spot, spot_filename, Manifest};
use rayon::prelude::*;

const DEFAULT_ITERS: u64 = 60_000; // near-Nash: drives exploitability to ~0.01-0.05 mbb
const EQUITY_SAMPLES: usize = 40_000;
const MODEL_PATH: &str = "ranges/card_model.json";

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let cmd = args.first().map(|s| s.as_str()).unwrap_or("help");
    match cmd {
        "build-model" => build_model(args.get(1).map(|s| s.as_str())),
        "solve-all" => solve_all(
            parse_iters(args.get(1)),
            args.get(2).map(|s| s.as_str()).unwrap_or("ranges"),
        ),
        "solve" => solve_one(&args, false),
        "inspect" => solve_one(&args, true),
        "converge" => converge(&args),
        "sixmax-exploit" => sixmax_exploit(&args),
        "sixmax" => sixmax(parse_iters(args.get(1))),
        "sixmax-one" => sixmax_one(&args),
        "solve-variant" => solve_variant(
            args.get(1).map(|s| s.as_str()).unwrap_or(""),
            parse_iters(args.get(2)),
        ),
        _ => {
            eprintln!("{}", USAGE);
            std::process::exit(1);
        }
    }
}

const USAGE: &str = "\
deuce — 2-7 Single Draw GTO solver

  deuce build-model [path]                 build + cache the card model
  deuce solve-all [iters] [outdir]         solve every spot -> JSON + manifest
  deuce solve <cash|mtt> <depth> [iters]   solve one spot -> JSON
  deuce inspect <cash|mtt> <depth> [iters] solve one spot -> terminal";

fn parse_iters(s: Option<&String>) -> u64 {
    s.and_then(|s| s.parse().ok()).unwrap_or(DEFAULT_ITERS)
}

fn parse_format(s: &str) -> Format {
    match s.to_lowercase().as_str() {
        "cash" => Format::Cash,
        "mtt" => Format::Mtt,
        other => {
            eprintln!("unknown format '{other}' (expected cash|mtt)");
            std::process::exit(1);
        }
    }
}

fn load_model() -> CardModel {
    CardModel::load(MODEL_PATH).unwrap_or_else(|| {
        eprintln!("card model not found at {MODEL_PATH}; building it (one-time, ~3min)...");
        let m = CardModel::load_or_build(MODEL_PATH);
        eprintln!("done.");
        m
    })
}

fn build_model(path: Option<&str>) {
    let path = path.unwrap_or(MODEL_PATH);
    let t = std::time::Instant::now();
    let m = CardModel::build();
    m.save(path).expect("save model");
    eprintln!("built + saved {path} in {:.1}s", t.elapsed().as_secs_f64());
}

fn all_spots() -> Vec<Spot> {
    let mut v = Spot::all_for(Format::Cash);
    v.extend(Spot::all_for(Format::Mtt));
    v
}

fn solve_all(iters: u64, outdir: &str) {
    let model = load_model();
    std::fs::create_dir_all(outdir).expect("create outdir");
    let spots = all_spots();

    let t = std::time::Instant::now();
    // Parallelize ACROSS spots; each solve is single-threaded + deterministic.
    let results: Vec<(Spot, String, f64, f64)> = spots
        .par_iter()
        .map(|&spot| {
            let rf = export_spot(spot, &model, iters);
            let json = serde_json::to_string_pretty(&rf).expect("serialize");
            let path = format!("{outdir}/{}", spot_filename(spot));
            std::fs::write(&path, json).expect("write spot json");
            (spot, path, rf.opener_ev_bb, rf.exploitability_mbb)
        })
        .collect();

    let manifest = Manifest {
        abstraction_version: model.abstraction_version,
        iterations: iters,
        cash_depths: CASH_DEPTHS.to_vec(),
        mtt_depths: MTT_DEPTHS.to_vec(),
    };
    std::fs::write(
        format!("{outdir}/manifest.json"),
        serde_json::to_string_pretty(&manifest).unwrap(),
    )
    .expect("write manifest");

    // Theoretical equity research: hero class vs K=1..3 opponents on each draw count.
    eprintln!("computing equity research (multiway, vs draw counts)...");
    let research = deuce_game::equity_research(EQUITY_SAMPLES, 0xDEC0DE);
    std::fs::write(
        format!("{outdir}/equity_research.json"),
        serde_json::to_string_pretty(&research).unwrap(),
    )
    .expect("write equity research");

    for (spot, path, ev, expl) in &results {
        println!(
            "{:<5} {:>3}bb  EV {:+.3}  expl {:>6.2} mbb  -> {}",
            spot.format.slug(),
            spot.depth_bb as u32,
            ev,
            expl,
            path
        );
    }
    println!(
        "\nsolved {} spots ({} iters each) in {:.1}s -> {}/manifest.json",
        results.len(),
        iters,
        t.elapsed().as_secs_f64(),
        outdir
    );
}

fn solve_one(args: &[String], print_only: bool) {
    let format = parse_format(args.get(1).map(|s| s.as_str()).unwrap_or("cash"));
    let depth: u32 = args
        .get(2)
        .and_then(|s| s.parse().ok())
        .unwrap_or_else(|| {
            eprintln!("missing depth (bb)");
            std::process::exit(1);
        });
    let iters = parse_iters(args.get(3));
    let model = load_model();
    let spot = Spot::new(format, depth);

    if print_only {
        inspect(spot, &model, iters);
        return;
    }
    let rf = export_spot(spot, &model, iters);
    let path = format!("ranges/{}", spot_filename(spot));
    std::fs::create_dir_all("ranges").ok();
    std::fs::write(&path, serde_json::to_string_pretty(&rf).unwrap()).unwrap();
    println!(
        "{} {}bb: EV {:+.3} bb, expl {:.2} mbb -> {}",
        spot.format.slug(),
        depth,
        rf.opener_ev_bb,
        rf.exploitability_mbb,
        path
    );
}

fn game_by_slug(slug: &str) -> Option<Box<dyn deuce_game::Game>> {
    match slug {
        "a5" => Some(Box::new(deuce_game::FiveLow)),
        "high" => Some(Box::new(deuce_game::FiveHigh)),
        "badeucy" => Some(Box::new(deuce_game::SplitDraw::badeucy())),
        "badacey" => Some(Box::new(deuce_game::SplitDraw::badacey())),
        _ => None,
    }
}

/// Solve + export every cash/MTT depth for a non-2-7 variant via the generic
/// Game-trait path. Caches the variant's card model (the slow precompute).
fn solve_variant(slug: &str, iters: u64) {
    use rayon::prelude::*;
    let Some(game) = game_by_slug(slug) else {
        eprintln!("unknown variant '{slug}' (known: a5)");
        std::process::exit(1);
    };
    let game = game.as_ref();
    std::fs::create_dir_all("ranges").ok();

    // load or build the variant's card model
    let model_path = format!("ranges/{slug}_card_model.json");
    let model = match CardModel::load(&model_path) {
        Some(m) => {
            eprintln!("loaded cached {model_path}");
            m
        }
        None => {
            eprintln!("building {} card model (one-time, several minutes)...", game.name());
            let t = std::time::Instant::now();
            let m = deuce_game::build_card_model(game);
            m.save(&model_path).ok();
            eprintln!("built + cached in {:.1}s", t.elapsed().as_secs_f64());
            m
        }
    };

    let mut spots = Spot::all_for(Format::Cash);
    spots.extend(Spot::all_for(Format::Mtt));
    let results: Vec<(Spot, f64, f64)> = spots
        .par_iter()
        .map(|&spot| {
            let rf = variant_export::export_variant_spot(game, spot, &model, iters);
            let path = format!("ranges/{slug}_{}_{}bb.json", spot.format.slug(), spot.depth_bb as u32);
            std::fs::write(&path, serde_json::to_string_pretty(&rf).unwrap()).unwrap();
            (spot, rf.opener_ev_bb, rf.exploitability_mbb)
        })
        .collect();

    let mani = serde_json::json!({
        "slug": slug,
        "name": game.name(),
        "iterations": iters,
        "cash_depths": CASH_DEPTHS,
        "mtt_depths": MTT_DEPTHS,
    });
    std::fs::write(
        format!("ranges/{slug}_manifest.json"),
        serde_json::to_string_pretty(&mani).unwrap(),
    )
    .unwrap();

    for (spot, ev, expl) in &results {
        println!(
            "{slug} {:<5} {:>3}bb  EV {:+.3}  expl {:>6.3} mbb",
            spot.format.slug(),
            spot.depth_bb as u32,
            ev,
            expl
        );
    }
    println!("wrote ranges/{slug}_*.json + {slug}_manifest.json");
}

/// Solve a spot, then certify it with the per-seat best-response ε-Nash gap.
/// Usage: deuce sixmax-exploit <game> <cash|mtt> <depth> <seats> [iters]
fn sixmax_exploit(args: &[String]) {
    use deuce_sixmax::{exploitability, position_names, BucketTable, SixMaxConfig, SixMaxSolver};
    let slug = args.get(1).map(|s| s.as_str()).unwrap_or("deuce");
    let format = parse_format(args.get(2).map(|s| s.as_str()).unwrap_or("cash"));
    let depth: u32 = args.get(3).and_then(|s| s.parse().ok()).unwrap_or(100);
    let seats: usize = args.get(4).and_then(|s| s.parse().ok()).unwrap_or(6);
    let iters = parse_iters(args.get(5)).max(20_000_000);
    let game = mp_game_by_slug(slug);
    eprintln!("building bucket table + solving {slug} {seats}-max {} {depth}bb at {iters} iters...", format.slug());
    let table = BucketTable::build_for(game.as_ref());
    let cfg = SixMaxConfig::new(format, seats, depth).with_max_in(3);
    let mut solver = SixMaxSolver::new(cfg, game.as_ref());
    solver.solve(&table, iters, 0x5152_2752 ^ depth as u64);

    let pos = position_names(seats);
    println!(
        "\n{slug} {seats}-max {} {depth}bb — ε-Nash certificate (per-seat best-response gain, ≤3 in pot)",
        format.slug()
    );
    println!("infosets solved: {}\n", solver.num_infosets());
    let (max_eps, per) = exploitability(&solver, &table, 500, 1, 0xE9_5152 ^ depth as u64);
    for (i, &e) in per.iter().enumerate() {
        println!("  {:<5} best-response gain: {:+.4} bb", pos[i], e);
    }
    println!(
        "\nmax ε = {:.4} bb ({:.2} mbb): no seat can unilaterally gain more than this.",
        max_eps,
        max_eps * 1000.0
    );
}

/// Game lookup for the multiplayer solver (includes 2-7 via SevenLow).
fn mp_game_by_slug(slug: &str) -> Box<dyn deuce_game::Game> {
    match slug {
        "deuce" => Box::new(deuce_game::SevenLow),
        "a5" => Box::new(deuce_game::FiveLow),
        "high" => Box::new(deuce_game::FiveHigh),
        "badeucy" => Box::new(deuce_game::SplitDraw::badeucy()),
        "badacey" => Box::new(deuce_game::SplitDraw::badacey()),
        other => {
            eprintln!("unknown game '{other}' (deuce|a5|high|badeucy|badacey)");
            std::process::exit(1);
        }
    }
}

/// Solve + export ONE multiplayer spot (for quick previews).
/// Usage: deuce sixmax-one <game> <cash|mtt> <depth> <seats> [iters]
fn sixmax_one(args: &[String]) {
    use deuce_sixmax::BucketTable;
    let slug = args.get(1).map(|s| s.as_str()).unwrap_or("deuce");
    let format = parse_format(args.get(2).map(|s| s.as_str()).unwrap_or("cash"));
    let depth: u32 = args.get(3).and_then(|s| s.parse().ok()).unwrap_or(100);
    let seats: usize = args.get(4).and_then(|s| s.parse().ok()).unwrap_or(6);
    let iters = parse_iters(args.get(5));
    let game = mp_game_by_slug(slug);
    std::fs::create_dir_all("ranges").ok();
    let table = BucketTable::build_for(game.as_ref());
    let f = sixmax_export::export_sixmax(game.as_ref(), format, seats, depth, &table, iters);
    let key = format!("{slug}_{seats}max_{}_{}bb", format.slug(), depth);
    std::fs::write(
        format!("ranges/sixmax_{key}.json"),
        serde_json::to_string_pretty(&f).unwrap(),
    )
    .unwrap();
    // merge into the manifest (keep any existing entries)
    let mut spots: Vec<String> = std::fs::read_to_string("ranges/sixmax_manifest.json")
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .and_then(|v| v.get("spots").and_then(|s| s.as_array().cloned()))
        .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
        .unwrap_or_default();
    if !spots.contains(&key) {
        spots.push(key.clone());
    }
    std::fs::write(
        "ranges/sixmax_manifest.json",
        serde_json::to_string_pretty(&serde_json::json!({ "spots": spots })).unwrap(),
    )
    .unwrap();
    println!("wrote ranges/sixmax_{key}.json (ε={:.3} bb, {} infosets)", f.nash_gap_bb, f.preflop_infosets);
}

const SIXMAX_DEFAULT_ITERS: u64 = 20_000_000;

/// Solve multiplayer (6/7/8-max) preflop for all games × seat counts (≤3 in pot).
/// Usage: deuce sixmax [iters] [seats-csv e.g. 6,7,8]
fn sixmax(iters_arg: u64) {
    sixmax_multi(iters_arg, &[6, 7, 8]);
}

fn sixmax_multi(iters_arg: u64, seat_counts: &[usize]) {
    use deuce_sixmax::BucketTable;
    let iters = if iters_arg == DEFAULT_ITERS {
        SIXMAX_DEFAULT_ITERS
    } else {
        iters_arg
    };
    std::fs::create_dir_all("ranges").ok();

    let games = ["deuce", "a5", "high", "badeucy", "badacey"];
    // Representative depths (multiplayer solves are expensive).
    let spots: Vec<(Format, u32)> = vec![
        (Format::Cash, 100),
        (Format::Cash, 50),
        (Format::Mtt, 40),
        (Format::Mtt, 20),
        (Format::Mtt, 10),
    ];
    // Build each game's bucket table once (cheap), then solve all (game,seat,depth)
    // spots in parallel — each solve is single-threaded, certificate is sequential.
    let tables: Vec<(&str, BucketTable)> = games
        .iter()
        .map(|&slug| {
            eprintln!("building {slug} bucket table...");
            (slug, BucketTable::build_for(mp_game_by_slug(slug).as_ref()))
        })
        .collect();

    let mut jobs: Vec<(usize, usize, Format, u32)> = Vec::new();
    for gi in 0..games.len() {
        for &seats in seat_counts {
            for &(fmt, depth) in &spots {
                jobs.push((gi, seats, fmt, depth));
            }
        }
    }

    eprintln!("solving {} multiplayer spots in parallel...", jobs.len());
    let manifest: Vec<String> = jobs
        .par_iter()
        .map(|&(gi, seats, fmt, depth)| {
            let slug = games[gi];
            let game = mp_game_by_slug(slug);
            let table = &tables[gi].1;
            let f = sixmax_export::export_sixmax(game.as_ref(), fmt, seats, depth, table, iters);
            let key = format!("{slug}_{seats}max_{}_{}bb", fmt.slug(), depth);
            std::fs::write(
                format!("ranges/sixmax_{key}.json"),
                serde_json::to_string_pretty(&f).unwrap(),
            )
            .unwrap();
            println!(
                "{slug} {seats}-max {} {depth}bb: ε={:.3} bb, {} infosets",
                fmt.slug(),
                f.nash_gap_bb,
                f.preflop_infosets
            );
            key
        })
        .collect();
    let mani = serde_json::json!({ "spots": manifest });
    std::fs::write(
        "ranges/sixmax_manifest.json",
        serde_json::to_string_pretty(&mani).unwrap(),
    )
    .unwrap();
    println!("\nwrote {} multiplayer spots + manifest", manifest.len());
}

/// Demonstrate that a spot is solved to the Nash floor: solve at increasing
/// iteration counts and print the exploitability (Nash gap), which plateaus at ~0.
fn converge(args: &[String]) {
    let format = parse_format(args.get(1).map(|s| s.as_str()).unwrap_or("cash"));
    let depth: u32 = args.get(2).and_then(|s| s.parse().ok()).unwrap_or(100);
    let model = load_model();
    let spot = Spot::new(format, depth);
    let tree = deuce_game::build_tree(spot, &model);
    println!(
        "Convergence to Nash for {} {}bb (exploitability = NashConv/2, the distance from Nash):\n",
        format.slug(),
        depth
    );
    println!("{:>10}  {:>14}  {:>12}", "iters", "Nash gap (mbb)", "opener EV");
    for &it in &[500u64, 2_000, 8_000, 30_000, 120_000, 400_000] {
        let sol = solve(&tree, it);
        println!(
            "{:>10}  {:>14.4}  {:>+12.5}",
            it, sol.exploitability_mbb, sol.opener_ev_bb
        );
    }
    println!(
        "\nThe gap drives to ~0 mbb and plateaus: the CFR+ average strategy is the exact\n\
         equilibrium of the abstracted game (lowest achievable BB loss within Nash)."
    );
}

fn inspect(spot: Spot, model: &CardModel, iters: u64) {
    let tree = build_tree(spot, model);
    let sol = solve(&tree, iters);
    println!(
        "{} {}bb | nodes={} infosets={} | EV {:+.4} bb | expl {:.2} mbb\n",
        spot.format.slug(),
        spot.depth_bb as u32,
        tree.nodes.len(),
        tree.infoset_count(),
        sol.opener_ev_bb,
        sol.exploitability_mbb
    );
    let root = tree.root;
    println!("== Opener RFI ==");
    for (i, b) in PreBucket::ALL.iter().enumerate() {
        println!(
            "  {:<22} open {:>5.1}%",
            b.label(),
            sol.strategy(root, i)[1] * 100.0
        );
    }
    let bb = match &tree.nodes[root].body {
        NodeBody::Decision { children, .. } => children[1],
        _ => unreachable!(),
    };
    println!("\n== BB vs open ==");
    let na = sol.nactions(bb);
    for (i, b) in PreBucket::ALL.iter().enumerate() {
        let s = sol.strategy(bb, i);
        let p3 = if na >= 3 { s[2] } else { 0.0 };
        println!(
            "  {:<22} fold {:>5.1}%  call {:>5.1}%  3bet {:>5.1}%",
            b.label(),
            s[0] * 100.0,
            s[1] * 100.0,
            p3 * 100.0
        );
    }
}
