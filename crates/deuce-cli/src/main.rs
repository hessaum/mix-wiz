//! `deuce` — command line for the 2-7 Single Draw GTO solver.
//!
//! Commands:
//!   deuce build-model [path]              build + cache the card model
//!   deuce solve-all [iters] [outdir]      solve every spot, write range JSON + manifest
//!   deuce solve <cash|mtt> <depth> [it]   solve one spot, write its JSON
//!   deuce inspect <cash|mtt> <depth> [it] solve one spot, print ranges to the terminal

mod export;
mod fullhand_export;
mod sixmax_annotate;
mod sixmax_export;
mod sixmax_probe;
mod sixmax_prod;
mod td_limit_export;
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
        "sixmax-probe" => sixmax_probe::run(&args),
        "sixmax-prod" => sixmax_prod::run(&args),
        "sixmax-annotate" => sixmax_annotate::run(&args),
        "solve-variant" => solve_variant(
            args.get(1).map(|s| s.as_str()).unwrap_or(""),
            parse_iters(args.get(2)),
        ),
        "equity" => equity_only(
            args.get(1).map(|s| s.as_str()).unwrap_or("all"),
            args.get(2).map(|s| s.as_str()).unwrap_or("ranges"),
        ),
        "class-examples" => class_examples(args.get(1).map(|s| s.as_str()).unwrap_or("web/public/ranges")),
        "classify" => classify(
            args.get(1).map(|s| s.as_str()).unwrap_or("deuce"),
            args.get(2).map(|s| s.as_str()).unwrap_or(""),
        ),
        "open-sizing" => open_sizing(&args),
        "open-sizing-sweep" => open_sizing_sweep(&args),
        "sixmax-deploy" => sixmax_deploy(&args),
        "fullhand" => fullhand(
            args.get(1).map(|s| s.as_str()).unwrap_or("all"),
            parse_iters(args.get(2)),
        ),
        "solve-td" => solve_td(&args),
        "hu-probe" => hu_probe(&args),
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

/// Output directory for the HU exporters (`solve-all`, `solve-variant`,
/// `fullhand`): env `MIXWIZ_OUT_DIR` when set (production staging), else the
/// command's historical default.
fn out_dir(default: &str) -> String {
    match std::env::var("MIXWIZ_OUT_DIR") {
        Ok(d) if !d.is_empty() => d,
        _ => default.to_string(),
    }
}

/// `MIXWIZ_SKIP_RESEARCH=1` skips the (tree-independent, slow) equity-research
/// side outputs of `solve-all` / `solve-variant`.
fn skip_research() -> bool {
    matches!(std::env::var("MIXWIZ_SKIP_RESEARCH").ok().as_deref(), Some("1") | Some("on"))
}

/// `MIXWIZ_SPOTS=mtt:100,cash:25,...` restricts `solve-all` / `solve-variant` to
/// those spots (re-export a few files; the manifest is rewritten unchanged).
fn spot_filter(spots: &mut Vec<Spot>) {
    if let Ok(only) = std::env::var("MIXWIZ_SPOTS") {
        let keep: Vec<String> = only.split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect();
        if !keep.is_empty() {
            spots.retain(|s| keep.contains(&format!("{}:{}", s.format.slug(), s.depth_bb as u32)));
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
    let outdir = &out_dir(outdir);
    let model = load_model();
    std::fs::create_dir_all(outdir).expect("create outdir");
    let mut spots = all_spots();
    spot_filter(&mut spots);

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
    if !skip_research() {
        eprintln!("computing equity research (multiway, vs draw counts)...");
        let research = deuce_game::equity_research(EQUITY_SAMPLES, 0xDEC0DE);
        std::fs::write(
            format!("{outdir}/equity_research.json"),
            serde_json::to_string_pretty(&research).unwrap(),
        )
        .expect("write equity research");
    }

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

/// Full-hand trainer export: solve the HU single-draw games and write the whole
/// preflop->draw->post-draw tree with per-action EVs to
/// `fullhand_<game>_<fmt>_<depth>bb.json`. Heads-up only.
///
/// Spots: every depth whose tree has a post-draw betting round (the recommended
/// profile has it at all 12). `MIXWIZ_FH_MIN_DEPTH=<bb>` keeps only depths >= bb
/// (the shipped full-hand set is the deep >=50bb spots). All (game, spot) solves
/// run in one rayon pool, largest trees first, so the pool stays busy.
fn fullhand(games: &str, iters: u64) {
    use rayon::prelude::*;
    let outdir = &out_dir("web/public/ranges");
    std::fs::create_dir_all(outdir).ok();
    const ALL_FH: [&str; 6] = ["deuce", "a5", "high", "badeucy", "badacey", "archie"];
    let slugs: Vec<&str> = if games == "all" {
        ALL_FH.to_vec()
    } else {
        games.split(',').filter(|s| ALL_FH.contains(s)).collect()
    };
    let min_depth: f64 = std::env::var("MIXWIZ_FH_MIN_DEPTH")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(0.0);
    let mut spots: Vec<Spot> = all_spots();
    spots.retain(|&s| deuce_game::TreeConfig::for_spot(s).post_draw_betting && s.depth_bb >= min_depth);
    // game + its card model
    let games: Vec<(&str, Box<dyn deuce_game::Game>, CardModel)> = slugs
        .iter()
        .map(|&slug| {
            if slug == "deuce" {
                (slug, Box::new(deuce_game::SevenLow) as Box<dyn deuce_game::Game>, load_model())
            } else {
                let g = game_by_slug(slug).expect("variant");
                let mp = format!("ranges/{slug}_card_model.json");
                let m = CardModel::load(&mp).unwrap_or_else(|| {
                    eprintln!("building {slug} card model (one-time)...");
                    let m = deuce_game::build_card_model(g.as_ref());
                    m.save(&mp).ok();
                    m
                });
                (slug, g, m)
            }
        })
        .collect();
    // (game index, spot), deepest (largest tree) first
    let mut jobs: Vec<(usize, Spot)> =
        (0..games.len()).flat_map(|gi| spots.iter().map(move |&s| (gi, s))).collect();
    // `MIXWIZ_FH_ONLY=<game>_<fmt>_<d>,...` (e.g. `a5_cash_100`) restricts to those spots.
    if let Ok(only) = std::env::var("MIXWIZ_FH_ONLY") {
        let keep: Vec<&str> = only.split(',').map(|s| s.trim()).filter(|s| !s.is_empty()).collect();
        jobs.retain(|&(gi, s)| {
            keep.contains(&format!("{}_{}_{}", games[gi].0, s.format.slug(), s.depth_bb as u32).as_str())
        });
    }
    jobs.sort_by(|a, b| b.1.depth_bb.partial_cmp(&a.1.depth_bb).unwrap().then(a.0.cmp(&b.0)));
    eprintln!(
        "[fullhand] solving {} spots ({} games x {} depths, after filters) x {iters} iters...",
        jobs.len(),
        games.len(),
        spots.len()
    );
    let t0 = std::time::Instant::now();
    let manifest: Vec<String> = jobs
        .par_iter()
        .with_max_len(1)
        .map(|&(gi, spot)| {
            let (slug, game, model) = &games[gi];
            let t = std::time::Instant::now();
            let f = fullhand_export::export_full_hand(game.as_ref(), spot, model, iters);
            let key = format!("fullhand_{slug}_{}_{}bb", spot.format.slug(), spot.depth_bb as u32);
            std::fs::write(format!("{outdir}/{key}.json"), serde_json::to_string(&f).unwrap()).unwrap();
            eprintln!(
                "  {slug} {} {}bb: {} nodes, raw ε {:.4} mbb, purified ε {:.4} mbb, EV {:+.4}  [{:.0}s, total {:.0}s]",
                spot.format.slug(),
                spot.depth_bb as u32,
                f.nodes.len(),
                f.exploitability_mbb,
                f.purified_exploitability_mbb.unwrap_or(f64::NAN),
                f.opener_ev_bb,
                t.elapsed().as_secs_f64(),
                t0.elapsed().as_secs_f64()
            );
            key
        })
        .collect();
    // Merge with any existing manifest entries (so solving a subset of games does
    // not clobber the others' spots).
    let mpath = format!("{outdir}/fullhand_manifest.json");
    let mut all: Vec<String> = std::fs::read_to_string(&mpath)
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .and_then(|v| v.get("spots").cloned())
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default();
    all.retain(|k| !manifest.contains(k));
    all.extend(manifest.iter().cloned());
    all.sort();
    std::fs::write(
        &mpath,
        serde_json::to_string_pretty(&serde_json::json!({ "iterations": iters, "spots": all })).unwrap(),
    )
    .unwrap();
    println!("wrote {} full-hand spots (+{} merged) -> fullhand_manifest.json", manifest.len(), all.len());
}

/// Solve the **fixed-limit triple-draw** HU matrix for one game, SEQUENTIALLY
/// (one spot at a time — bounds RAM; these trees are large). Writes the same
/// FullHandFile shape the web walker renders.
/// Usage: deuce solve-td <deuce|a5> [cap=3] [iters=25000] [single-cash-depth]
fn solve_td(args: &[String]) {
    let slug = args.get(1).map(|s| s.as_str()).unwrap_or("deuce");
    let cap: usize = args.get(2).and_then(|s| s.parse().ok()).unwrap_or(3);
    let iters: u64 = args.get(3).and_then(|s| s.parse().ok()).unwrap_or(25_000);
    let only_depth: Option<u32> = args.get(4).and_then(|s| s.parse().ok());
    let draw_late = 1usize; // (4,1) abstraction: round-1 all draws, late = pat/draw1
    let game: Box<dyn deuce_game::Game> = match slug {
        "deuce" => Box::new(deuce_game::SevenLow),
        "a5" => Box::new(deuce_game::FiveLow),
        "badugi" => Box::new(deuce_game::Badugi),
        _ => {
            eprintln!("solve-td: unknown game '{slug}' (deuce|a5|badugi)");
            std::process::exit(1);
        }
    };
    std::fs::create_dir_all("ranges").ok();
    let outdir = "web/public/ranges";
    std::fs::create_dir_all(outdir).ok();

    // load or build the multi-round TD card model (cached). Badugi uses the
    // dedicated 4-card builder; the 5-card games use the generic builder.
    let model_path = format!("ranges/td_{slug}_card_model.json");
    let model = match CardModel::load(&model_path) {
        Some(m) if m.transition_post.is_some() => {
            eprintln!("loaded {model_path}");
            m
        }
        _ => {
            eprintln!("building {slug} TD card model (one-time, several minutes)...");
            let m = if slug == "badugi" {
                deuce_game::build_badugi_model()
            } else {
                deuce_game::build_card_model(game.as_ref())
            };
            m.save(&model_path).ok();
            m
        }
    };

    // Fixed-limit deep stacks are depth-invariant: the capped raise ladder never
    // reaches the stack once the stack exceeds the MAX total betting a player can
    // put in. Per street that's (cap+1) wagers x bet-size; with 2 small-bet (1bb)
    // and 2 big-bet (2bb) streets that's (cap+1)*(1+1+2+2) = 6*(cap+1) bb. Any
    // depth >= that bound shares ONE tree (replicate); shorter depths are solved.
    // Derive the threshold from `cap` so it's correct at ANY raise cap (a fixed
    // 30 was only safe at cap 3).
    let deep_bb: u32 = 6 * (cap as u32 + 1) + 2; // +2 margin for the blinds
    const DEEP_REP: u32 = 100; // canonical depth at which the deep tree is solved
    // ensure the canonical deep depth is itself deep (it is for any sane cap).
    let deep_rep = DEEP_REP.max(deep_bb);
    let depth_list: Vec<(Format, u32)> = if let Some(d) = only_depth {
        vec![(Format::Cash, d)]
    } else {
        CASH_DEPTHS.iter().map(|&d| (Format::Cash, d))
            .chain(MTT_DEPTHS.iter().map(|&d| (Format::Mtt, d)))
            .collect()
    };
    let mut cache: std::collections::HashMap<(String, u32), serde_json::Value> = std::collections::HashMap::new();
    // Parallel cache for the pruned step-through walker file (same deep-stack dedup).
    let mut wcache: std::collections::HashMap<(String, u32), serde_json::Value> = std::collections::HashMap::new();
    // Min cumulative node reach to keep a betting/draw subtree in the walker export.
    // Tuned to keep walker files small (~MB) while leaving the GTO main lines walkable.
    const TD_WALK_PRUNE: f64 = 0.004;
    let mut manifest: Vec<String> = Vec::new();
    for (fmt, d) in depth_list {
        let deep = d >= deep_bb;
        let rep = if deep { deep_rep } else { d };
        let ck = (fmt.slug().to_string(), rep);
        let t = std::time::Instant::now();
        let (val, solved) = if let Some(v) = cache.get(&ck) {
            (v.clone(), false)
        } else {
            let v = td_limit_export::export_triple_draw_summary(
                game.as_ref(), Spot::new(fmt, rep), &model, iters, cap, draw_late,
            );
            cache.insert(ck.clone(), v.clone());
            (v, true)
        };
        let mut out = val;
        out["depth_bb"] = serde_json::json!(d);
        let key = format!("td_{slug}_{}_{}bb", fmt.slug(), d);
        let json = serde_json::to_string(&out).unwrap();
        std::fs::write(format!("{outdir}/{key}.json"), &json).unwrap();
        eprintln!(
            "  {key}: {:.1} KB, ε {} mbb  ({})",
            json.len() as f64 / 1024.0,
            out.get("exploitability_mbb").cloned().unwrap_or_default(),
            if solved { format!("solved {:.0}s", t.elapsed().as_secs_f64()) } else { "replicated (deep)".into() },
        );
        manifest.push(key);

        // Pruned step-through walker (same FullHandFile shape the HU walker renders).
        let wval = if let Some(v) = wcache.get(&ck) {
            v.clone()
        } else {
            let f = td_limit_export::export_triple_draw_limit(
                game.as_ref(), Spot::new(fmt, rep), &model, iters, cap, draw_late, TD_WALK_PRUNE,
            );
            let v = serde_json::to_value(&f).unwrap();
            wcache.insert(ck.clone(), v.clone());
            v
        };
        let mut wout = wval;
        wout["depth_bb"] = serde_json::json!(d);
        let wkey = format!("tdwalk_{slug}_{}_{}bb", fmt.slug(), d);
        let wjson = serde_json::to_string(&wout).unwrap();
        std::fs::write(format!("{outdir}/{wkey}.json"), &wjson).unwrap();
        eprintln!("    {wkey}: {:.1} KB walker", wjson.len() as f64 / 1024.0);
    }
    // append to a TD manifest (merge with any existing other-game entries).
    let mpath = format!("{outdir}/td_manifest.json");
    let mut all: Vec<String> = std::fs::read_to_string(&mpath)
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .and_then(|v| v.get("spots").cloned())
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default();
    all.retain(|k| !manifest.contains(k));
    all.extend(manifest.iter().cloned());
    all.sort();
    std::fs::write(&mpath, serde_json::to_string_pretty(&serde_json::json!({ "spots": all, "cap": cap })).unwrap()).ok();
    eprintln!("wrote {} TD spots (cap {cap}) + td_manifest.json", manifest.len());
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
    // Parallel structure grouping each class's examples by the draw they favor,
    // so the draw-solution UI can show "these holdings draw N". Same hands as
    // `out`, keyed game -> class -> draw-count -> [hands].
    let mut out_draws: serde_json::Map<String, serde_json::Value> = serde_json::Map::new();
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
        let mut by_class_draws = serde_json::Map::new();
        for (d, (cslug, _)) in disp.iter().enumerate() {
            let mut merged: Vec<(u32, [u8; 5], [Card; 5])> = Vec::new();
            for part in &partials {
                merged.extend_from_slice(&part[d]);
            }
            merged.sort_by_key(|x| x.0);
            let mut seen: std::collections::HashSet<[u8; 5]> = std::collections::HashSet::new();
            let mut examples: Vec<String> = Vec::new();
            // group the selected examples by the draw they myopically favor
            let mut draws: std::collections::BTreeMap<usize, Vec<String>> =
                std::collections::BTreeMap::new();
            for (_, rk, h) in &merged {
                if examples.len() >= TAKE {
                    break;
                }
                if seen.insert(*rk) {
                    let s = h.iter().map(|c| format!("{c}")).collect::<Vec<_>>().join(" ");
                    let fd = deuce_game::favored_draw(g, *h);
                    draws.entry(fd).or_default().push(s.clone());
                    examples.push(s);
                }
            }
            by_class.insert(cslug.clone(), serde_json::json!(examples));
            let dmap: serde_json::Map<String, serde_json::Value> = draws
                .into_iter()
                .map(|(k, v)| (k.to_string(), serde_json::json!(v)))
                .collect();
            by_class_draws.insert(cslug.clone(), serde_json::Value::Object(dmap));
        }
        out.insert(slug.to_string(), serde_json::Value::Object(by_class));
        out_draws.insert(slug.to_string(), serde_json::Value::Object(by_class_draws));
        eprintln!("{slug}: {nd} classes [{:.1}s]", t.elapsed().as_secs_f64());
    }
    let path = format!("{outdir}/class_examples.json");
    std::fs::write(&path, serde_json::to_string(&out).unwrap()).expect("write class examples");
    println!("wrote {path}");
    let dpath = format!("{outdir}/class_examples_draws.json");
    std::fs::write(&dpath, serde_json::to_string(&out_draws).unwrap())
        .expect("write class example draws");
    println!("wrote {dpath}");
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
    let outdir = out_dir("ranges");
    std::fs::create_dir_all(&outdir).ok();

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
    spot_filter(&mut spots);
    let results: Vec<(Spot, f64, f64)> = spots
        .par_iter()
        .map(|&spot| {
            let rf = variant_export::export_variant_spot(game, spot, &model, iters);
            let path = format!("{outdir}/{slug}_{}_{}bb.json", spot.format.slug(), spot.depth_bb as u32);
            std::fs::write(&path, serde_json::to_string_pretty(&rf).unwrap()).unwrap();
            eprintln!(
                "  {slug} {} {}bb: EV {:+.4} expl {:.4} / purified {:.4} mbb",
                spot.format.slug(), spot.depth_bb as u32, rf.opener_ev_bb, rf.exploitability_mbb, rf.purified_exploitability_mbb
            );
            (spot, rf.opener_ev_bb, rf.exploitability_mbb)
        })
        .collect();

    // Theoretical equity research (hero class vs K=1..3 opponents on each draw
    // count), via the generic Game-trait path — correct for high/low/split scoring.
    if !skip_research() {
        eprintln!("computing {slug} equity research (vs draw counts)...");
        let research = deuce_game::equity_research_for(game, EQUITY_SAMPLES, 0xDEC0DE ^ slug_seed(slug));
        std::fs::write(
            format!("{outdir}/{slug}_equity_research.json"),
            serde_json::to_string_pretty(&research).unwrap(),
        )
        .expect("write equity research");
    }

    let mani = serde_json::json!({
        "slug": slug,
        "name": game.name(),
        "iterations": iters,
        "cash_depths": CASH_DEPTHS,
        "mtt_depths": MTT_DEPTHS,
    });
    std::fs::write(
        format!("{outdir}/{slug}_manifest.json"),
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
    println!("wrote {outdir}/{slug}_*.json + {slug}_manifest.json");
}

/// Classify a concrete 5-card hand into its solve pre-bucket + display class for a
/// given game — maps a real broadcast hand onto the solved strategy tables.
/// Usage: deuce classify <game> "9s 7c 5d 4s 3h"
fn classify(slug: &str, hand_str: &str) {
    let game = mp_game_by_slug(slug);
    let cards = deuce_eval::parse_cards(hand_str).unwrap_or_else(|e| {
        eprintln!("bad hand '{hand_str}': {e}");
        std::process::exit(1);
    });
    if cards.len() != 5 {
        eprintln!("need exactly 5 cards, got {}", cards.len());
        std::process::exit(1);
    }
    let h = [cards[0], cards[1], cards[2], cards[3], cards[4]];
    let pre = game.pre_bucket(h);
    let disp = game.pre_to_display(pre);
    let classes = game.display_classes();
    let out = serde_json::json!({
        "game": slug,
        "hand": hand_str,
        "pre_bucket": pre,
        "display_index": disp,
        "class_slug": classes[disp].0,
        "class_label": classes[disp].1,
        "natural_draw": game.natural_draw(pre),
    });
    println!("{}", serde_json::to_string(&out).unwrap());
}

/// DEPLOY the winning per-position open sizes (from ranges/open_sizing.json) into the
/// shipped 2-7 multiway dataset: re-solve cash 6/7/8-max + MTT 6/7-max with each seat
/// opening to its single GTO size (+ jam), full export (rfi/responses/tree/trainer),
/// write to ranges/ and web/public/ranges/, and remove the out-of-scope MTT 8-max.
/// Usage: deuce sixmax-deploy [iters]
fn sixmax_deploy(args: &[String]) {
    use deuce_sixmax::{position_names, BucketTable, MAX_SEATS};
    use rayon::prelude::*;
    let iters = parse_iters(args.get(1)).max(25_000_000);
    let oj: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string("ranges/open_sizing.json")
            .expect("ranges/open_sizing.json missing — run `deuce open-sizing-sweep` first"),
    )
    .expect("parse open_sizing.json");
    let game = mp_game_by_slug("deuce");
    eprintln!("building deuce bucket table...");
    let table = BucketTable::build_for(game.as_ref());

    // per-seat winning open size for a spot (the highest-frequency size in the sweep).
    let size_for = |fmt: Format, seats: usize, depth: u32| -> [f64; MAX_SEATS] {
        let key = format!("{}_{seats}max_{depth}bb", fmt.slug());
        let mut out = [0.0f64; MAX_SEATS];
        if let Some(obj) = oj.get(&key) {
            for (i, pos) in position_names(seats).iter().enumerate() {
                if let Some(mix) = obj.get(pos).and_then(|p| p.get("mix")).and_then(|m| m.as_array()) {
                    let mut best = ("", -1.0f64);
                    for e in mix {
                        let sz = e.get("size").and_then(|x| x.as_str()).unwrap_or("");
                        let f = e.get("freq").and_then(|x| x.as_f64()).unwrap_or(0.0);
                        if f > best.1 {
                            best = (sz, f);
                        }
                    }
                    out[i] = match best.0 {
                        "2bb" => 2.0,
                        "3bb" => 3.0,
                        "jam" => depth as f64,
                        _ => 2.0,
                    };
                }
            }
        }
        out
    };

    let mut jobs: Vec<(Format, usize, u32)> = Vec::new();
    for &s in &[6usize, 7, 8] {
        for &d in CASH_DEPTHS.iter() {
            jobs.push((Format::Cash, s, d));
        }
    }
    for &s in &[6usize, 7] {
        for &d in MTT_DEPTHS.iter() {
            jobs.push((Format::Mtt, s, d));
        }
    }
    std::fs::create_dir_all("web/public/ranges").ok();
    eprintln!("deploying open sizes — re-solving {} spots ({iters} iters each)...", jobs.len());
    let keys: Vec<String> = jobs
        .par_iter()
        .map(|&(fmt, seats, depth)| {
            let sizes = size_for(fmt, seats, depth);
            // preserve the post-draw overlay on the deep 6-max spots (sixmax-postdraw scope).
            let post = seats == 6
                && ((fmt == Format::Cash && (depth == 100 || depth == 50)) || (fmt == Format::Mtt && depth == 100));
            let f = sixmax_export::export_sixmax(game.as_ref(), fmt, seats, depth, &table, iters, post, sizes);
            let key = format!("deuce_{seats}max_{}_{}bb", fmt.slug(), depth);
            let json = serde_json::to_string(&f).unwrap();
            std::fs::write(format!("ranges/sixmax_{key}.json"), &json).unwrap();
            std::fs::write(format!("web/public/ranges/sixmax_{key}.json"), &json).unwrap();
            let opens: Vec<String> = position_names(seats).iter().take(seats - 1).enumerate()
                .map(|(i, p)| {
                    let lab = if (sizes[i] - depth as f64).abs() < 1e-6 { "jam".to_string() } else { format!("{:.0}bb", sizes[i]) };
                    format!("{p} {lab}")
                })
                .collect();
            println!("{key}:  [{}]  (post-draw: {post})", opens.join(" · "));
            key
        })
        .collect();

    // remove the out-of-scope MTT 8-max solves from both dirs and the manifests.
    for d in MTT_DEPTHS.iter() {
        for dir in &["ranges", "web/public/ranges"] {
            std::fs::remove_file(format!("{dir}/sixmax_deuce_8max_mtt_{d}bb.json")).ok();
        }
    }
    for dir in &["ranges", "web/public/ranges"] {
        let p = format!("{dir}/sixmax_manifest.json");
        if let Ok(s) = std::fs::read_to_string(&p) {
            if let Ok(mut v) = serde_json::from_str::<serde_json::Value>(&s) {
                if let Some(arr) = v.get_mut("spots").and_then(|x| x.as_array_mut()) {
                    arr.retain(|x| x.as_str().map(|k| !k.starts_with("deuce_8max_mtt_")).unwrap_or(true));
                }
                std::fs::write(&p, serde_json::to_string_pretty(&v).unwrap()).ok();
            }
        }
    }
    eprintln!("\ndeployed {} spots; removed MTT 8-max; manifests updated", keys.len());
}

/// Full open-sizing sweep: 2-7 cash 6/7/8-max (all cash depths) + MTT 6/7-max (all
/// MTT depths). Builds the bucket table once, solves every spot in parallel (each
/// with the 2bb/3bb/jam open candidates), and reports the GTO-preferred open size per
/// position. Writes ranges/open_sizing.json. Usage: deuce open-sizing-sweep [iters]
fn open_sizing_sweep(args: &[String]) {
    use deuce_sixmax::{open_size_distribution, BucketTable, SixMaxConfig, SixMaxSolver};
    use rayon::prelude::*;
    let iters = parse_iters(args.get(1)).max(25_000_000);
    let game = mp_game_by_slug("deuce");
    eprintln!("building deuce bucket table...");
    let table = BucketTable::build_for(game.as_ref());
    let mut jobs: Vec<(Format, usize, u32)> = Vec::new();
    for &s in &[6usize, 7, 8] {
        for &d in CASH_DEPTHS.iter() {
            jobs.push((Format::Cash, s, d));
        }
    }
    for &s in &[6usize, 7] {
        for &d in MTT_DEPTHS.iter() {
            jobs.push((Format::Mtt, s, d));
        }
    }
    eprintln!("solving {} open-sizing spots in parallel ({iters} iters each)...", jobs.len());
    let results: Vec<(Format, usize, u32, Vec<deuce_sixmax::OpenSizing>)> = jobs
        .par_iter()
        .map(|&(fmt, seats, depth)| {
            let cfg = SixMaxConfig::new(fmt, seats, depth).with_max_in(3);
            let mut solver = SixMaxSolver::new(cfg, game.as_ref());
            let seed = 0x0517_5121u64 ^ ((seats as u64) << 40) ^ ((depth as u64) << 8) ^ (fmt as u64);
            solver.solve(&table, iters, seed);
            (fmt, seats, depth, open_size_distribution(&solver, &table))
        })
        .collect();
    let lbl = |sz: f64, eff: f64| {
        if (sz - eff).abs() < 1e-6 { "jam".to_string() } else { format!("{:.0}bb", sz) }
    };
    // console table: dominant size per position, grouped by format+seats
    let mut json = serde_json::Map::new();
    for fmt in [Format::Cash, Format::Mtt] {
        for seats in [6usize, 7, 8] {
            let mut spots: Vec<&(Format, usize, u32, Vec<deuce_sixmax::OpenSizing>)> =
                results.iter().filter(|r| r.0 == fmt && r.1 == seats).collect();
            if spots.is_empty() { continue; }
            spots.sort_by_key(|r| std::cmp::Reverse(r.2));
            println!("\n=== {} {seats}-max — GTO standard open size per position ===", fmt.slug().to_uppercase());
            for (_, _, depth, dist) in spots.iter().map(|r| (&r.0, &r.1, r.2, &r.3)) {
                let eff = depth as f64;
                let cells: Vec<String> = dist.iter().map(|d| {
                    let opened: f64 = d.size_freq.iter().sum();
                    if opened < 0.01 { return format!("{}:—", d.position); }
                    let (bi, bf) = d.size_freq.iter().enumerate()
                        .fold((0usize, 0.0f64), |(bi, bf), (i, &f)| if f > bf { (i, f) } else { (bi, bf) });
                    format!("{}:{}({:.0}%)", d.position, lbl(d.sizes_bb[bi], eff), bf / opened * 100.0)
                }).collect();
                println!("  {depth:>3}bb:  {}", cells.join("  "));
                // json
                let key = format!("{}_{seats}max_{depth}bb", fmt.slug());
                let obj: serde_json::Map<String, serde_json::Value> = dist.iter().map(|d| {
                    let opened: f64 = d.size_freq.iter().sum();
                    let (bi, _) = d.size_freq.iter().enumerate()
                        .fold((0usize, 0.0f64), |(bi, bf), (i, &f)| if f > bf { (i, f) } else { (bi, bf) });
                    let dom = if opened < 0.01 { "fold".to_string() } else { lbl(d.sizes_bb[bi], eff) };
                    let mix: Vec<serde_json::Value> = d.sizes_bb.iter().zip(&d.size_freq)
                        .map(|(sz, f)| serde_json::json!({"size": lbl(*sz, eff), "freq": (f*10000.0).round()/10000.0})).collect();
                    (d.position.clone(), serde_json::json!({
                        "dominant": dom, "open_pct": (opened*1000.0).round()/10.0,
                        "fold_pct": (d.fold_freq*1000.0).round()/10.0, "mix": mix }))
                }).collect();
                json.insert(key, serde_json::Value::Object(obj));
            }
        }
    }
    std::fs::create_dir_all("ranges").ok();
    std::fs::write("ranges/open_sizing.json", serde_json::to_string_pretty(&json).unwrap()).ok();
    eprintln!("\nwrote ranges/open_sizing.json ({} spots)", results.len());
}

/// Solve a multiway spot (with the open-jam candidate added) and report each
/// opening position's GTO-preferred open size, to find the single best standard
/// size per position/depth. Usage: deuce open-sizing <game> <cash|mtt> <depth> <seats> [iters]
fn open_sizing(args: &[String]) {
    use deuce_sixmax::{open_size_distribution, BucketTable, SixMaxConfig, SixMaxSolver};
    let slug = args.get(1).map(|s| s.as_str()).unwrap_or("deuce");
    let format = parse_format(args.get(2).map(|s| s.as_str()).unwrap_or("cash"));
    let depth: u32 = args.get(3).and_then(|s| s.parse().ok()).unwrap_or(100);
    let seats: usize = args.get(4).and_then(|s| s.parse().ok()).unwrap_or(6);
    let iters = parse_iters(args.get(5)).max(20_000_000);
    let game = mp_game_by_slug(slug);
    let table = BucketTable::build_for(game.as_ref());
    let cfg = SixMaxConfig::new(format, seats, depth).with_max_in(3);
    let mut solver = SixMaxSolver::new(cfg, game.as_ref());
    solver.solve(&table, iters, 0x0517_5121u64 ^ depth as u64);
    let dist = open_size_distribution(&solver, &table);
    let lbl = |sz: f64| {
        if (sz - cfg.eff).abs() < 1e-6 {
            "jam".to_string()
        } else {
            format!("{:.1}bb", sz)
        }
    };
    println!(
        "{slug} {seats}-max {} {depth}bb — GTO open sizing (candidates: 2bb / 3bb / jam)",
        format.slug()
    );
    for d in &dist {
        let opened: f64 = d.size_freq.iter().sum();
        let parts: Vec<String> = d
            .sizes_bb
            .iter()
            .zip(&d.size_freq)
            .map(|(sz, f)| format!("{} {:.0}%", lbl(*sz), f * 100.0))
            .collect();
        // dominant size *among the hands that open*
        let (bi, bf) = d
            .size_freq
            .iter()
            .enumerate()
            .fold((0usize, 0.0f64), |(bi, bf), (i, &f)| if f > bf { (i, f) } else { (bi, bf) });
        let dom = if opened < 0.01 {
            "—".to_string()
        } else {
            let share = if opened > 0.0 { bf / opened * 100.0 } else { 0.0 };
            format!("{} ({:.0}% of opens)", lbl(d.sizes_bb[bi]), share)
        };
        println!(
            "  {:<5} open {:>4.0}%  [{}]  limp {:.0}%  fold {:.0}%   ->  {}",
            d.position,
            opened * 100.0,
            parts.join(" · "),
            d.limp_freq * 100.0,
            d.fold_freq * 100.0,
            dom
        );
    }
}

/// Solve a spot, then ESTIMATE the per-seat real-game best-response gap by
/// Monte-Carlo sampling. This is an estimate subject to MC noise, not an
/// a-priori certificate (the printed output says so explicitly).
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
        "\n{slug} {seats}-max {} {depth}bb — Monte-Carlo best-response ESTIMATE \
         (per-seat gain vs the average profile, ≤3 in pot; sampled, NOT a certificate)",
        format.slug()
    );
    println!("infosets solved: {}\n", solver.num_infosets());
    // 16 reps per BR decision de-biases the max-over-noisy-estimates upward bias
    // (a single rep is biased high); matches the export path's estimator.
    let (max_eps, per) = exploitability(&solver, &table, 500, 16, 0xE9_5152 ^ depth as u64);
    for (i, &e) in per.iter().enumerate() {
        println!("  {:<5} best-response gain: {:+.4} bb", pos[i], e);
    }
    println!(
        "\nmax ε̂ = {:.4} bb ({:.2} mbb) — sampled best-response estimate (500 deals, 16 reps). \
         Subject to Monte-Carlo noise and abstraction blindness; it is an estimate, not an \
         a-priori bound.",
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
    let f = sixmax_export::export_sixmax(game.as_ref(), format, seats, depth, &table, iters, false, [0.0; deuce_sixmax::MAX_SEATS]);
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
    println!(
        "wrote ranges/sixmax_{key}.json (abstract-game gap {:.3} bb — NOT a real-game ε; \
         real-game mc-BR {} bb, {} infosets)",
        f.nash_gap_bb,
        f.mc_br_bb.map(|x| format!("{x:.3}")).unwrap_or_else(|| "n/a".into()),
        f.preflop_infosets
    );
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
        let f = sixmax_export::export_sixmax(game.as_ref(), fmt, seats, depth, table, iters, post_draw, [0.0; deuce_sixmax::MAX_SEATS]);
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
    // spots in parallel — each solve is single-threaded; the MC best-response
    // estimate inside export_sixmax runs sequentially per spot.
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
            let f = sixmax_export::export_sixmax(game.as_ref(), fmt, seats, depth, table, iters, false, [0.0; deuce_sixmax::MAX_SEATS]);
            let key = format!("{slug}_{seats}max_{}_{}bb", fmt.slug(), depth);
            std::fs::write(
                format!("ranges/sixmax_{key}.json"),
                serde_json::to_string(&f).unwrap(),
            )
            .unwrap();
            println!(
                "{slug} {seats}-max {} {depth}bb: abstract-gap={:.3} bb (not real-game ε), \
                 mc-BR={} bb, {} infosets",
                fmt.slug(),
                f.nash_gap_bb,
                f.mc_br_bb.map(|x| format!("{x:.3}")).unwrap_or_else(|| "n/a".into()),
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

/// HU limp / open-size study: solve a grid of (game, spot, open size, limp,
/// post-draw, open-jam, iso lattice, re-raise ladder) tree shapes on a
/// longest-first worker pool and append one JSON line per solve (summary +
/// per-class tables) to `out`.
///
/// Usage: deuce hu-probe key=value...
///   games=deuce,a5,high        (deuce | a5 | high | badeucy | badacey | archie)
///   spots=all | cash:100,mtt:20,...
///   opens=2.0,2.2,2.5 | rec    open-raise "to" sizes (bb); rec = recommended_open_to_for
///   profile=rec|legacy         base tree (rec = production: scaled ladder, two isos,
///                              limp + post-draw everywhere, open-jam <=25bb)
///   limp=on|off|legacy         (default: profile's)
///   post=on|off|legacy         post-draw betting (default: profile's)
///   jam=on|off|auto            open-jam; auto = at <=25bb (default: profile's)
///   isos=5:14.5,9:26[,..]      BB iso lattice over a limp as to:reraise pairs (<=3);
///                              "jam" as a size = the effective stack
///   ladder=scaled|fixed        3-bet/4-bet: scaled (3.4x open, 2.235x) or fixed 8.5/19
///   x3=rich | 2.5,jam40 | ...  extra BB 3-bets over the open (<=3); default = production (rich):
///                              a number = that multiple of the open (4-bet 2.235x it),
///                              jam = the 3-bet jam, jam40 = the jam only at MTT <=40bb;
///                              rich = 2.5,jam (BetSizes::with_rich_three_bets, the
///                              production lattice since the ADR-0020 3-bet check);
///                              rich40 = 2.5,jam40 (the study's first lattice);
///                              off = the single 3.4x 3-bet (pre-check tree)
///   tag=label                  free-form label copied into each line
///   threads=6                  worker threads (default RAYON_NUM_THREADS or 6)
///   iters=60000  out=probe.jsonl
fn hu_probe(args: &[String]) {
    use deuce_game::TreeConfig;
    use std::io::Write;
    use std::sync::atomic::{AtomicUsize, Ordering};
    let mut kv = std::collections::HashMap::new();
    for a in &args[1..] {
        if let Some((k, v)) = a.split_once('=') {
            kv.insert(k.to_string(), v.to_string());
        }
    }
    let get = |k: &str, d: &str| kv.get(k).cloned().unwrap_or_else(|| d.to_string());
    let games: Vec<String> = get("games", "deuce").split(',').map(|s| s.to_string()).collect();
    let spots: Vec<Spot> = match get("spots", "all").as_str() {
        "all" => all_spots(),
        s => s
            .split(',')
            .map(|x| {
                let (f, d) = x.split_once(':').expect("spot must be fmt:depth");
                Spot::new(parse_format(f), d.parse().expect("depth"))
            })
            .collect(),
    };
    let opens_s = get("opens", "rec");
    let profile = get("profile", "rec");
    let iters: u64 = get("iters", "60000").parse().expect("iters");
    let out = get("out", "hu_probe.jsonl");
    let tag = get("tag", "");
    let threads: usize = kv
        .get("threads")
        .cloned()
        .or_else(|| std::env::var("RAYON_NUM_THREADS").ok())
        .and_then(|s| s.parse().ok())
        .unwrap_or(6);
    let tri = |mode: Option<&String>, dflt: bool, legacy_val: bool| match mode.map(|s| s.as_str()) {
        Some("on") => true,
        Some("off") => false,
        Some("legacy") => legacy_val,
        Some("auto") => legacy_val,
        _ => dflt,
    };

    // Load each game's card model once.
    let models: Vec<(String, CardModel)> = games
        .iter()
        .map(|g| {
            let m = if g == "deuce" {
                load_model()
            } else {
                CardModel::load(&format!("ranges/{g}_card_model.json"))
                    .unwrap_or_else(|| panic!("missing ranges/{g}_card_model.json"))
            };
            (g.clone(), m)
        })
        .collect();

    let mut jobs: Vec<(usize, Spot, TreeConfig)> = Vec::new();
    for (gi, (slug, _)) in models.iter().enumerate() {
        for &spot in &spots {
            let opens: Vec<f64> = if opens_s == "rec" {
                vec![deuce_game::recommended_open_to_for(slug, spot)]
            } else {
                opens_s.split(',').map(|s| s.parse().expect("open size")).collect()
            };
            for &o in &opens {
                let deep = spot.depth_bb >= 50.0;
                let mut cfg = if profile == "legacy" {
                    let mut c = TreeConfig::legacy(spot).with_open_to(o);
                    c.ante_refund_compat = false;
                    c
                } else {
                    TreeConfig::recommended_with_open(slug, spot, o)
                };
                cfg.allow_limp = tri(kv.get("limp"), cfg.allow_limp, deep);
                cfg.post_draw_betting = tri(kv.get("post"), cfg.post_draw_betting, deep);
                cfg.open_jam = tri(kv.get("jam"), cfg.open_jam, spot.depth_bb <= 25.0);
                match kv.get("ladder").map(|s| s.as_str()) {
                    Some("fixed") => {
                        cfg.sizes.three_bet_to = 8.5;
                        cfg.sizes.four_bet_to = 19.0;
                    }
                    Some("scaled") => cfg.sizes = cfg.sizes.with_scaled_ladder(o),
                    _ => {}
                }
                if let Some(isos) = kv.get("isos") {
                    let pairs: Vec<(f64, f64)> = isos
                        .split(',')
                        .map(|p| {
                            let (a, b) = p.split_once(':').unwrap_or((p, "0"));
                            let f = |x: &str| if x == "jam" { spot.depth_bb } else { x.parse().expect("iso size") };
                            (f(a), f(b))
                        })
                        .collect();
                    assert!(!pairs.is_empty() && pairs.len() <= 3, "1..=3 iso sizes");
                    cfg.sizes.iso_to = pairs[0].0;
                    cfg.sizes.iso_3bet_to = pairs[0].1;
                    cfg.sizes.extra_isos = [(0.0, 0.0); 2];
                    for (k, &p) in pairs[1..].iter().enumerate() {
                        cfg.sizes.extra_isos[k] = p;
                    }
                }
                if let Some(x3) = kv.get("x3") {
                    cfg.sizes.extra_three_bets = [(0.0, 0.0); 3];
                    if x3 == "rich" {
                        cfg.sizes = cfg.sizes.with_rich_three_bets(spot);
                    } else if x3 == "rich40" {
                        cfg.sizes = cfg.sizes.with_study_three_bets(spot);
                    } else if x3 == "off" || x3 == "none" {
                        // the single (3.4x) BB 3-bet of the pre-robustness tree
                    } else {
                        for e in x3.split(',') {
                            match e {
                                "jam" => cfg.sizes = cfg.sizes.with_extra_three_bet(f64::INFINITY, f64::INFINITY),
                                "jam40" => {
                                    if spot.format == deuce_game::Format::Mtt && spot.depth_bb <= 40.0 && cfg.sizes.three_bet_to < spot.depth_bb {
                                        cfg.sizes = cfg.sizes.with_extra_three_bet(f64::INFINITY, f64::INFINITY);
                                    }
                                }
                                m => cfg.sizes = cfg.sizes.with_scaled_extra_three_bet(m.parse().expect("x3 multiple")),
                            }
                        }
                    }
                }
                jobs.push((gi, spot, cfg));
            }
        }
    }
    // Longest first: deep trees with post-draw betting dominate the wall time.
    jobs.sort_by(|a, b| {
        let w = |j: &(usize, Spot, TreeConfig)| j.1.depth_bb * if j.2.post_draw_betting { 1.0 } else { 0.05 };
        w(b).partial_cmp(&w(a)).unwrap()
    });
    eprintln!("hu-probe: {} solves x {iters} iters on {threads} threads -> {out}", jobs.len());
    let file = std::sync::Mutex::new(
        std::fs::OpenOptions::new().create(true).append(true).open(&out).expect("open out"),
    );
    let t = std::time::Instant::now();
    let next = AtomicUsize::new(0);
    let run_one = |(gi, spot, cfg): &(usize, Spot, TreeConfig)| {
        let (slug, model) = (&models[*gi].0, &models[*gi].1);
        let (rf, sum) = if slug == "deuce" {
            export::export_spot_cfg(*spot, model, iters, cfg)
        } else {
            let game = game_by_slug(slug).expect("unknown game");
            variant_export::export_variant_spot_cfg(game.as_ref(), *spot, model, iters, cfg)
        };
        let line = serde_json::json!({
            "game": slug,
            "format": spot.format.slug(),
            "depth": spot.depth_bb as u32,
            "iters": iters,
            "tag": tag,
            "summary": sum,
            "sizes": rf.sizes,
            "class_weights": rf.class_weights,
            "rfi": rf.ranges.rfi,
            "bb_vs_open": rf.ranges.bb_3bet,
            "opener_vs_3bet": rf.ranges.opener_vs_3bet,
            "opener_vs_3bet_small": rf.ranges.opener_vs_3bet_small,
            "opener_vs_3bet_big": rf.ranges.opener_vs_3bet_big,
            "opener_vs_3bet_jam": rf.ranges.opener_vs_3bet_jam,
            "three_bet_ladder": cfg.sizes.three_bet_ladder(),
            "bb_vs_limp": rf.ranges.bb_vs_limp,
            "opener_vs_iso": rf.ranges.opener_vs_iso,
            "opener_vs_iso_big": rf.ranges.opener_vs_iso_big,
            "bb_vs_openjam": rf.ranges.bb_vs_openjam,
            "iso_ladder": cfg.sizes.iso_ladder(),
            "three_bet_to": cfg.sizes.three_bet_to,
            "four_bet_to": cfg.sizes.four_bet_to,
        });
        let mut f = file.lock().unwrap();
        writeln!(f, "{}", line).unwrap();
        f.flush().ok();
        eprintln!(
            "[{:>6.0}s] {slug} {} {}bb open {:.2} limp={} post={} jam={} isos={:?} 3b={:?} | EV {:+.4} expl {:.4}/{:.4} mbb | limp {:.3} jam {:.3} | {:.0}s",
            t.elapsed().as_secs_f64(),
            spot.format.slug(),
            spot.depth_bb as u32,
            cfg.sizes.open_to,
            cfg.allow_limp,
            cfg.post_draw_betting,
            sum.open_jam,
            cfg.sizes.iso_ladder(),
            cfg.sizes.three_bet_ladder(),
            sum.opener_ev_bb,
            sum.exploitability_mbb,
            sum.purified_exploitability_mbb,
            sum.limp_reach,
            sum.root.get("jam").copied().unwrap_or(0.0),
            sum.solve_secs
        );
    };
    std::thread::scope(|sc| {
        for _ in 0..threads.max(1) {
            sc.spawn(|| loop {
                let i = next.fetch_add(1, Ordering::SeqCst);
                if i >= jobs.len() {
                    break;
                }
                run_one(&jobs[i]);
            });
        }
    });
    eprintln!("hu-probe done in {:.0}s", t.elapsed().as_secs_f64());
}
