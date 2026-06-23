//! `deuce` — command line for the 2-7 Single Draw GTO solver.
//!
//! Commands:
//!   deuce build-model [path]              build + cache the card model
//!   deuce solve-all [iters] [outdir]      solve every spot, write range JSON + manifest
//!   deuce solve <cash|mtt> <depth> [it]   solve one spot, write its JSON
//!   deuce inspect <cash|mtt> <depth> [it] solve one spot, print ranges to the terminal

mod export;
mod fullhand_export;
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
        "sixmax" => sixmax(
            parse_iters(args.get(1)),
            args.get(2).map(|s| s.as_str()),
            args.get(3).map(|s| s.as_str()),
        ),
        "sixmax-postdraw" => sixmax_postdraw(
            parse_iters(args.get(1)),
            args.get(2).map(|s| s.as_str()).unwrap_or("ranges"),
            args.get(3).map(|s| s.as_str()),
            args.get(4).map(|s| s.as_str()) != Some("preflop"), // 4th arg "preflop" = no post-draw
        ),
        "sixmax-one" => sixmax_one(&args),
        "solve-variant" => solve_variant(
            args.get(1).map(|s| s.as_str()).unwrap_or(""),
            parse_iters(args.get(2)),
        ),
        "equity" => equity_only(
            args.get(1).map(|s| s.as_str()).unwrap_or("all"),
            args.get(2).map(|s| s.as_str()).unwrap_or("ranges"),
        ),
        "class-examples" => class_examples(args.get(1).map(|s| s.as_str()).unwrap_or("web/public/ranges")),
        "fullhand" => fullhand(
            args.get(1).map(|s| s.as_str()).unwrap_or("all"),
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

/// Compute + write equity-research JSON for one game (or `all`) WITHOUT solving
/// or building any card model — equity research only needs the `Game` trait. 2-7
/// uses its dedicated ace-high path (`equity_research`); the other four use the
/// generic Game-trait path (`equity_research_for`), correct for high/low/split.
/// Output: `equity_research.json` (2-7) and `<slug>_equity_research.json`.
fn equity_only(which: &str, outdir: &str) {
    std::fs::create_dir_all(outdir).expect("create outdir");
    let targets: Vec<&str> = if which == "all" {
        vec!["deuce", "a5", "high", "badeucy", "badacey", "archie"]
    } else {
        vec![which]
    };
    for slug in targets {
        let t = std::time::Instant::now();
        let (research, path) = if slug == "deuce" {
            (
                deuce_game::equity_research(EQUITY_SAMPLES, 0xDEC0DE),
                format!("{outdir}/equity_research.json"),
            )
        } else {
            let game = mp_game_by_slug(slug);
            (
                deuce_game::equity_research_for(game.as_ref(), EQUITY_SAMPLES, 0xDEC0DE ^ slug_seed(slug)),
                format!("{outdir}/{slug}_equity_research.json"),
            )
        };
        std::fs::write(&path, serde_json::to_string_pretty(&research).unwrap())
            .expect("write equity research");
        println!(
            "{slug:<8} equity research ({} samples, {} classes) -> {path}  [{:.1}s]",
            research.samples,
            research.table.len(),
            t.elapsed().as_secs_f64()
        );
    }
}

/// Full-hand trainer export: solve 2-7 / A-5 at the DEEP depths (>=50bb, which have
/// a post-draw betting round) and write the whole preflop->draw->post-draw tree with
/// per-action EVs to `fullhand_<game>_<fmt>_<depth>bb.json`. Heads-up only.
fn fullhand(games: &str, iters: u64) {
    use rayon::prelude::*;
    let outdir = "web/public/ranges";
    std::fs::create_dir_all(outdir).ok();
    let slugs: Vec<&str> = if games == "all" {
        vec!["deuce", "a5"]
    } else {
        games.split(',').filter(|s| matches!(*s, "deuce" | "a5")).collect()
    };
    // deep spots only (post-draw betting needs chips behind: >=50bb)
    let mut spots: Vec<Spot> = all_spots();
    spots.retain(|s| s.has_post_draw_betting());
    let mut manifest: Vec<String> = Vec::new();
    for slug in slugs {
        // game + its card model
        let (game, model): (Box<dyn deuce_game::Game>, CardModel) = if slug == "deuce" {
            (Box::new(deuce_game::SevenLow), load_model())
        } else {
            let g = game_by_slug(slug).expect("variant");
            let mp = format!("ranges/{slug}_card_model.json");
            let m = CardModel::load(&mp).unwrap_or_else(|| {
                eprintln!("building {slug} card model (one-time)...");
                let m = deuce_game::build_card_model(g.as_ref());
                m.save(&mp).ok();
                m
            });
            (g, m)
        };
        eprintln!("[fullhand {slug}] solving {} deep spots x {iters} iters...", spots.len());
        let keys: Vec<String> = spots
            .par_iter()
            .map(|&spot| {
                let f = fullhand_export::export_full_hand(game.as_ref(), spot, &model, iters);
                let key = format!("fullhand_{slug}_{}_{}bb", spot.format.slug(), spot.depth_bb as u32);
                std::fs::write(format!("{outdir}/{key}.json"), serde_json::to_string(&f).unwrap()).unwrap();
                eprintln!(
                    "  {slug} {} {}bb: {} nodes, ε {:.2} mbb, EV {:+.3}",
                    spot.format.slug(), spot.depth_bb as u32, f.nodes.len(), f.exploitability_mbb, f.opener_ev_bb
                );
                key
            })
            .collect();
        manifest.extend(keys);
    }
    manifest.sort();
    std::fs::write(
        format!("{outdir}/fullhand_manifest.json"),
        serde_json::to_string_pretty(&serde_json::json!({ "iterations": iters, "spots": manifest })).unwrap(),
    )
    .unwrap();
    println!("wrote {} full-hand spots + fullhand_manifest.json", manifest.len());
}

/// Precompute, per game and per display class, example "worst playable" holdings:
/// the 5 weakest concrete 5-card hands of that class (by `Game::strength` ascending),
/// deduped by rank pattern so they aren't suit-permutations of each other. The web
/// browse view shows these under each in-range category so users see the marginal
/// hands they'd actually play. Output: `<outdir>/class_examples.json`.
fn class_examples(outdir: &str) {
    use deuce_eval::Card;
    use rayon::prelude::*;
    std::fs::create_dir_all(outdir).ok();
    let games = ["deuce", "a5", "high", "badeucy", "badacey", "archie"];
    let hands = deuce_game::all_hands();
    const KEEP: usize = 90; // weakest kept per class per chunk (>= 50 final, room for rank-dedup)
    const TAKE: usize = 50; // worst-N example hands per class
    let mut out: serde_json::Map<String, serde_json::Value> = serde_json::Map::new();
    for slug in games {
        let t = std::time::Instant::now();
        let game = mp_game_by_slug(slug);
        let g = game.as_ref();
        let disp = g.display_classes();
        let nd = disp.len();
        // Parallel over fixed-order chunks; each chunk keeps only the KEEP weakest
        // (strength, ranks, hand) per class to bound memory, then we merge.
        let partials: Vec<Vec<Vec<(u32, [u8; 5], [Card; 5])>>> = hands
            .par_chunks(40_000)
            .map(|chunk| {
                let mut per: Vec<Vec<(u32, [u8; 5], [Card; 5])>> = vec![Vec::new(); nd];
                for &h in chunk {
                    let d = g.pre_to_display(g.pre_bucket(h));
                    let mut ranks = [h[0].rank(), h[1].rank(), h[2].rank(), h[3].rank(), h[4].rank()];
                    ranks.sort_unstable();
                    per[d].push((g.strength(h), ranks, h));
                }
                for v in per.iter_mut() {
                    v.sort_by_key(|x| x.0);
                    v.truncate(KEEP);
                }
                per
            })
            .collect();
        // merge per class, keep 5 weakest deduped by rank pattern
        let mut by_class = serde_json::Map::new();
        for (d, (cslug, _)) in disp.iter().enumerate() {
            let mut merged: Vec<(u32, [u8; 5], [Card; 5])> = Vec::new();
            for part in &partials {
                merged.extend_from_slice(&part[d]);
            }
            merged.sort_by_key(|x| x.0);
            let mut seen: std::collections::HashSet<[u8; 5]> = std::collections::HashSet::new();
            let mut examples: Vec<String> = Vec::new();
            for (_, rk, h) in &merged {
                if examples.len() >= TAKE {
                    break;
                }
                if seen.insert(*rk) {
                    examples.push(h.iter().map(|c| format!("{c}")).collect::<Vec<_>>().join(" "));
                }
            }
            by_class.insert(cslug.clone(), serde_json::json!(examples));
        }
        out.insert(slug.to_string(), serde_json::Value::Object(by_class));
        eprintln!("{slug}: {nd} classes [{:.1}s]", t.elapsed().as_secs_f64());
    }
    let path = format!("{outdir}/class_examples.json");
    std::fs::write(&path, serde_json::to_string(&out).unwrap()).expect("write class examples");
    println!("wrote {path}");
}

/// Deterministic per-variant seed offset (so each variant's MC stream differs).
fn slug_seed(slug: &str) -> u64 {
    slug.bytes().fold(0xCBF2_9CE4_8422_2325u64, |h, b| {
        (h ^ b as u64).wrapping_mul(0x0100_0000_01B3)
    })
}

fn game_by_slug(slug: &str) -> Option<Box<dyn deuce_game::Game>> {
    match slug {
        "a5" => Some(Box::new(deuce_game::FiveLow)),
        "high" => Some(Box::new(deuce_game::FiveHigh)),
        "badeucy" => Some(Box::new(deuce_game::SplitDraw::badeucy())),
        "badacey" => Some(Box::new(deuce_game::SplitDraw::badacey())),
        "archie" => Some(Box::new(deuce_game::Archie)),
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

    // Theoretical equity research (hero class vs K=1..3 opponents on each draw
    // count), via the generic Game-trait path — correct for high/low/split scoring.
    eprintln!("computing {slug} equity research (vs draw counts)...");
    let research = deuce_game::equity_research_for(game, EQUITY_SAMPLES, 0xDEC0DE ^ slug_seed(slug));
    std::fs::write(
        format!("ranges/{slug}_equity_research.json"),
        serde_json::to_string_pretty(&research).unwrap(),
    )
    .expect("write equity research");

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
        "archie" => Box::new(deuce_game::Archie),
        other => {
            eprintln!("unknown game '{other}' (deuce|a5|high|badeucy|badacey|archie)");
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
    let f = sixmax_export::export_sixmax(game.as_ref(), format, seats, depth, &table, iters, false);
    let key = format!("{slug}_{seats}max_{}_{}bb", format.slug(), depth);
    std::fs::write(
        format!("ranges/sixmax_{key}.json"),
        serde_json::to_string(&f).unwrap(),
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
fn sixmax(iters_arg: u64, game_filter: Option<&str>, format_filter: Option<&str>) {
    sixmax_multi(iters_arg, &[6, 7, 8], game_filter, format_filter);
}

/// Narrow-scope post-draw solve: 6-max, deep depths (≥50bb), all 5 games, WITH a
/// real draw + ≤3-way post-draw betting round. Overwrites those spots' JSON with
/// the richer post-draw tree (the keys already exist in the sixmax manifest).
fn sixmax_postdraw(iters_arg: u64, outdir: &str, game_filter: Option<&str>, post_draw: bool) {
    use deuce_sixmax::BucketTable;
    let iters = if iters_arg == DEFAULT_ITERS { 25_000_000 } else { iters_arg };
    std::fs::create_dir_all(outdir).ok();
    let all = ["deuce", "a5", "high", "badeucy", "badacey", "archie"];
    let games: Vec<&str> = match game_filter {
        Some(f) if f != "all" => f.split(',').filter(|s| all.contains(s)).collect(),
        _ => all.to_vec(),
    };
    let seats = 6usize;
    // deep depths only (post-draw betting needs chips behind)
    let depths: Vec<(Format, u32)> = vec![
        (Format::Cash, 100),
        (Format::Cash, 50),
        (Format::Mtt, 100),
    ];
    let tables: Vec<(&str, BucketTable)> = games
        .iter()
        .map(|&slug| {
            eprintln!("building {slug} bucket table...");
            (slug, BucketTable::build_for(mp_game_by_slug(slug).as_ref()))
        })
        .collect();
    let mut jobs: Vec<(usize, Format, u32)> = Vec::new();
    for gi in 0..games.len() {
        for &(fmt, depth) in &depths {
            jobs.push((gi, fmt, depth));
        }
    }
    eprintln!("solving {} post-draw spots ({iters} iters each)...", jobs.len());
    jobs.par_iter().for_each(|&(gi, fmt, depth)| {
        let slug = games[gi];
        let game = mp_game_by_slug(slug);
        let table = &tables[gi].1;
        let f = sixmax_export::export_sixmax(game.as_ref(), fmt, seats, depth, table, iters, post_draw);
        let key = format!("{slug}_{seats}max_{}_{}bb", fmt.slug(), depth);
        std::fs::write(
            format!("{outdir}/sixmax_{key}.json"),
            serde_json::to_string(&f).unwrap(),
        )
        .unwrap();
        println!(
            "{slug} {seats}-max {} {depth}bb [post-draw]: regret-bound ≤ {:.0} mbb, {} tree nodes",
            fmt.slug(),
            f.nash_gap_bb * 1000.0,
            f.tree.len()
        );
    });
    eprintln!("\nwrote {} post-draw spots to ranges/ (manifest unchanged)", jobs.len());
}

fn sixmax_multi(iters_arg: u64, seat_counts: &[usize], game_filter: Option<&str>, format_filter: Option<&str>) {
    use deuce_sixmax::BucketTable;
    let iters = if iters_arg == DEFAULT_ITERS {
        SIXMAX_DEFAULT_ITERS
    } else {
        iters_arg
    };
    std::fs::create_dir_all("ranges").ok();

    let all = ["deuce", "a5", "high", "badeucy", "badacey", "archie"];
    let filtered = matches!(game_filter, Some(f) if f != "all");
    let games: Vec<&str> = match game_filter {
        Some(f) if f != "all" => f.split(',').filter(|s| all.contains(s)).collect(),
        _ => all.to_vec(),
    };
    // Full depth set (matches heads-up). Short stacks solve fast (raises collapse
    // to all-in); deep stacks carry the multi-size lattice. An optional format filter
    // (cash|mtt) restricts the re-solve (e.g. MTT-only after the ante/limp change).
    let want_cash = !matches!(format_filter, Some("mtt"));
    let want_mtt = !matches!(format_filter, Some("cash"));
    let spots: Vec<(Format, u32)> = CASH_DEPTHS
        .iter()
        .filter(|_| want_cash)
        .map(|&d| (Format::Cash, d))
        .chain(MTT_DEPTHS.iter().filter(|_| want_mtt).map(|&d| (Format::Mtt, d)))
        .collect();
    // A partial re-solve (game or format filtered) must not clobber the manifest.
    let filtered = filtered || format_filter.is_some_and(|f| f != "all");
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
            let f = sixmax_export::export_sixmax(game.as_ref(), fmt, seats, depth, table, iters, false);
            let key = format!("{slug}_{seats}max_{}_{}bb", fmt.slug(), depth);
            std::fs::write(
                format!("ranges/sixmax_{key}.json"),
                serde_json::to_string(&f).unwrap(),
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
    if filtered {
        // Keys are unchanged for a partial re-solve; leave the existing manifest intact.
        println!(
            "\nre-solved {} multiplayer spots (filtered: {}); manifest left unchanged",
            manifest.len(),
            games.join(",")
        );
    } else {
        let mani = serde_json::json!({ "spots": manifest });
        std::fs::write(
            "ranges/sixmax_manifest.json",
            serde_json::to_string_pretty(&mani).unwrap(),
        )
        .unwrap();
        println!("\nwrote {} multiplayer spots + manifest", manifest.len());
    }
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
