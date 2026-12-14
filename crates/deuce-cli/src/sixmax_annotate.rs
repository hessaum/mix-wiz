//! `deuce sixmax-annotate file=PATH [file=PATH ...]` — locate the reach-pruned
//! continuations of an EXISTING multiway export without re-solving (ADR-0021).
//!
//! The export walk (`enumerate_pruned`) drops children whose line reach is below a
//! threshold, so in older files a low-reach blind-vs-blind call looks exactly like a
//! hand-ending terminal (its `to` child is simply absent). This command rebuilds the
//! production tree config from the file (`format`, `seats`, `depth_bb`,
//! `limp.sb_complete`), replays the same walk with a reach mix that follows exactly
//! the exported children, CHECKS that the walk reproduces the file's node set and
//! every node's actions (kind, size, child), and prints one JSON line per file:
//! `{"file":..,"ok":true,"nodes":N,"pruned":[[history, action_index], ...]}`.
//! It never writes anything; the caller applies the flags (`pruned: true`).

use deuce_sixmax::{enumerate_pruned, production_config};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

fn check(path: &str) -> Result<Value, String> {
    let txt = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    let j: Value = serde_json::from_str(&txt).map_err(|e| e.to_string())?;
    let format = crate::parse_format(j["format"].as_str().ok_or("no format")?);
    let seats = j["seats"].as_u64().ok_or("no seats")? as usize;
    let depth = j["depth_bb"].as_u64().ok_or("no depth_bb")? as u32;
    let sb_complete = j["limp"]["sb_complete"].as_bool().unwrap_or(false);
    let cfg = production_config(format, seats, depth, sb_complete);
    let bvb = j["limp"]["post_draw_bvb"].as_bool().unwrap_or(false);
    if bvb != cfg.post_draw_bvb {
        return Err(format!("post_draw_bvb {bvb} != config {}", cfg.post_draw_bvb));
    }
    let tree = j["tree"].as_object().ok_or("no tree")?;
    // per exported node: the child ids of its actions, in order
    let kids: BTreeMap<String, Vec<String>> = tree
        .iter()
        .map(|(h, n)| {
            let v = n["actions"]
                .as_array()
                .map(|a| a.iter().map(|x| x["to"].as_str().unwrap_or("").to_string()).collect())
                .unwrap_or_default();
            (h.clone(), v)
        })
        .collect();
    // follow exactly the exported children (reach 1 if the child is in the file, else 0)
    let mix = |history: u128, _post: bool, na: usize| -> Vec<f64> {
        let mut m = vec![0.0; na];
        if let Some(k) = kids.get(&history.to_string()) {
            for (i, to) in k.iter().enumerate().take(na) {
                if tree.contains_key(to) {
                    m[i] = 1.0;
                }
            }
        }
        m
    };
    let nodes = enumerate_pruned(&cfg, 0.5, 0.5, &mix);
    let mut seen = BTreeSet::new();
    let mut pruned = Vec::new();
    for n in &nodes {
        let h = n.history.to_string();
        let jn = tree.get(&h).ok_or_else(|| format!("walk emits node {h} not in file"))?;
        let ja = jn["actions"].as_array().ok_or("node without actions")?;
        if ja.len() != n.actions.len() {
            return Err(format!("node {h}: {} actions in file, {} in walk", ja.len(), n.actions.len()));
        }
        for (i, (a, x)) in n.actions.iter().zip(ja).enumerate() {
            let size = x["size_bb"].as_f64().unwrap_or(f64::NAN);
            if x["kind"].as_str() != Some(a.kind.as_str())
                || x["to"].as_str() != Some(a.child.to_string().as_str())
                || (size - a.size_bb).abs() > 1e-3
            {
                return Err(format!("node {h} action {i}: file {x} vs walk {} {} {}", a.kind, a.size_bb, a.child));
            }
            if a.pruned {
                pruned.push(json!([h, i]));
            }
        }
        if !seen.insert(h.clone()) {
            return Err(format!("node {h} emitted twice"));
        }
    }
    if seen.len() != tree.len() {
        return Err(format!("file has {} nodes, walk reproduces {}", tree.len(), seen.len()));
    }
    Ok(json!({"file": path, "ok": true, "nodes": seen.len(), "pruned": pruned}))
}

pub fn run(args: &[String]) {
    let mut bad = 0;
    for a in args.iter().skip(1) {
        let Some(path) = a.strip_prefix("file=") else { continue };
        match check(path) {
            Ok(v) => println!("{v}"),
            Err(e) => {
                bad += 1;
                println!("{}", json!({"file": path, "ok": false, "error": e}));
            }
        }
    }
    if bad > 0 {
        std::process::exit(1);
    }
}
