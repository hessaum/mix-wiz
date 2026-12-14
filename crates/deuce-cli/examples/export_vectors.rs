//! Golden vectors for the web app's verification gates (SPEC §7.2, D11, D12).
//!
//! Emits one deterministic JSON document on stdout, consumed by
//! `web/scripts/verify-{bin,td,eval}.ts`:
//!
//! - `games.<slug>`: 5,000 random 5-card hands per single-draw game with the colex index (the `.bin`
//!   index), the HU pre/post bucket (`Game::pre_bucket` / `post_bucket` of the same `Game` impls that the
//!   HU, real-card and multiway exporters use), every evaluator output and the blocker tier
//!   (`deuce_humc::BlkKind::of_slug(slug).tier(hand)`). deuce and a5 also carry the Triple Draw bucketing
//!   (`td_pre` = display class of the TD pre bucket, `td_post`), taken from the `Game` impls `solve-td` uses.
//! - `edge`: every 5-distinct-rank set in a flush and a non-flush suit pattern (2,574 hands: all straights,
//!   wheels, flushes and straight flushes) plus 1,000 random paired hands, with every evaluator output.
//! - `badugi4`: 5,000 random 4-card hands with the 4-card badugi evaluator and the TD Badugi buckets.
//! - `showdowns.<slug>`: 2,000 random 2-player and 2,000 random 3-player showdowns with `Game::award` shares
//!   (single winner with tie splitting, Badeucy / Badacey half-pot split, Archie 66 qualifiers).
//!
//! Run (from the repository root):
//!   ~/.cargo/bin/cargo run --release -p deuce-cli --example export_vectors > web/scripts/fixtures/rust_vectors.json
//! (needs `deuce-humc` as a dev-dependency of deuce-cli for `BlkKind`).
//!
//! Hands are encoded as card ids `(rank − 2)·4 + suit` (c,d,h,s = 0..3), the encoding of `deuce_eval::Card`.

use deuce_eval::{
    a5_low_strength, archie_high_qualifies, archie_low_qualifies, badugi_size, badugi_strength,
    deuce_low_strength, high_strength, Card,
};
use deuce_game::games::badugi::badugi4;
use deuce_game::{Archie, Badugi, FiveHigh, FiveLow, Game, SevenLow, SplitDraw};
use deuce_humc::BlkKind;
use serde_json::{json, Map, Value};

const SEED: u64 = 0x2760_DE05;
const HANDS_PER_GAME: usize = 5_000;
const SHOWDOWNS: usize = 2_000;
const GAMES: [&str; 6] = ["deuce", "a5", "high", "badeucy", "badacey", "archie"];

/// SplitMix64: tiny, deterministic, dependency-free.
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    fn below(&mut self, n: u64) -> u64 {
        // rejection sampling: unbiased
        let zone = u64::MAX - (u64::MAX % n);
        loop {
            let x = self.next();
            if x < zone {
                return x % n;
            }
        }
    }
    /// `n` distinct card ids (partial Fisher-Yates over the 52-card deck).
    fn cards(&mut self, n: usize) -> Vec<u8> {
        let mut deck: Vec<u8> = (0..52).collect();
        for i in 0..n {
            let j = i + self.below((52 - i) as u64) as usize;
            deck.swap(i, j);
        }
        deck[..n].to_vec()
    }
}

fn seed_of(tag: &str) -> u64 {
    // FNV-1a of the tag, mixed with the global seed, so every block has its own stream.
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in tag.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    h ^ SEED
}

fn binom(n: u64, k: u64) -> u64 {
    if k > n {
        return 0;
    }
    let mut r = 1u64;
    for i in 0..k {
        r = r * (n - i) / (i + 1);
    }
    r
}

/// Colex index of a 5-card set: sort ids a0 < … < a4, idx = Σ C(a_i, i+1) (the `.bin` index, SPEC §0.3).
fn colex5(ids: &[u8]) -> u64 {
    let mut s = ids.to_vec();
    s.sort_unstable();
    s.iter().enumerate().map(|(i, &a)| binom(a as u64, i as u64 + 1)).sum()
}

fn hand5(ids: &[u8]) -> [Card; 5] {
    [
        Card::from_index(ids[0]),
        Card::from_index(ids[1]),
        Card::from_index(ids[2]),
        Card::from_index(ids[3]),
        Card::from_index(ids[4]),
    ]
}

fn game_of(slug: &str) -> Box<dyn Game> {
    match slug {
        "deuce" => Box::new(SevenLow),
        "a5" => Box::new(FiveLow),
        "high" => Box::new(FiveHigh),
        "badeucy" => Box::new(SplitDraw::badeucy()),
        "badacey" => Box::new(SplitDraw::badacey()),
        "archie" => Box::new(Archie),
        other => panic!("unknown game {other}"),
    }
}

/// The `Game` impls `deuce solve-td` uses for Triple Draw (crates/deuce-cli/src/main.rs `solve_td`).
fn td_game_of(slug: &str) -> Option<Box<dyn Game>> {
    match slug {
        "deuce" => Some(Box::new(SevenLow)),
        "a5" => Some(Box::new(FiveLow)),
        _ => None,
    }
}

/// Evaluator columns for a list of hands.
fn eval_columns(hands: &[Vec<u8>], out: &mut Map<String, Value>) {
    let mut deuce = Vec::new();
    let mut a5 = Vec::new();
    let mut high = Vec::new();
    let mut bad = Vec::new();
    let mut bad_size = Vec::new();
    let mut lo_q = Vec::new();
    let mut hi_q = Vec::new();
    for ids in hands {
        let h = hand5(ids);
        deuce.push(deuce_low_strength(h));
        a5.push(a5_low_strength(h));
        high.push(high_strength(h));
        bad.push(badugi_strength(h));
        bad_size.push(badugi_size(h) as u32);
        lo_q.push(archie_low_qualifies(h) as u8);
        hi_q.push(archie_high_qualifies(h) as u8);
    }
    out.insert("deuce_low_strength".into(), json!(deuce));
    out.insert("a5_low_strength".into(), json!(a5));
    out.insert("high_strength".into(), json!(high));
    out.insert("badugi_strength".into(), json!(bad));
    out.insert("badugi_size".into(), json!(bad_size));
    out.insert("archie_low_qualifies".into(), json!(lo_q));
    out.insert("archie_high_qualifies".into(), json!(hi_q));
}

fn game_block(slug: &str) -> Value {
    let game = game_of(slug);
    let td = td_game_of(slug);
    let blk = BlkKind::of_slug(slug);
    let mut rng = Rng(seed_of(&format!("hands:{slug}")));
    let hands: Vec<Vec<u8>> = (0..HANDS_PER_GAME).map(|_| rng.cards(5)).collect();
    let mut colex = Vec::new();
    let mut pre = Vec::new();
    let mut post = Vec::new();
    let mut blk_tier = Vec::new();
    let mut td_pre = Vec::new();
    let mut td_post = Vec::new();
    for ids in &hands {
        let h = hand5(ids);
        colex.push(colex5(ids));
        pre.push(game.pre_bucket(h) as u32);
        post.push(game.post_bucket(h) as u32);
        blk_tier.push(blk.tier(h) as u32);
        if let Some(g) = &td {
            td_pre.push(g.pre_to_display(g.pre_bucket(h)) as u32);
            td_post.push(g.post_bucket(h) as u32);
        }
    }
    let mut m = Map::new();
    m.insert("num_pre".into(), json!(game.num_pre()));
    m.insert("num_post".into(), json!(game.num_post()));
    m.insert(
        "pre_to_display".into(),
        json!((0..game.num_pre()).map(|p| game.pre_to_display(p)).collect::<Vec<_>>()),
    );
    m.insert(
        "display_classes".into(),
        json!(game.display_classes().into_iter().map(|(s, _)| s).collect::<Vec<_>>()),
    );
    m.insert("colex".into(), json!(colex));
    m.insert("pre_bucket".into(), json!(pre));
    m.insert("post_bucket".into(), json!(post));
    m.insert("blk_tier".into(), json!(blk_tier));
    if td.is_some() {
        m.insert("td_pre_display".into(), json!(td_pre));
        m.insert("td_post_bucket".into(), json!(td_post));
    }
    eval_columns(&hands, &mut m);
    Value::Object(m)
}

fn edge_block() -> Value {
    let mut hands: Vec<Vec<u8>> = Vec::new();
    // every set of 5 distinct ranks, as a flush (all clubs) and a non-flush (c,d,h,s,c)
    for a in 0..13u8 {
        for b in (a + 1)..13 {
            for c in (b + 1)..13 {
                for d in (c + 1)..13 {
                    for e in (d + 1)..13 {
                        let r = [a, b, c, d, e];
                        hands.push(r.iter().map(|&x| x * 4).collect());
                        hands.push(r.iter().enumerate().map(|(i, &x)| x * 4 + (i % 4) as u8).collect());
                    }
                }
            }
        }
    }
    // random paired hands (pairs, two pair, trips, boats, quads)
    let mut rng = Rng(seed_of("edge:paired"));
    while hands.len() < 2 * 1287 + 1_000 {
        let ids = rng.cards(5);
        let mut ranks: Vec<u8> = ids.iter().map(|c| c / 4).collect();
        ranks.sort_unstable();
        ranks.dedup();
        if ranks.len() < 5 {
            hands.push(ids);
        }
    }
    let mut m = Map::new();
    m.insert("cards".into(), json!(hands));
    eval_columns(&hands, &mut m);
    Value::Object(m)
}

fn badugi4_block() -> Value {
    let mut rng = Rng(seed_of("badugi4"));
    let td = Badugi;
    let mut cards = Vec::new();
    let mut strength = Vec::new();
    let mut size = Vec::new();
    let mut high = Vec::new();
    let mut td_pre = Vec::new();
    let mut td_post = Vec::new();
    for _ in 0..HANDS_PER_GAME {
        // 4 hand cards plus a 5th filler card (the 5-card Game impl reads only the first four)
        let ids = rng.cards(5);
        let h4 = [
            Card::from_index(ids[0]),
            Card::from_index(ids[1]),
            Card::from_index(ids[2]),
            Card::from_index(ids[3]),
        ];
        let (s, n, hi) = badugi4(h4);
        cards.push(ids[..4].to_vec());
        strength.push(s);
        size.push(n as u32);
        high.push(hi as u32);
        td_pre.push(td.pre_to_display(td.pre_bucket(hand5(&ids))) as u32);
        td_post.push(td.post_bucket(hand5(&ids)) as u32);
    }
    json!({
        "cards": cards,
        "strength": strength,
        "size": size,
        "high": high,
        "td_pre_display": td_pre,
        "td_post_bucket": td_post,
    })
}

fn showdown_block(slug: &str) -> Value {
    let game = game_of(slug);
    let mut out = Map::new();
    for players in [2usize, 3] {
        let mut rng = Rng(seed_of(&format!("showdown:{slug}:{players}")));
        let mut deals = Vec::new();
        let mut shares = Vec::new();
        for _ in 0..SHOWDOWNS {
            let ids = rng.cards(5 * players);
            let finals: Vec<[Card; 5]> = (0..players).map(|p| hand5(&ids[5 * p..5 * p + 5])).collect();
            let award = game.award(&finals);
            deals.push((0..players).map(|p| ids[5 * p..5 * p + 5].to_vec()).collect::<Vec<_>>());
            shares.push(award);
        }
        out.insert(format!("p{players}"), json!({ "hands": deals, "shares": shares }));
    }
    Value::Object(out)
}

fn main() {
    let mut games = Map::new();
    let mut showdowns = Map::new();
    for slug in GAMES {
        games.insert(slug.into(), game_block(slug));
        showdowns.insert(slug.into(), showdown_block(slug));
    }
    let doc = json!({
        "format": 1,
        "seed": SEED,
        "generator": "crates/deuce-cli/examples/export_vectors.rs",
        "card_encoding": "(rank-2)*4+suit, suits c,d,h,s = 0..3; colex = sum C(a_i, i+1) over sorted ids",
        "games": games,
        "edge": edge_block(),
        "badugi4": badugi4_block(),
        "showdowns": showdowns,
    });
    println!("{}", serde_json::to_string(&doc).expect("serialize"));
}
