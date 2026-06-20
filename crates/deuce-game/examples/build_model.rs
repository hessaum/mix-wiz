//! Build and cache the stack-independent card model (one-time precompute).
//! Run with: `cargo run -p deuce-game --release --example build_model`

fn main() {
    let path = std::env::args()
        .nth(1)
        .unwrap_or_else(|| "ranges/card_model.json".to_string());
    let t = std::time::Instant::now();
    let m = deuce_game::CardModel::build();
    eprintln!("built CardModel in {:.1}s", t.elapsed().as_secs_f64());
    m.save(&path).expect("save card model");
    let bytes = std::fs::metadata(&path).map(|md| md.len()).unwrap_or(0);
    eprintln!("saved {path} ({bytes} bytes)");
}
