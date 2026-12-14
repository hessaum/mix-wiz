//! Game configuration: formats, stack depths, blinds/antes, and the bet-size
//! action abstraction. All amounts are in big blinds.

use serde::{Deserialize, Serialize};

/// Cash or tournament (the latter adds a big-blind ante as dead money).
#[derive(Clone, Copy, PartialEq, Eq, Debug, Hash, Serialize, Deserialize)]
pub enum Format {
    Cash,
    Mtt,
}

impl Format {
    pub fn slug(self) -> &'static str {
        match self {
            Format::Cash => "cash",
            Format::Mtt => "mtt",
        }
    }
}

/// Cash effective stack depths (bb).
pub const CASH_DEPTHS: [u32; 5] = [200, 150, 100, 50, 25];
/// MTT effective stack depths (bb).
pub const MTT_DEPTHS: [u32; 7] = [100, 75, 50, 40, 30, 20, 10];

pub const SMALL_BLIND: f64 = 0.5;
pub const BIG_BLIND: f64 = 1.0;
/// Big-blind ante size used in MTT trees.
pub const BB_ANTE: f64 = 1.5; // big-blind ante (dead money posted by the BB)

/// A single solve configuration: a two-player Opener(LP)-vs-BB spot at one depth.
#[derive(Clone, Copy, PartialEq, Debug, Serialize, Deserialize)]
pub struct Spot {
    pub format: Format,
    pub depth_bb: f64,
}

impl Spot {
    pub fn new(format: Format, depth_bb: u32) -> Spot {
        Spot {
            format,
            depth_bb: depth_bb as f64,
        }
    }

    /// Dead money already in the pot from folded players / antes (bb).
    /// The folded small blind always contributes 0.5; MTT adds the BB ante.
    pub fn dead_money(self) -> f64 {
        match self.format {
            Format::Cash => SMALL_BLIND,
            Format::Mtt => SMALL_BLIND + BB_ANTE,
        }
    }

    /// The big blind's mandatory posted amount (the live blind only; the ante is
    /// counted in `dead_money`).
    pub fn bb_post(self) -> f64 {
        BIG_BLIND
    }

    /// Whether this depth uses a real post-draw betting round (>=50bb) or the
    /// degraded check-down equity leaf (<=40bb), per ADR-0004.
    pub fn has_post_draw_betting(self) -> bool {
        self.depth_bb >= 50.0
    }

    /// All spots for a format, deepest first.
    pub fn all_for(format: Format) -> Vec<Spot> {
        let depths: &[u32] = match format {
            Format::Cash => &CASH_DEPTHS,
            Format::Mtt => &MTT_DEPTHS,
        };
        depths.iter().map(|&d| Spot::new(format, d)).collect()
    }
}

/// Pre-draw bet-size lattice (raise "to" amounts in bb). Capped to all-in by the
/// tree builder when they exceed the effective stack.
#[derive(Clone, Copy, Debug)]
pub struct BetSizes {
    pub open_to: f64,
    pub three_bet_to: f64,
    pub four_bet_to: f64,
    // 5-bet is always all-in (jam).
    /// Limp line (open-limp): BB's iso-raise "to" over a limp, and the opener's
    /// re-raise "to" facing that iso. Beyond that the ladder is all-in jams.
    pub iso_to: f64,
    pub iso_3bet_to: f64,
    /// Additional BB iso-raise sizes over a limp, as `(iso_to, iso_3bet_to)`
    /// pairs (`0.0` = absent). The production ("recommended") tree uses one
    /// extra, larger iso (`iso_big`, ~2x pot, or the jam at <=25bb); the second
    /// slot exists only for study controls (a 3-iso tree). See [`BetSizes::iso_ladder`].
    pub extra_isos: [(f64, f64); 2],
    /// Additional BB 3-bet sizes over the open, as `(three_bet_to, four_bet_to)`
    /// pairs (`0.0` = absent); a size at or above the effective stack (by
    /// convention `f64::INFINITY`) is the 3-bet jam (the opener then folds or
    /// calls). The production tree carries the richer BB 3-bet lattice of
    /// [`BetSizes::with_rich_three_bets`] (ADR-0020 3-bet robustness section);
    /// `BetSizes::for_spot` / the legacy tree have none. See
    /// [`BetSizes::three_bet_ladder`].
    pub extra_three_bets: [(f64, f64); 3],
    /// Post-draw bet sizes as fractions of the current pot ("full-hand" lattice).
    /// Each caps to all-in when it exceeds the stack; dupes collapse.
    pub post_draw_bet_fracs: [f64; 5],
    /// Post-draw raise sizes facing a bet, as multiples of the bet wager
    /// (raise "to" = base + mult × bet). Facing a sized raise is fold/call/jam.
    pub post_draw_raise_mults: [f64; 2],
}

/// Post-draw bet lattice shown in the full-hand trainer (fractions of pot).
pub const POST_DRAW_BET_FRACS: [f64; 5] = [0.25, 0.5, 0.75, 1.0, 1.5];
/// Post-draw raise multipliers (× the bet faced).
pub const POST_DRAW_RAISE_MULTS: [f64; 2] = [2.0, 3.0];

impl BetSizes {
    /// The v1 action abstraction. Sizes are standard 2-7 single-draw openings;
    /// short stacks naturally collapse to jams via all-in capping.
    pub fn for_spot(_spot: Spot) -> BetSizes {
        BetSizes {
            open_to: 2.5,
            three_bet_to: 8.5,
            four_bet_to: 19.0,
            iso_to: 4.5,        // BB raises a limp to ~pot
            iso_3bet_to: 13.0,  // opener re-raises the iso
            extra_isos: [(0.0, 0.0); 2],
            extra_three_bets: [(0.0, 0.0); 3],
            post_draw_bet_fracs: POST_DRAW_BET_FRACS,
            post_draw_raise_mults: POST_DRAW_RAISE_MULTS,
        }
    }

    /// The BB's iso-raise options over a limp, smallest first, as
    /// `(iso_to, iso_3bet_to)` pairs: the primary iso (`iso_to`) followed by the
    /// present `extra_isos`. Index 0 is exported as `iso`, index 1 as `iso_big`.
    pub fn iso_ladder(&self) -> Vec<(f64, f64)> {
        let mut v = vec![(self.iso_to, self.iso_3bet_to)];
        v.extend(self.extra_isos.iter().copied().filter(|&(t, _)| t > 0.0));
        v
    }

    /// Re-raise ladder scaled to the open (ADR-0020): 3-bet to 3.4x the open and
    /// 4-bet to 2.235x the 3-bet, rounded to 0.1bb. Reproduces the historical
    /// 8.5 / 19 at an open of 2.5.
    ///
    /// Finite extra 3-bets ([`BetSizes::extra_three_bets`]) are rescaled with
    /// the open too: their multiple of the old open (snapped to 0.05) times the
    /// new open, 0.1bb rounding, each with its 4-bet at [`FOUR_BET_MULT`]x; a
    /// 3-bet jam (infinite) stays the jam.
    pub fn with_scaled_ladder(mut self, open_to: f64) -> BetSizes {
        let old_open = self.open_to;
        for e in self.extra_three_bets.iter_mut() {
            if e.0 > 0.0 && e.0.is_finite() && old_open > 0.0 {
                let mult = round_to(e.0 / old_open, 0.05);
                e.0 = round_to(mult * open_to, 0.1);
                e.1 = round_to(FOUR_BET_MULT * e.0, 0.1);
            }
        }
        self.open_to = open_to;
        self.three_bet_to = round_to(THREE_BET_MULT * open_to, 0.1);
        self.four_bet_to = round_to(FOUR_BET_MULT * self.three_bet_to, 0.1);
        self
    }

    /// The production iso lattice over a limp (ADR-0020): a ~pot-sized iso and
    /// a ~2x-pot iso (the all-in at <=25bb), each with its own limper re-raise
    /// at ~2.9x the iso (rounded to 0.5bb). The limped pot is 2bb + dead money
    /// (cash 2.5, MTT 4.0 with the 1.5bb BB ante), so: cash 3.5 / 6.0 (re-raise
    /// 10.0 / 17.5), MTT 5.0 / 9.0 (re-raise 14.5 / 26.0); at <=25bb the big iso is
    /// the jam (no re-raise possible).
    pub fn with_two_isos(mut self, spot: Spot) -> BetSizes {
        let limped_pot = 2.0 * BIG_BLIND + spot.dead_money();
        let small = BIG_BLIND + limped_pot;
        let big = if spot.depth_bb <= OPEN_JAM_MAX_DEPTH {
            spot.depth_bb
        } else {
            BIG_BLIND + 2.0 * limped_pot
        };
        self.iso_to = small;
        self.iso_3bet_to = round_to(ISO_3BET_MULT * small, 0.5);
        self.extra_isos = [(big, round_to(ISO_3BET_MULT * big, 0.5)), (0.0, 0.0)];
        self
    }

    /// The BB's 3-bet options over the open as `(three_bet_to, four_bet_to)`
    /// pairs: the primary 3-bet (`three_bet_to`, exported as `3bet`) followed by
    /// the present `extra_three_bets`.
    pub fn three_bet_ladder(&self) -> Vec<(f64, f64)> {
        let mut v = vec![(self.three_bet_to, self.four_bet_to)];
        v.extend(self.extra_three_bets.iter().copied().filter(|&(t, _)| t > 0.0));
        v
    }

    /// Add a BB 3-bet size `(three_bet_to, four_bet_to)` in the first free
    /// `extra_three_bets` slot (no-op when both are taken).
    pub fn with_extra_three_bet(mut self, three_to: f64, four_to: f64) -> BetSizes {
        if let Some(slot) = self.extra_three_bets.iter_mut().find(|p| p.0 <= 0.0) {
            *slot = (three_to, four_to);
        }
        self
    }

    /// A second, smaller BB 3-bet at `mult` x the open (0.1bb rounding) with its
    /// own 4-bet at [`FOUR_BET_MULT`] x that 3-bet.
    pub fn with_scaled_extra_three_bet(self, mult: f64) -> BetSizes {
        let t = round_to(mult * self.open_to, 0.1);
        let f = round_to(FOUR_BET_MULT * t, 0.1);
        self.with_extra_three_bet(t, f)
    }

    /// The production BB 3-bet lattice (ADR-0020, "BB 3-bet lattice" section):
    /// the primary 3.4x 3-bet plus a small 3-bet at [`THREE_BET_SMALL_MULT`] x
    /// the open (4-bet 2.235x it) and the 3-bet jam, at every depth (the jam is
    /// dropped where the primary 3-bet is already all-in).
    pub fn with_rich_three_bets(self, spot: Spot) -> BetSizes {
        let mut s = self.with_scaled_extra_three_bet(THREE_BET_SMALL_MULT);
        if s.three_bet_to < spot.depth_bb - 1e-6 {
            s = s.with_extra_three_bet(f64::INFINITY, f64::INFINITY);
        }
        s
    }

    /// The first robustness lattice of the 3-bet study (`x3=2.5,jam40`): as
    /// [`BetSizes::with_rich_three_bets`] but the jam only in MTT at <=
    /// [`THREE_BET_JAM_MAX_DEPTH`]. Kept for reproducing the study.
    pub fn with_study_three_bets(self, spot: Spot) -> BetSizes {
        let mut s = self.with_scaled_extra_three_bet(THREE_BET_SMALL_MULT);
        if spot.format == Format::Mtt && spot.depth_bb <= THREE_BET_JAM_MAX_DEPTH && s.three_bet_to < spot.depth_bb - 1e-6 {
            s = s.with_extra_three_bet(f64::INFINITY, f64::INFINITY);
        }
        s
    }

    /// Replace the big iso (`iso_to[1]`) by `big`, with its own limper re-raise
    /// at ~2.9x (rounded to 0.5bb). Used for the per-spot big iso
    /// ([`recommended_big_iso_for`]).
    pub fn with_big_iso(mut self, big: f64) -> BetSizes {
        self.extra_isos[0] = (big, round_to(ISO_3BET_MULT * big, 0.5));
        self
    }
}

/// 3-bet "to" as a multiple of the open (8.5 / 2.5).
pub const THREE_BET_MULT: f64 = 3.4;
/// 4-bet "to" as a multiple of the 3-bet (~19 / 8.5).
pub const FOUR_BET_MULT: f64 = 2.235;
/// Small extra 3-bet "to" as a multiple of the open (3-bet study lattice).
pub const THREE_BET_SMALL_MULT: f64 = 2.5;
/// Deepest MTT stack (bb) at which the first study lattice (`x3=rich40`)
/// added a BB 3-bet jam (production: the jam at every depth).
pub const THREE_BET_JAM_MAX_DEPTH: f64 = 40.0;
/// Limper's re-raise "to" as a multiple of the BB's iso (13 / 4.5).
pub const ISO_3BET_MULT: f64 = 2.9;
/// Deepest stack (bb) at which the opener is offered an open-jam, and the BB's
/// big iso over a limp is the jam (shove-or-fold depths).
pub const OPEN_JAM_MAX_DEPTH: f64 = 25.0;

fn round_to(x: f64, step: f64) -> f64 {
    ((x / step).round() * step * 1e6).round() / 1e6
}

/// Which HU single-draw tree shape to build. `Legacy` reproduces the pre-study
/// behaviour bit-for-bit (open 2.5 everywhere, limp + post-draw betting only at
/// >=50bb, no open-jam). `Recommended` is the limp / open-size study's shape
/// (see [`TreeConfig::recommended`]).
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
pub enum TreeProfile {
    Legacy,
    Recommended,
}

impl TreeProfile {
    /// Profile selected by the `DEUCE_HU_TREE` environment variable
    /// (`legacy` | `recommended`). Defaults to [`TreeProfile::Recommended`], the
    /// production tree since ADR-0020; `DEUCE_HU_TREE=legacy` rebuilds the
    /// pre-study shape (with the MTT ante-refund fix unless
    /// `DEUCE_HU_ANTE_COMPAT=1`).
    pub fn from_env() -> TreeProfile {
        match std::env::var("DEUCE_HU_TREE").ok().as_deref() {
            Some("legacy") => TreeProfile::Legacy,
            _ => TreeProfile::Recommended,
        }
    }
}

/// Full shape of one HU single-draw tree: the bet-size lattice plus the
/// structural switches that used to be hard-wired depth gates.
#[derive(Clone, Copy, Debug)]
pub struct TreeConfig {
    pub sizes: BetSizes,
    /// A real post-draw betting round (else: the check-down equity leaf).
    pub post_draw_betting: bool,
    /// Offer the opener an open-limp (complete to 1bb) at the root.
    pub allow_limp: bool,
    /// Offer the opener an open-jam (all-in) at the root next to the sized open.
    /// Only added when `eff > open_to` (otherwise the open already is all-in).
    pub open_jam: bool,
    /// Reproduce the pre-fix raise-war fold terminals that refunded the BB its
    /// MTT ante (non-constant-sum; see `tree_build::war_fold_nets`). `false` in
    /// every profile; set it only to regenerate pre-fix MTT outputs bit-for-bit
    /// (env `DEUCE_HU_ANTE_COMPAT=1`). Cash has no ante and is unaffected.
    pub ante_refund_compat: bool,
}

fn ante_compat_from_env() -> bool {
    matches!(std::env::var("DEUCE_HU_ANTE_COMPAT").ok().as_deref(), Some("1") | Some("on"))
}

impl TreeConfig {
    /// The pre-study tree: open 2.5, limp + post-draw betting gated to >=50bb
    /// (ADR-0004 / ADR-0019), no open-jam.
    pub fn legacy(spot: Spot) -> TreeConfig {
        let deep = spot.depth_bb >= 50.0;
        TreeConfig {
            sizes: BetSizes::for_spot(spot),
            post_draw_betting: deep,
            allow_limp: deep,
            open_jam: false,
            ante_refund_compat: ante_compat_from_env(),
        }
    }

    /// Shape recommended by the HU limp / open-size study: post-draw betting at
    /// every depth (so a limped pot has a street to play and the check-down leaf
    /// cannot reward trap-limping), limp offered everywhere, the per-depth
    /// late-position open size from [`recommended_open_to`], and an open-jam at
    /// <=25bb (shove-or-fold depths).
    pub fn recommended(spot: Spot) -> TreeConfig {
        TreeConfig::recommended_for("deuce", spot)
    }

    /// [`TreeConfig::recommended`] with the game-specific open size
    /// ([`recommended_open_to_for`]); `game` is the `Game::slug()`.
    pub fn recommended_for(game: &str, spot: Spot) -> TreeConfig {
        TreeConfig {
            sizes: recommended_sizes_for(game, spot),
            post_draw_betting: true,
            allow_limp: recommended_limp_for(game, spot),
            open_jam: spot.depth_bb <= OPEN_JAM_MAX_DEPTH,
            ante_refund_compat: false,
        }
    }

    /// The recommended tree at `spot` with a different open size (the re-raise
    /// ladder, including the extra BB 3-bets, rebuilt for it). Used by the
    /// open-size sweep.
    pub fn recommended_with_open(game: &str, spot: Spot, open_to: f64) -> TreeConfig {
        let mut c = TreeConfig::recommended_for(game, spot);
        c.sizes = recommended_sizes_with_open(game, spot, open_to);
        c
    }

    pub fn for_profile(spot: Spot, profile: TreeProfile) -> TreeConfig {
        match profile {
            TreeProfile::Legacy => TreeConfig::legacy(spot),
            TreeProfile::Recommended => TreeConfig::recommended(spot),
        }
    }

    /// The default configuration (profile from `DEUCE_HU_TREE`: recommended
    /// unless it is `legacy`).
    /// 2-7 sizes; use [`TreeConfig::for_game_spot`] when the game is known.
    pub fn for_spot(spot: Spot) -> TreeConfig {
        TreeConfig::for_profile(spot, TreeProfile::from_env())
    }

    /// The default configuration for `game` (its `Game::slug()`): as
    /// [`TreeConfig::for_spot`] but with the game-specific recommended open size.
    pub fn for_game_spot(game: &str, spot: Spot) -> TreeConfig {
        match TreeProfile::from_env() {
            TreeProfile::Legacy => TreeConfig::legacy(spot),
            TreeProfile::Recommended => TreeConfig::recommended_for(game, spot),
        }
    }

    pub fn with_open_to(mut self, open_to: f64) -> TreeConfig {
        self.sizes.open_to = open_to;
        self
    }
}

/// The full production pre-draw lattice for `game` at `spot` (ADR-0020): the
/// swept open size ([`recommended_open_to_for`]), the re-raise ladder scaled to
/// it ([`BetSizes::with_scaled_ladder`]) and the two-size iso lattice over a limp
/// ([`BetSizes::with_two_isos`]). Single source of truth for the HU range,
/// full-hand and real-card exporters.
pub fn recommended_sizes_for(game: &str, spot: Spot) -> BetSizes {
    recommended_sizes_with_open(game, spot, recommended_open_to_for(game, spot))
}

/// [`recommended_sizes_for`] at an explicit open size: the 3-bet / 4-bet
/// ladder scaled to `open_to`, the BB's 3-bet lattice over it
/// ([`BetSizes::with_rich_three_bets`]: 3.4x plus a 2.5x 3-bet and the 3-bet
/// jam) and the per-spot iso lattice over a limp.
pub fn recommended_sizes_with_open(game: &str, spot: Spot, open_to: f64) -> BetSizes {
    let s = BetSizes::for_spot(spot)
        .with_scaled_ladder(open_to)
        .with_rich_three_bets(spot)
        .with_two_isos(spot);
    match recommended_big_iso_for(game, spot) {
        Some(big) => s.with_big_iso(big),
        None => s,
    }
}

/// Per-spot override of the BB's big iso over a limp (ADR-0020), else `None`
/// (the ~2x-pot default of [`BetSizes::with_two_isos`]).
///
/// The big iso is the BB's choice, so each spot ships the two-size lattice that
/// is better for the BB: at every MTT spot above 25bb the default {5, 9} was
/// re-solved as {5, 14} (14bb ~ 3.25x the 4bb limped pot) at the shipped open,
/// 60k iterations, and {5, 14} replaces it where the BB gains more than
/// tol = max(1 mbb, 2 x max(raw, purified) exploitability of the two solves).
/// Evidence: `limp/isofix/iso_pick.md` (BB gain with {5, 14}: deuce MTT 100 / 75
/// / 30 +3.9 / +6.0 / +9.1 mbb, badeucy MTT 40 / 30 +5.7 / +7.0, badacey MTT
/// 40 / 30 +8.1 / +13.8; still +3.3 / +2.1 at the re-checked opens of deuce /
/// badacey MTT 30; elsewhere {5, 9} is as good or better for the BB, by up to
/// 13 mbb). Cash keeps {3.5, 6.0} (not re-tested): its limp is unused (0%).
pub fn recommended_big_iso_for(game: &str, spot: Spot) -> Option<f64> {
    if spot.format != Format::Mtt || spot.depth_bb <= OPEN_JAM_MAX_DEPTH {
        return None;
    }
    let d = spot.depth_bb.round() as u32;
    let big14: &[u32] = match game {
        "deuce" => &[100, 75, 30],
        "badeucy" => &[40, 30],
        "badacey" => &[40, 30],
        _ => &[],
    };
    big14.contains(&d).then_some(14.0)
}

/// Whether the production tree offers the open-limp for `game` at `spot`
/// (ADR-0020). The limp is offered everywhere it is viable, including where the
/// solver leaves it at ~0%. The one exception is Archie MTT 10bb: there the
/// 76% limp (nut class 100%) vanishes completely (0%) once the BB may also iso
/// to 3.5bb, and its +3.5 mbb value equals the BB's gain from that iso, so the
/// limp fails the "no trap-limp from an abstraction artifact" test and is not
/// offered (the limp-off size sweep also picks 3.5).
pub fn recommended_limp_for(game: &str, spot: Spot) -> bool {
    !(game == "archie" && spot.format == Format::Mtt && spot.depth_bb <= 10.0)
}

/// Recommended HU (late-position opener) open size for 2-7, in bb.
pub fn recommended_open_to(spot: Spot) -> f64 {
    recommended_open_to_for("deuce", spot)
}

/// Recommended HU (late-position opener) open size for `game` at `spot`, in bb.
///
/// From the ADR-0020 sweep under the production BB 3-bet lattice (the "BB
/// 3-bet lattice" section: 3-bet 3.4x the open plus a 2.5x 3-bet and the
/// 3-bet jam, [`BetSizes::with_rich_three_bets`]): 60k-iteration CFR+ solves of
/// the production tree (limp + post-draw betting everywhere, per-spot iso
/// lattice, open-jam at <=25bb) for every game x depth at opens {2.0, 2.2,
/// 2.3, 2.5, 2.75, 3.0, 3.5, 4.0, 4.5, 5.0} (cash, MTT 20/10) and up to 7.0
/// (MTT 100-30), extended by +0.5 while the largest size was best. Rule (user
/// decision): take the best size inside the late-position band (cash 200-50:
/// 2.0-2.3; cash 25: 2.0; MTT 100-40: 2.2-2.3; MTT 30: 2.0-2.2; MTT 20/10:
/// 2.0 + open-jam) when its EV is within tol = max(1 mbb, 2 x max(raw,
/// purified) exploitability) of the best size, else the solver's best size.
/// The earlier single-3-bet table moved at 24 of 72 spots (e.g. A-5 MTT 50
/// 6.5 -> 4.0: the 6.5 open only paid against a BB limited to one 3-bet size).
/// Full EV tables: `docs/ADR/0020-*.md`, `limp/final/hu_3bet_robust.txt`.
/// Depths outside the production lattice snap to the nearest swept depth of
/// the same format.
pub fn recommended_open_to_for(game: &str, spot: Spot) -> f64 {
    // [cash 200, 150, 100, 50, 25], [MTT 100, 75, 50, 40, 30, 20, 10]
    let (cash, mtt): ([f64; 5], [f64; 7]) = match game {
        "deuce" => ([3.00, 3.00, 3.00, 3.00, 2.75], [5.00, 5.50, 5.00, 5.00, 4.00, 2.00, 2.00]),
        "a5" => ([2.75, 2.75, 2.75, 2.75, 2.75], [4.00, 4.00, 4.00, 4.00, 4.00, 3.50, 2.00]),
        "high" => ([2.00, 2.00, 2.00, 2.00, 2.00], [2.30, 2.50, 2.50, 2.30, 2.50, 2.50, 2.50]),
        "badeucy" => ([4.00, 4.00, 3.50, 4.00, 3.50], [6.50, 6.50, 6.50, 4.50, 6.00, 2.00, 2.00]),
        "badacey" => ([4.00, 4.00, 4.00, 3.50, 3.50], [6.00, 4.50, 6.00, 4.50, 7.00, 2.00, 2.00]),
        "archie" => ([2.20, 2.20, 2.20, 2.20, 2.00], [3.50, 3.50, 3.50, 3.50, 3.50, 3.50, 3.50]),
        _ => ([2.5; 5], [2.5; 7]),
    };
    let pick = |depths: &[u32], sizes: &[f64]| -> f64 {
        let i = (0..depths.len())
            .min_by(|&a, &b| {
                let da = (depths[a] as f64 - spot.depth_bb).abs();
                let db = (depths[b] as f64 - spot.depth_bb).abs();
                da.partial_cmp(&db).unwrap()
            })
            .unwrap();
        sizes[i]
    };
    match spot.format {
        Format::Cash => pick(&CASH_DEPTHS, &cash),
        Format::Mtt => pick(&MTT_DEPTHS, &mtt),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dead_money_accounts_for_antes() {
        assert_eq!(Spot::new(Format::Cash, 100).dead_money(), 0.5);
        assert_eq!(Spot::new(Format::Mtt, 100).dead_money(), 2.0); // SB 0.5 + 1.5bb BB ante
    }

    #[test]
    fn post_draw_betting_depth_gate() {
        assert!(Spot::new(Format::Cash, 100).has_post_draw_betting());
        assert!(Spot::new(Format::Cash, 50).has_post_draw_betting());
        assert!(!Spot::new(Format::Cash, 25).has_post_draw_betting());
        assert!(!Spot::new(Format::Mtt, 30).has_post_draw_betting());
    }

    #[test]
    fn spot_lists() {
        assert_eq!(Spot::all_for(Format::Cash).len(), 5);
        assert_eq!(Spot::all_for(Format::Mtt).len(), 7);
    }

    #[test]
    fn recommended_open_sizes_per_game() {
        // spot checks of the swept table (ADR-0020)
        assert_eq!(recommended_open_to_for("deuce", Spot::new(Format::Cash, 100)), 3.0);
        assert_eq!(recommended_open_to_for("high", Spot::new(Format::Cash, 100)), 2.0);
        assert_eq!(recommended_open_to_for("high", Spot::new(Format::Mtt, 40)), 2.3);
        assert_eq!(recommended_open_to_for("deuce", Spot::new(Format::Mtt, 10)), 2.0);
        assert_eq!(recommended_open_to_for("a5", Spot::new(Format::Mtt, 50)), 4.0);
        assert_eq!(recommended_open_to_for("deuce", Spot::new(Format::Mtt, 20)), 2.0);
        for spot in Spot::all_for(Format::Cash).into_iter().chain(Spot::all_for(Format::Mtt)) {
            for g in ["deuce", "a5", "high", "badeucy", "badacey", "archie"] {
                let o = recommended_open_to_for(g, spot);
                assert!((2.0..=7.0).contains(&o), "{g} {:?}", spot);
                let c = TreeConfig::recommended_for(g, spot);
                assert_eq!(c.sizes.open_to, o);
                assert!((c.sizes.three_bet_to - 3.4 * o).abs() < 0.051);
            }
        }
        // per-spot big iso: {5, 14} where it is better for the BB, else {5, 9};
        // cash and <=25bb keep the formula lattice
        let ladder = |g: &str, f: Format, d: u32| recommended_sizes_for(g, Spot::new(f, d)).iso_ladder();
        assert_eq!(ladder("deuce", Format::Mtt, 75), vec![(5.0, 14.5), (14.0, 40.5)]);
        assert_eq!(ladder("badacey", Format::Mtt, 30), vec![(5.0, 14.5), (14.0, 40.5)]);
        assert_eq!(ladder("deuce", Format::Mtt, 50), vec![(5.0, 14.5), (9.0, 26.0)]);
        assert_eq!(ladder("a5", Format::Mtt, 100), vec![(5.0, 14.5), (9.0, 26.0)]);
        assert_eq!(ladder("deuce", Format::Mtt, 20), vec![(5.0, 14.5), (20.0, 58.0)]);
        assert_eq!(ladder("deuce", Format::Cash, 100), vec![(3.5, 10.0), (6.0, 17.5)]);
        // unknown game keeps 2.5; off-lattice depth snaps to the nearest
        assert_eq!(recommended_open_to_for("badugi", Spot::new(Format::Cash, 100)), 2.5);
        assert_eq!(
            recommended_open_to_for("deuce", Spot::new(Format::Mtt, 12)),
            recommended_open_to_for("deuce", Spot::new(Format::Mtt, 10))
        );
    }
}
