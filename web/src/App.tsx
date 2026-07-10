import { useEffect, useMemo, useState } from "react";
import { RangeChart } from "./components/RangeChart";
import { RangeStrip } from "./components/RangeStrip";
import { HandLookup } from "./components/HandLookup";
import { Quiz } from "./components/Quiz";
import { FullHandWalker } from "./components/FullHandWalker";
import { DrawStrategy } from "./components/DrawStrategy";
import { EquityPanel } from "./components/EquityPanel";
import { SixMaxView } from "./components/SixMaxView";
import { HumcView } from "./components/HumcView";
import { TripleDrawView } from "./components/TripleDrawView";
import { TripleDrawTrainer } from "./components/TripleDrawTrainer";
import {
  availableVariants,
  loadEquityResearch,
  loadManifest,
  loadSixMax,
  loadSixMaxManifest,
  loadHumc,
  loadHumcManifest,
  parseHumcSpot,
  loadTd,
  loadTdWalk,
  loadTdManifest,
  type TdSummary,
  type TdManifest,
  loadSpot,
  loadFullHand,
  type FullHandFile,
  parseMpSpot,
  MP_GAME_LABEL,
  HU_BET_SIZES,
  MP_BET_SIZES,
  BLINDS_NOTE,
  type BetSize,
  SPOT_ACTIONS,
  SPOT_LABELS,
  spotsFor,
  type EquityResearch,
  type Format,
  type HumcFile,
  type HumcManifest,
  type Manifest,
  type RangeFile,
  type SixMaxFile,
  type SixMaxManifest,
  type SpotKey,
  type Variant,
} from "./lib/ranges";
import "./App.css";
// Surface styles (owned by their surface components — see docs/ui-redesign-spec.md).
// Imported here once so load order is deterministic: shell first, surfaces after.
import "./components/solutions.css";
import "./components/multiway.css";
import "./components/walker.css";
import "./components/trainer.css";

type Tab = "strategy" | "draws" | "equity" | "trainer";
type TableMode = "hu" | "sixmax" | "snow" | "triple";

// Primary navigation: the four solution families. Each is a distinct solver,
// but they share one consistent control ribbon + context bar below the nav.
const MODES: { key: TableMode; label: string; sub: string; title: string }[] = [
  { key: "hu", label: "Heads-Up", sub: "Single draw", title: "Heads-up single-draw — CFR+ with a post-draw betting round" },
  { key: "sixmax", label: "Multiway", sub: "6–8 max preflop", title: "Multiway preflop GTO — MCCFR betting solve with an equity leaf" },
  { key: "snow", label: "Snow", sub: "Real-card", title: "Card-removal-aware snowing — real-card MCCFR" },
  { key: "triple", label: "Triple Draw", sub: "Fixed-limit", title: "Fixed-limit Triple Draw (heads-up)" },
];

// Shareable deep-links: #/hu/<tab>, #/multiway, #/snow, #/triple.
const MODE_HASH: Record<TableMode, string> = { hu: "hu", sixmax: "multiway", snow: "snow", triple: "triple" };
const HASH_MODE: Record<string, TableMode> = { hu: "hu", multiway: "sixmax", sixmax: "sixmax", snow: "snow", triple: "triple" };
const TAB_KEYS: Tab[] = ["strategy", "draws", "equity", "trainer"];
function parseHash(): { mode?: TableMode; tab?: Tab; sub?: string } {
  const m = /^#\/([a-z]+)(?:\/([a-z]+))?(?:\/([a-z]+))?/.exec(window.location.hash);
  if (!m) return {};
  const mode = HASH_MODE[m[1]];
  return {
    mode,
    tab: TAB_KEYS.includes(m[2] as Tab) ? (m[2] as Tab) : undefined,
    // triple-draw sub-view rides the 2nd segment (#/triple/walk); the hu
    // trainer sub-mode rides the 3rd (#/hu/trainer/full).
    sub: mode === "triple" ? m[2] : m[3],
  };
}

export default function App() {
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [research, setResearch] = useState<EquityResearch | null>(null);
  const [variants, setVariants] = useState<Variant[]>([]);
  const [variant, setVariant] = useState<Variant>({ slug: "deuce", label: "2-7 Single Draw", prefix: "" });
  const [format, setFormat] = useState<Format>("cash");
  const [depth, setDepth] = useState<number>(100);
  const [spot, setSpot] = useState<SpotKey>("rfi");
  const [tab, setTab] = useState<Tab>(() => parseHash().tab ?? "strategy");
  const [range, setRange] = useState<RangeFile | null>(null);
  const [trainerMode, setTrainerMode] = useState<"preflop" | "fullhand">(() =>
    parseHash().sub === "full" ? "fullhand" : "preflop"
  );
  const [tdView, setTdView] = useState<"summary" | "walk" | "trainer">(() => {
    const s = parseHash();
    return s.mode === "triple" && (s.sub === "walk" || s.sub === "trainer") ? s.sub : "summary";
  });
  const [fullHand, setFullHand] = useState<FullHandFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tableMode, setTableMode] = useState<TableMode>(() => parseHash().mode ?? "hu");
  // Keep the URL hash in sync (shareable spot links; also used by UI verification).
  useEffect(() => {
    const h =
      tableMode === "hu"
        ? `#/hu/${tab}${tab === "trainer" && trainerMode === "fullhand" ? "/full" : ""}`
        : tableMode === "triple"
          ? `#/triple${tdView === "summary" ? "" : `/${tdView}`}`
          : `#/${MODE_HASH[tableMode]}`;
    if (window.location.hash !== h) window.history.replaceState(null, "", h);
  }, [tableMode, tab, trainerMode, tdView]);
  useEffect(() => {
    const onHash = () => {
      const { mode, tab: t, sub } = parseHash();
      if (mode) setTableMode(mode);
      if (t) setTab(t);
      if (mode === "triple" && (sub === "summary" || sub === "walk" || sub === "trainer")) setTdView(sub);
      if (mode === "hu" && t === "trainer") setTrainerMode(sub === "full" ? "fullhand" : "preflop");
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  // Card deck coloring: 4-color (default) or 2-color, persisted across sessions.
  const [deck4, setDeck4] = useState<boolean>(() => {
    try {
      return localStorage.getItem("deckColors") !== "2";
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("deckColors", deck4 ? "4" : "2");
    } catch {
      /* storage unavailable */
    }
  }, [deck4]);
  const [sixManifest, setSixManifest] = useState<SixMaxManifest | null>(null);
  const [sixFile, setSixFile] = useState<SixMaxFile | null>(null);
  // multiplayer selectors
  const [mpGame, setMpGame] = useState<string>("deuce");
  const [mpSeats, setMpSeats] = useState<number>(6);
  const [mpFmtDepth, setMpFmtDepth] = useState<string>("cash_100bb");
  // snow (real-card MCCFR) selectors
  const [humcManifest, setHumcManifest] = useState<HumcManifest | null>(null);
  const [humcFile, setHumcFile] = useState<HumcFile | null>(null);
  const [snowGame, setSnowGame] = useState<string>("deuce");
  const [snowFmt, setSnowFmt] = useState<Format>("cash");
  const [snowDepth, setSnowDepth] = useState<number>(100);
  // fixed-limit triple-draw selectors
  const [tdManifest, setTdManifest] = useState<TdManifest | null>(null);
  const [tdGame, setTdGame] = useState<string>("deuce");
  const [tdFmt, setTdFmt] = useState<Format>("cash");
  const [tdDepth, setTdDepth] = useState<number>(100);
  const [tdSummary, setTdSummary] = useState<TdSummary | null>(null);
  const [tdWalk, setTdWalk] = useState<FullHandFile | null>(null);

  useEffect(() => {
    loadManifest().then(setManifest).catch((e) => setError(String(e)));
    availableVariants().then(setVariants).catch(() => {});
    loadSixMaxManifest().then(setSixManifest).catch(() => {});
    loadHumcManifest().then(setHumcManifest).catch(() => {});
    loadTdManifest().then(setTdManifest).catch(() => {});
  }, []);

  // triple-draw spots from its manifest (e.g. "td_deuce_cash_100bb").
  const tdSpots = useMemo(
    () =>
      (tdManifest?.spots ?? [])
        .map((k) => {
          const m = /^td_([a-z0-9]+)_(cash|mtt)_(\d+)bb$/.exec(k);
          return m ? { game: m[1], format: m[2] as Format, depth: Number(m[3]) } : null;
        })
        .filter((s): s is { game: string; format: Format; depth: number } => !!s),
    [tdManifest]
  );
  const tdGames = useMemo(() => [...new Set(tdSpots.map((s) => s.game))], [tdSpots]);
  const tdDepths = useMemo(
    () =>
      [...new Set(tdSpots.filter((s) => s.game === tdGame && s.format === tdFmt).map((s) => s.depth))].sort(
        (a, b) => b - a
      ),
    [tdSpots, tdGame, tdFmt]
  );
  useEffect(() => {
    if (tdGames.length && !tdGames.includes(tdGame)) setTdGame(tdGames[0]);
  }, [tdGames, tdGame]);
  useEffect(() => {
    if (tdDepths.length && !tdDepths.includes(tdDepth)) setTdDepth(tdDepths[0]);
  }, [tdDepths, tdDepth]);
  useEffect(() => {
    if (!tdDepths.includes(tdDepth)) return;
    setTdSummary(null);
    loadTd(tdGame, tdFmt, tdDepth).then(setTdSummary).catch(() => {});
  }, [tdGame, tdFmt, tdDepth, tdDepths]);
  // pruned step-through walker for the same TD spot (loaded lazily alongside)
  useEffect(() => {
    if (!tdDepths.includes(tdDepth)) return;
    setTdWalk(null);
    loadTdWalk(tdGame, tdFmt, tdDepth).then(setTdWalk).catch(() => {});
  }, [tdGame, tdFmt, tdDepth, tdDepths]);

  // Equity-vs-draws research is per-variant: reload when the game changes.
  useEffect(() => {
    setResearch(null);
    loadEquityResearch(variant.prefix).then(setResearch).catch(() => {});
  }, [variant]);

  // structured snow spots from the humc manifest
  const snowSpots = useMemo(
    () => (humcManifest?.spots ?? []).map(parseHumcSpot).filter((s): s is NonNullable<typeof s> => !!s),
    [humcManifest]
  );
  const snowGames = useMemo(() => [...new Set(snowSpots.map((s) => s.game))], [snowSpots]);
  const snowDepths = useMemo(
    () =>
      [...new Set(snowSpots.filter((s) => s.game === snowGame && s.format === snowFmt).map((s) => s.depth))].sort(
        (a, b) => b - a
      ),
    [snowSpots, snowGame, snowFmt]
  );
  useEffect(() => {
    if (snowGames.length && !snowGames.includes(snowGame)) setSnowGame(snowGames[0]);
  }, [snowGames, snowGame]);
  useEffect(() => {
    if (snowDepths.length && !snowDepths.includes(snowDepth)) setSnowDepth(snowDepths[0]);
  }, [snowDepths, snowDepth]);
  useEffect(() => {
    if (!snowSpots.length || !snowDepths.includes(snowDepth)) return;
    setHumcFile(null);
    loadHumc(`humc_${snowGame}_${snowFmt}_${snowDepth}bb`).then(setHumcFile).catch(() => {});
  }, [snowSpots, snowGame, snowFmt, snowDepth, snowDepths]);

  // parse the multiplayer manifest into structured spots
  const mpSpots = useMemo(
    () => (sixManifest?.spots ?? []).map(parseMpSpot).filter((s): s is NonNullable<typeof s> => !!s),
    [sixManifest]
  );
  const mpGames = useMemo(() => [...new Set(mpSpots.map((s) => s.game))], [mpSpots]);
  const mpSeatsAvail = useMemo(
    () => [...new Set(mpSpots.filter((s) => s.game === mpGame).map((s) => s.seats))].sort(),
    [mpSpots, mpGame]
  );
  const mpFmtDepths = useMemo(
    () =>
      mpSpots
        .filter((s) => s.game === mpGame && s.seats === mpSeats)
        .map((s) => `${s.format}_${s.depth}bb`),
    [mpSpots, mpGame, mpSeats]
  );
  // Split the combined "cash_100bb" key into a Format toggle + a stack-depth grid
  // (GTO-Wizard layout): format on the left, descending bb cells on the right.
  const mpFormats = useMemo(
    () => [...new Set(mpFmtDepths.map((fd) => fd.split("_")[0]))],
    [mpFmtDepths]
  );
  const mpFormat = mpFmtDepth.split("_")[0];
  const mpDepths = useMemo(
    () =>
      mpFmtDepths
        .filter((fd) => fd.startsWith(`${mpFormat}_`))
        .map((fd) => parseInt(fd.split("_")[1], 10))
        .sort((a, b) => b - a),
    [mpFmtDepths, mpFormat]
  );
  const mpDepth = parseInt(mpFmtDepth.split("_")[1] ?? "0", 10);
  function selectMpFormat(f: string) {
    const inFmt = mpFmtDepths.filter((fd) => fd.startsWith(`${f}_`));
    if (inFmt.length) setMpFmtDepth(inFmt[0]);
  }

  // keep selectors valid
  useEffect(() => {
    if (mpGames.length && !mpGames.includes(mpGame)) setMpGame(mpGames[0]);
  }, [mpGames, mpGame]);
  useEffect(() => {
    if (mpSeatsAvail.length && !mpSeatsAvail.includes(mpSeats)) setMpSeats(mpSeatsAvail[0]);
  }, [mpSeatsAvail, mpSeats]);
  useEffect(() => {
    if (mpFmtDepths.length && !mpFmtDepths.includes(mpFmtDepth)) setMpFmtDepth(mpFmtDepths[0]);
  }, [mpFmtDepths, mpFmtDepth]);

  const sixSpot = useMemo(
    () => (mpSpots.length ? `${mpGame}_${mpSeats}max_${mpFmtDepth}` : ""),
    [mpSpots, mpGame, mpSeats, mpFmtDepth]
  );

  useEffect(() => {
    if (!sixSpot || !mpFmtDepths.includes(mpFmtDepth)) return;
    setSixFile(null);
    loadSixMax(sixSpot).then(setSixFile).catch(() => {});
  }, [sixSpot, mpFmtDepths, mpFmtDepth]);

  const depths = useMemo(() => {
    if (!manifest) return [];
    return format === "cash" ? manifest.cash_depths : manifest.mtt_depths;
  }, [manifest, format]);

  useEffect(() => {
    if (depths.length && !depths.includes(depth)) {
      setDepth(depths.includes(100) ? 100 : depths[0]);
    }
  }, [depths, depth]);

  useEffect(() => {
    if (!depths.includes(depth)) return;
    setRange(null);
    loadSpot(variant.prefix, format, depth).then(setRange).catch((e) => setError(String(e)));
  }, [variant, format, depth, depths]);

  // Limp spots only exist at >=50bb; fall back to RFI when the current spot vanishes.
  useEffect(() => {
    if (!spotsFor(range).includes(spot)) setSpot("rfi");
  }, [range, spot]);

  // Full-hand data exists for 2-7 / A-5 at deep depths (>=50bb, post-draw betting).
  // Full-hand (post-draw) walker is available for every single-draw variant.
  const fullHandGame = ["deuce", "a5", "high", "badeucy", "badacey", "archie"].includes(variant.slug)
    ? variant.slug
    : null;
  useEffect(() => {
    setFullHand(null);
    if (!fullHandGame || depth < 50) return;
    loadFullHand(fullHandGame, format, depth).then(setFullHand).catch(() => {});
  }, [fullHandGame, format, depth]);
  // fall back to preflop mode when full-hand isn't available for the selection
  useEffect(() => {
    if (trainerMode === "fullhand" && (!fullHandGame || depth < 50)) setTrainerMode("preflop");
  }, [trainerMode, fullHandGame, depth]);

  return (
    <div className={deck4 ? "app" : "app deck-2color"}>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true">♠</span>
            <div className="brand-text">
              <h1>
                Mix<span>Wiz</span>
              </h1>
              <p className="tagline">Draw-poker GTO</p>
            </div>
          </div>
          <nav className="mode-nav" aria-label="Solution type">
            {MODES.map((m) => {
              const off =
                (m.key === "sixmax" && !sixManifest) ||
                (m.key === "snow" && !humcManifest) ||
                (m.key === "triple" && !tdGames.length);
              return (
                <button
                  key={m.key}
                  className={tableMode === m.key ? "on" : ""}
                  onClick={() => setTableMode(m.key)}
                  disabled={off}
                  title={m.title}
                >
                  <span className="mn-label">{m.label}</span>
                  <span className="mn-sub">{m.sub}</span>
                </button>
              );
            })}
          </nav>
          <div className="seg-toggle small deck-toggle" title="Card deck coloring">
            <button className={deck4 ? "on" : ""} onClick={() => setDeck4(true)}>
              4-color
            </button>
            <button className={!deck4 ? "on" : ""} onClick={() => setDeck4(false)}>
              2-color
            </button>
          </div>
        </div>
      </header>

      <div className="page">

      {error && <div className="error">Could not load ranges: {error}</div>}

      {tableMode === "sixmax" && (
        <section className="sixmax-wrap">
          <section className="controls">
            <div className="control">
              <label>Game</label>
              <div className="seg-toggle small">
                {mpGames.map((g) => (
                  <button key={g} className={mpGame === g ? "on" : ""} onClick={() => setMpGame(g)}>
                    {MP_GAME_LABEL[g] ?? g}
                  </button>
                ))}
              </div>
            </div>
            <div className="control">
              <label>Table size</label>
              <div className="seg-toggle small">
                {mpSeatsAvail.map((n) => (
                  <button key={n} className={mpSeats === n ? "on" : ""} onClick={() => setMpSeats(n)}>
                    {n}-max
                  </button>
                ))}
              </div>
            </div>
            <div className="control">
              <label>Format</label>
              <div className="seg-toggle small">
                {mpFormats.map((f) => (
                  <button key={f} className={mpFormat === f ? "on" : ""} onClick={() => selectMpFormat(f)}>
                    {f === "mtt" ? "MTT" : "Cash"}
                  </button>
                ))}
              </div>
            </div>
            <div className="control grow">
              <label>Effective stack</label>
              <div className="chips">
                {mpDepths.map((d) => (
                  <button
                    key={d}
                    className={`chip ${mpDepth === d ? "on" : ""}`}
                    onClick={() => setMpFmtDepth(`${mpFormat}_${d}bb`)}
                  >
                    {d}bb
                  </button>
                ))}
              </div>
            </div>
          </section>
          <BetSizing sizes={MP_BET_SIZES} />
          {sixFile && (
            <section className="badges" style={{ marginTop: 14 }}>
              <Badge label="Preflop infosets" value={(sixFile.preflop_infosets ?? 0).toLocaleString()} />
              {sixFile.mc_br_bb != null && (
                <Badge
                  label="Real-game exploitability (best-response)"
                  value={`~${sixFile.mc_br_bb.toFixed(2)} bb`}
                  tone={sixFile.mc_br_bb < 0.5 ? "good" : sixFile.mc_br_bb < 2 ? "warn" : "bad"}
                />
              )}
              {sixFile.nash_gap_bb != null && (
                <Badge
                  label="Abstraction regret bound (not real-game ε)"
                  value={`${(sixFile.nash_gap_bb * 1000).toFixed(0)} mbb`}
                />
              )}
              <Badge label="Max in pot" value={`${sixFile.max_in ?? 3}`} />
              <Badge label="MCCFR iters" value={(sixFile.iterations ?? 0).toLocaleString()} />
            </section>
          )}
          <div className="panel" style={{ marginTop: 14 }}>
            <h2>
              {sixFile?.seats ?? mpSeats}-max preflop GTO — {MP_GAME_LABEL[mpGame] ?? mpGame}{" "}
              {mpFmtDepth.replace("_", " ").toUpperCase()}
            </h2>
            {sixFile ? <SixMaxView file={sixFile} /> : <div className="loading">Loading…</div>}
          </div>
        </section>
      )}

      {tableMode === "snow" && (
        <section className="snow-wrap">
          <section className="controls">
            <div className="control">
              <label>Game</label>
              <div className="seg-toggle small">
                {snowGames.map((g) => (
                  <button key={g} className={snowGame === g ? "on" : ""} onClick={() => setSnowGame(g)}>
                    {MP_GAME_LABEL[g] ?? g}
                  </button>
                ))}
              </div>
            </div>
            <div className="control">
              <label>Format</label>
              <div className="seg-toggle small">
                {(["cash", "mtt"] as Format[]).map((f) => (
                  <button key={f} className={snowFmt === f ? "on" : ""} onClick={() => setSnowFmt(f)}>
                    {f === "cash" ? "Cash" : "MTT"}
                  </button>
                ))}
              </div>
            </div>
            <div className="control grow">
              <label>Effective stack</label>
              <div className="chips">
                {snowDepths.map((d) => (
                  <button key={d} className={`chip ${snowDepth === d ? "on" : ""}`} onClick={() => setSnowDepth(d)}>
                    {d}bb
                  </button>
                ))}
              </div>
            </div>
          </section>
          <BetSizing sizes={HU_BET_SIZES} />
          <div className="panel" style={{ marginTop: 14 }}>
            <h2>
              Snowing — {MP_GAME_LABEL[snowGame] ?? snowGame} {snowFmt.toUpperCase()} {snowDepth}bb · real-card MCCFR
            </h2>
            {humcFile ? <HumcView file={humcFile} /> : <div className="loading">Loading…</div>}
          </div>
        </section>
      )}

      {tableMode === "triple" && (
        <section className="snow-wrap">
          <section className="controls">
            <div className="control">
              <label>Game</label>
              <div className="seg-toggle small">
                {tdGames.map((g) => (
                  <button key={g} className={tdGame === g ? "on" : ""} onClick={() => setTdGame(g)}>
                    {MP_GAME_LABEL[g] ?? g}
                  </button>
                ))}
              </div>
            </div>
            <div className="control">
              <label>Format</label>
              <div className="seg-toggle small">
                {(["cash", "mtt"] as Format[]).map((f) => (
                  <button key={f} className={tdFmt === f ? "on" : ""} onClick={() => setTdFmt(f)}>
                    {f === "cash" ? "Cash" : "MTT"}
                  </button>
                ))}
              </div>
            </div>
            <div className="control grow">
              <label>Effective stack</label>
              <div className="chips">
                {tdDepths.map((d) => (
                  <button key={d} className={`chip ${tdDepth === d ? "on" : ""}`} onClick={() => setTdDepth(d)}>
                    {d}bb
                  </button>
                ))}
              </div>
            </div>
          </section>
          <div className="panel" style={{ marginTop: 14 }}>
            <div className="td-head">
              <h2>
                Fixed-limit Triple Draw — {MP_GAME_LABEL[tdGame] ?? tdGame} {tdFmt.toUpperCase()} {tdDepth}bb · HU
              </h2>
              <div className="seg-toggle small">
                <button className={tdView === "summary" ? "on" : ""} onClick={() => setTdView("summary")}>
                  Summary
                </button>
                <button
                  className={tdView === "walk" ? "on" : ""}
                  onClick={() => setTdView("walk")}
                  disabled={!tdWalk}
                  title="Step through the hand street by street"
                >
                  Walk hand
                </button>
                <button
                  className={tdView === "trainer" ? "on" : ""}
                  onClick={() => setTdView("trainer")}
                  disabled={!tdSummary}
                  title="Quiz yourself on the GTO action"
                >
                  Trainer
                </button>
              </div>
            </div>
            {tdView === "summary" &&
              (tdSummary ? <TripleDrawView summary={tdSummary} /> : <div className="loading">Loading…</div>)}
            {tdView === "walk" &&
              (tdWalk ? <FullHandWalker file={tdWalk} /> : <div className="loading">Loading walker…</div>)}
            {tdView === "trainer" &&
              (tdSummary ? <TripleDrawTrainer summary={tdSummary} /> : <div className="loading">Loading…</div>)}
          </div>
        </section>
      )}

      {tableMode === "hu" && (
      <>
      <section className="controls">
        {variants.length > 1 && (
          <div className="control">
            <label>Game</label>
            <div className="seg-toggle small">
              {variants.map((v) => (
                <button
                  key={v.slug}
                  className={variant.slug === v.slug ? "on" : ""}
                  onClick={() => setVariant(v)}
                  title={v.label}
                >
                  {v.slug === "deuce"
                    ? "2-7"
                    : v.slug === "a5"
                    ? "A-5"
                    : v.slug === "high"
                    ? "High"
                    : v.slug === "badeucy"
                    ? "Badeucy"
                    : v.slug === "badacey"
                    ? "Badacey"
                    : v.slug === "archie"
                    ? "Archie 66"
                    : v.slug.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="control">
          <label>Format</label>
          <div className="seg-toggle small">
            {(["cash", "mtt"] as Format[]).map((f) => (
              <button key={f} className={format === f ? "on" : ""} onClick={() => setFormat(f)}>
                {f === "cash" ? "Cash" : "MTT"}
              </button>
            ))}
          </div>
        </div>
        <div className="control grow">
          <label>Effective stack</label>
          <div className="chips">
            {depths.map((d) => (
              <button key={d} className={`chip ${depth === d ? "on" : ""}`} onClick={() => setDepth(d)}>
                {d}bb
              </button>
            ))}
          </div>
        </div>
        <div className="control grow">
          <label>Spot</label>
          <div className="chips">
            {spotsFor(range).map((s) => (
              <button key={s} className={`chip ${spot === s ? "on" : ""}`} onClick={() => setSpot(s)}>
                {SPOT_LABELS[s]}
              </button>
            ))}
          </div>
        </div>
      </section>

      <BetSizing sizes={HU_BET_SIZES} />

      {range && <Breadcrumb spot={spot} />}

      {range && (
        <section className="badges">
          <Badge label="Opener EV" value={`${range.opener_ev_bb >= 0 ? "+" : ""}${range.opener_ev_bb.toFixed(3)} bb`} />
          <Badge
            label={
              range.purified_exploitability_mbb != null
                ? "Exploitability (displayed strategy)"
                : "Nash gap (exploitability)"
            }
            value={`${(range.purified_exploitability_mbb ?? range.exploitability_mbb).toFixed(2)} mbb`}
          />
          <Badge label="Post-draw" value={range.post_draw_betting ? "modeled" : "check-down"} />
          <Badge label="CFR+ iters" value={range.iterations.toLocaleString()} />
        </section>
      )}

      <nav className="tabs">
        {(["strategy", "draws", "equity", "trainer"] as Tab[]).map((t) => (
          <button key={t} className={`tab ${tab === t ? "on" : ""}`} onClick={() => setTab(t)}>
            {t === "strategy" ? "Strategy" : t === "draws" ? "Draw solution" : t === "equity" ? "Equity vs draws" : "Trainer"}
          </button>
        ))}
      </nav>

      <main className="main">
        {!range && !error && <div className="loading">Loading solved table…</div>}

        {range && tab === "strategy" && (
          <div className="content-grid">
            <div className="panel">
              <h2>{SPOT_LABELS[spot]} — {format.toUpperCase()} {depth}bb</h2>
              <RangeStrip range={range} spot={spot} />
              <div className="divider" />
              <RangeChart range={range} spot={spot} game={variant.slug} />
            </div>
            <aside className="panel side">
              <HandLookup range={range} spot={spot} game={variant.slug} />
            </aside>
          </div>
        )}

        {range && tab === "draws" && (
          <div className="panel">
            <h2>Draw solution — {format.toUpperCase()} {depth}bb</h2>
            <DrawStrategy range={range} game={variant.slug} />
          </div>
        )}

        {range && tab === "equity" && (
          <div className="panel">
            <h2>Theoretical equity vs opponent draws</h2>
            {research ? (
              <EquityPanel
                key={variant.slug}
                research={research}
                classes={range.classes}
                handLookup={variant.slug === "deuce"}
                game={variant.slug}
              />
            ) : (
              <div className="muted">Loading equity research for {variant.label}…</div>
            )}
          </div>
        )}

        {range && tab === "trainer" && (
          <div className="panel quiz-panel">
            {fullHandGame && depth >= 50 && (
              <div className="seg-toggle" style={{ marginBottom: 12 }}>
                <button className={trainerMode === "preflop" ? "on" : ""} onClick={() => setTrainerMode("preflop")}>
                  Preflop
                </button>
                <button
                  className={trainerMode === "fullhand" ? "on" : ""}
                  onClick={() => setTrainerMode("fullhand")}
                  disabled={!fullHand}
                >
                  Full hand
                </button>
              </div>
            )}
            {trainerMode === "fullhand" && fullHand ? (
              <FullHandWalker file={fullHand} />
            ) : (
              <Quiz range={range} spot={spot} />
            )}
          </div>
        )}
      </main>
      </>
      )}

      <footer className="foot">
        <p>
          <strong>Honest scope:</strong> v1 RFI is a <em>late-position vs the big blind</em> opening
          range (heads-up subgame), not full-ring positional RFI. Solved with real CFR+ over an
          abstracted game; deep-stack heads-up ranges model a post-draw betting round. Multiway
          (6/7/8-max) is a <strong>full multi-size preflop MCCFR betting solve</strong> (every seat,
          capped raise ladder, ≤3 to the draw) with an all-in draw-equity leaf — ε reported per spot,
          a certified approximate equilibrium (not a-priori Nash for N&gt;2). A multiway
          <em>post-draw</em> betting engine exists but is not shipped: its ~2M-infoset tree doesn't
          converge at feasible compute (it produced unreliable ranges), so multiway stops at the
          equity leaf for now.
        </p>
      </footer>
      </div>
    </div>
  );
}

function Breadcrumb({ spot }: { spot: SpotKey }) {
  const steps: { who: string; act: string; tone: string }[] = [];
  if (spot === "rfi") {
    steps.push({ who: "LP", act: "to act", tone: "live" });
  } else if (spot === "bb_3bet") {
    steps.push({ who: "LP", act: "open 2.5", tone: "done" });
    steps.push({ who: "BB", act: "to act", tone: "live" });
  } else {
    steps.push({ who: "LP", act: "open 2.5", tone: "done" });
    steps.push({ who: "BB", act: "3-bet 8.5", tone: "done" });
    steps.push({ who: "LP", act: "to act", tone: "live" });
  }
  const acts = SPOT_ACTIONS[spot];
  return (
    <div className="breadcrumb">
      <div className="line">
        <span className="bc-meta">Betting line</span>
        {steps.map((s, i) => (
          <span key={i} className={`bc-step ${s.tone}`}>
            <b>{s.who}</b> {s.act}
          </span>
        ))}
      </div>
      <div className="bc-actions">
        {acts.map((a) => (
          <span key={a.key} className="bc-action" style={{ borderColor: a.color }}>
            {a.label}
          </span>
        ))}
      </div>
    </div>
  );
}

function BetSizing({ sizes }: { sizes: BetSize[] }) {
  return (
    <div className="bet-sizing">
      <span className="bs-title">Bet sizing</span>
      <div className="bs-chips">
        {sizes.map((s) => (
          <span key={s.label} className="bs-chip">
            <b>{s.label}</b> {s.value}
          </span>
        ))}
      </div>
      <span className="bs-note">{BLINDS_NOTE}</span>
    </div>
  );
}

function Badge({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "good" | "warn" | "bad";
}) {
  const color = tone === "good" ? "var(--accent)" : tone === "warn" ? "#d9a441" : tone === "bad" ? "var(--danger)" : undefined;
  return (
    <div className="badge">
      <span className="b-label">{label}</span>
      <span className="b-value" style={color ? { color } : undefined}>
        {value}
      </span>
    </div>
  );
}
