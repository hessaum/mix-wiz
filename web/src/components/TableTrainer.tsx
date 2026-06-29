import { useCallback, useEffect, useState } from "react";
import { cardLabel, classify, suitOf, sortCardsDesc, parseHand } from "../lib/cards";
import type { SixMaxFile, ClassExamples } from "../lib/ranges";
import { RFI_ACTIONS, RESPONSE_ACTIONS, FOURBET_ACTIONS, openSizeBb, threeBetToBb, bbLabel, loadClassExamples } from "../lib/ranges";

interface Props {
  file: SixMaxFile;
}

const SUIT_SYM = ["♣", "♦", "♥", "♠"];
// Suit index 0=c,1=d,2=h,3=s — colors come from CSS vars so the 2-/4-color deck
// toggle (.deck-2color on the app root) recolors every card display at once.
const SUIT_CLR = ["var(--suit-c)", "var(--suit-d)", "var(--suit-h)", "var(--suit-s)"];

// GTO-Wizard action palette (warm raises, sage call, blue fold, brick all-in).
const ACT_CLR: Record<string, string> = {
  open: "#e9967a", "3bet": "#e9967a", "4bet": "#da886e", raise: "#e9967a",
  call: "#8fbc8b", fold: "#6da2c0", allin: "#a3483b",
};
const actClr = (key: string, fallback: string) => ACT_CLR[key] ?? fallback;

// Seat geometry: place each seat around the oval by its rotational OFFSET from the
// hero, so the hero always sits at the bottom and the action proceeds clockwise
// (the next-to-act seat is up the hero's left, the last-to-act on the lower right).
// Works for any seat count (6/7/8-max), unlike a fixed name->position map.
function seatStyle(offset: number, n: number): { top: string; left: string } {
  const cx = 50, cy = 46, rx = 41, ry = 38;
  const t = offset / n; // 0 = hero (bottom)
  const x = cx - rx * Math.sin(2 * Math.PI * t);
  const y = cy + ry * Math.cos(2 * Math.PI * t);
  return { top: `${y}%`, left: `${x}%` };
}

function deal(): number[] {
  const h: number[] = [];
  while (h.length < 5) {
    const c = Math.floor(Math.random() * 52);
    if (!h.includes(c)) h.push(c);
  }
  return h;
}

// Pot before the hero acts, consistent with the scenario's actual per-position
// open/3-bet sizes and blind/ante structure (SB 0.5 / BB 1.0, MTT adds a 1bb ante).
function potBb(sc: Scenario, format: string): number {
  const base = 0.5 + 1.0 + (format === "mtt" ? 1.0 : 0.0); // SB + BB + ante
  if (sc.kind === "rfi") return base;
  if (sc.kind === "defend") return base + (sc.openTo ?? 2.0); // + open
  // vs-3bet: hero (opener) committed openTo; the 3-bettor is the BB, whose 1bb
  // blind is already in `base`, so add only the chips it adds to reach threeBetTo
  // (else the BB's blind is double-counted, inflating the pot by 1bb).
  return base + (sc.openTo ?? 2.0) + ((sc.threeBetTo ?? 5.0) - 1.0);
}

interface Scenario {
  hero: string; // hero position
  actions: { seat: string; label: string; tone: "fold" | "raise" }[]; // prior actions
  table: Record<string, Record<string, number>>;
  acts: { key: string; label: string; color: string }[];
  kind: "rfi" | "defend" | "vs3bet";
  opener?: string;
  threebettor?: string;
  openTo?: number; // actual opener raise-to (bb), per position
  threeBetTo?: number; // actual 3-bet raise-to (bb)
}

// A concrete spot the trainer can deal. `vs` is the opener (defend) or the
// 3-bettor (vs3bet); RFI has no opponent.
type SpotDesc =
  | { kind: "rfi"; hero: string }
  | { kind: "defend"; hero: string; vs: string }
  | { kind: "vs3bet"; hero: string; vs: string };

export type SpotKind = "any" | "rfi" | "defend" | "vs3bet";
export interface SpotFilter {
  kind: SpotKind;
  hero: string; // "any" or a position
  vs: string; // "any" or a position
}
export const ANY_FILTER: SpotFilter = { kind: "any", hero: "any", vs: "any" };

// Every spot present in this file, enumerated from the solved tables.
function allSpots(file: SixMaxFile): SpotDesc[] {
  const out: SpotDesc[] = [];
  for (const p of file.positions) if (file.rfi[p]) out.push({ kind: "rfi", hero: p });
  for (const k of Object.keys(file.vs_open)) {
    const [vs, hero] = k.split("_v_");
    out.push({ kind: "defend", hero, vs });
  }
  if (file.vs_3bet)
    for (const k of Object.keys(file.vs_3bet)) {
      const [hero, vs] = k.split("_v_");
      out.push({ kind: "vs3bet", hero, vs });
    }
  return out;
}

function spotMatches(s: SpotDesc, f: SpotFilter): boolean {
  if (f.kind !== "any" && s.kind !== f.kind) return false;
  if (f.hero !== "any" && s.hero !== f.hero) return false;
  if (f.vs !== "any") {
    if (s.kind === "rfi") return false;
    if (s.vs !== f.vs) return false;
  }
  return true;
}

// Positions selectable for hero / opponent given the other facets (dependent
// menus, so a chosen combo always resolves to at least one real spot).
function heroChoices(file: SixMaxFile, f: SpotFilter): string[] {
  const set = new Set<string>();
  for (const s of allSpots(file)) {
    if (f.kind !== "any" && s.kind !== f.kind) continue;
    if (f.vs !== "any") {
      if (s.kind === "rfi") continue;
      if (s.vs !== f.vs) continue;
    }
    set.add(s.hero);
  }
  return file.positions.filter((p) => set.has(p));
}
function vsChoices(file: SixMaxFile, f: SpotFilter): string[] {
  const set = new Set<string>();
  for (const s of allSpots(file)) {
    if (s.kind === "rfi") continue;
    if (f.kind !== "any" && s.kind !== f.kind) continue;
    if (f.hero !== "any" && s.hero !== f.hero) continue;
    set.add(s.vs);
  }
  return file.positions.filter((p) => set.has(p));
}

const KIND_WEIGHT: Record<string, number> = { rfi: 0.4, defend: 0.4, vs3bet: 0.2 };

function buildScenario(file: SixMaxFile, desc: SpotDesc): Scenario {
  const order = file.positions; // UTG..BB action order
  if (desc.kind === "rfi") {
    const hero = desc.hero;
    const heroIdx = order.indexOf(hero);
    const actions = order
      .slice(0, heroIdx)
      .map((seat) => ({ seat, label: "Fold", tone: "fold" as const }));
    return { hero, actions, table: file.rfi[hero], acts: RFI_ACTIONS, kind: "rfi" };
  }
  if (desc.kind === "defend") {
    const opener = desc.vs;
    const hero = desc.hero;
    const oIdx = order.indexOf(opener);
    const hIdx = order.indexOf(hero);
    const openTo = openSizeBb(file, opener) ?? 2.0;
    const openLabel = bbLabel(openTo, file.depth_bb);
    const actions: Scenario["actions"] = [];
    for (let i = 0; i < hIdx; i++) {
      if (i === oIdx)
        actions.push({ seat: order[i], label: openLabel === "all-in" ? "All-in" : `Raise ${openLabel}`, tone: "raise" });
      else actions.push({ seat: order[i], label: "Fold", tone: "fold" });
    }
    return { hero, actions, table: file.vs_open[`${opener}_v_${hero}`], acts: RESPONSE_ACTIONS, kind: "defend", opener, openTo };
  }
  // vs-3bet: hero = opener, faces a 3-bet from the 3-bettor, now acts
  const hero = desc.hero;
  const threebettor = desc.vs;
  const hIdx = order.indexOf(hero);
  const tIdx = order.indexOf(threebettor);
  const openTo = openSizeBb(file, hero) ?? 2.0;
  const threeBetTo = threeBetToBb(file, hero, threebettor) ?? 5.0;
  const openLabel = bbLabel(openTo, file.depth_bb);
  const tbLabel = bbLabel(threeBetTo, file.depth_bb);
  const actions: Scenario["actions"] = [];
  for (let i = 0; i < order.length; i++) {
    if (i === hIdx)
      actions.push({ seat: order[i], label: openLabel === "all-in" ? "All-in" : `Raise ${openLabel}`, tone: "raise" });
    else if (i === tIdx)
      actions.push({ seat: order[i], label: tbLabel === "all-in" ? "3-bet all-in" : `3-bet ${tbLabel}`, tone: "raise" });
    else if (i < tIdx) actions.push({ seat: order[i], label: "Fold", tone: "fold" });
  }
  return {
    hero,
    actions,
    table: file.vs_3bet![`${hero}_v_${threebettor}`],
    acts: FOURBET_ACTIONS,
    kind: "vs3bet",
    opener: hero,
    threebettor,
    openTo,
    threeBetTo,
  };
}

// Pick a spot honoring the filter. When the filter is broad, the kind mix is
// weighted (~40% RFI / 40% defend / 20% vs-3bet) and the spot within a kind is
// uniform; a fully-specified filter resolves to exactly one spot.
function pickScenario(file: SixMaxFile, filter: SpotFilter): Scenario {
  let cands = allSpots(file).filter((s) => spotMatches(s, filter));
  if (!cands.length) cands = allSpots(file); // graceful fallback
  const byKind: Record<string, SpotDesc[]> = {};
  for (const s of cands) (byKind[s.kind] ||= []).push(s);
  const kinds = Object.keys(byKind);
  const wsum = kinds.reduce((a, k) => a + (KIND_WEIGHT[k] ?? 0), 0);
  let r = Math.random() * (wsum > 0 ? wsum : kinds.length);
  let chosen = kinds[0];
  for (const k of kinds) {
    r -= wsum > 0 ? KIND_WEIGHT[k] ?? 0 : 1;
    if (r <= 0) {
      chosen = k;
      break;
    }
  }
  const list = byKind[chosen];
  return buildScenario(file, list[Math.floor(Math.random() * list.length)]);
}

/** Pick a display class present in `table`, weighted by its population share.
 * Restricted to classes that both have a solved row and have example holdings. */
function pickWeightedClass(
  file: SixMaxFile,
  table: Record<string, Record<string, number>>,
  ex: Record<string, string[]>
): string | null {
  const cands = file.classes
    .map((c) => c.slug)
    .filter((s) => Object.keys(table[s] ?? {}).length > 0 && (ex[s]?.length ?? 0) > 0);
  if (!cands.length) return null;
  const wsum = cands.reduce((a, s) => a + (file.class_weights[s] ?? 0), 0);
  let r = Math.random() * (wsum > 0 ? wsum : cands.length);
  for (const s of cands) {
    r -= wsum > 0 ? file.class_weights[s] ?? 0 : 1;
    if (r <= 0) return s;
  }
  return cands[cands.length - 1];
}

type Deal = { hand: number[]; slug: string; sc: Scenario };

/** Deal a hand BY CLASS: pick a scenario, sample a class in its table weighted by
 * population, then show a real example holding of that class for the active game.
 * This classifies via the solver's own taxonomy (works for every variant) instead
 * of mis-applying the 2-7 classifier to non-2-7 hands. */
function dealForScenario(file: SixMaxFile, examples: ClassExamples, filter: SpotFilter): Deal {
  const gameEx = examples[file.game ?? "deuce"] ?? {};
  for (let i = 0; i < 12; i++) {
    const sc = pickScenario(file, filter);
    const slug = pickWeightedClass(file, sc.table, gameEx);
    if (slug) {
      const list = gameEx[slug];
      const hstr = list[Math.floor(Math.random() * list.length)];
      const hand = parseHand(hstr);
      if (hand) return { hand, slug, sc };
    }
  }
  // Fallback (shouldn't happen): random deal classified the legacy way.
  const sc = pickScenario(file, filter);
  const hand = deal();
  return { hand, slug: classify(hand), sc };
}

export function TableTrainer({ file }: Props) {
  const [examples, setExamples] = useState<ClassExamples | null>(null);
  const [d, setD] = useState<Deal | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [peeked, setPeeked] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [score, setScore] = useState(0);
  const [rounds, setRounds] = useState(0);
  const [filter, setFilter] = useState<SpotFilter>(ANY_FILTER);
  const [showSettings, setShowSettings] = useState(false);

  useEffect(() => {
    loadClassExamples().then(setExamples).catch(() => setExamples({}));
  }, []);

  // When the file changes (game/format/depth/seats), drop any filter facet that
  // no longer resolves to a real spot so the picker can't silently fall back.
  useEffect(() => {
    setFilter((f) => {
      let nf = f;
      const present = new Set(allSpots(file).map((s) => s.kind));
      if (f.kind !== "any" && !present.has(f.kind)) nf = { ...nf, kind: "any" };
      if (nf.hero !== "any" && !heroChoices(file, { ...nf, hero: "any" }).includes(nf.hero))
        nf = { ...nf, hero: "any" };
      if (nf.vs !== "any" && !vsChoices(file, { ...nf, vs: "any" }).includes(nf.vs))
        nf = { ...nf, vs: "any" };
      return nf === f ? f : nf;
    });
  }, [file]);

  const next = useCallback(() => {
    if (!examples) return;
    setD(dealForScenario(file, examples, filter));
    setRevealed(false);
    setPeeked(false);
    setPicked(null);
  }, [file, examples, filter]);

  // Answer the current hand by action key (A/S/D or click). No-op once locked.
  const pick = useCallback(
    (a: string) => {
      if (!d || revealed || peeked) return;
      const freqs = d.sc.table[d.slug] ?? {};
      setPicked(a);
      setRevealed(true);
      setRounds((r) => r + 1);
      setScore((s) => s + (freqs[a] ?? 0));
    },
    [d, revealed, peeked]
  );

  useEffect(() => {
    next();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examples, file.format, file.depth_bb, file.game, filter]);

  // GTO-Wizard-style hotkeys: A = raise, S = call, D = fold, Space = next/skip.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
      if (showSettings) return; // don't answer/advance the hidden hand while the spot picker is open
      if (e.key === " " || e.code === "Space") {
        e.preventDefault();
        next();
        return;
      }
      if (!d || revealed || peeked) return;
      const acts = d.sc.acts;
      const k = e.key.toLowerCase();
      if (k === "a") {
        const raise = acts.find((x) => x.key !== "call" && x.key !== "fold");
        if (raise) pick(raise.key);
      } else if (k === "s") {
        if (acts.some((x) => x.key === "call")) pick("call");
      } else if (k === "d") {
        if (acts.some((x) => x.key === "fold")) pick("fold");
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [d, revealed, peeked, pick, next, showSettings]);

  if (!d) return <div className="loading">Loading…</div>;
  const { hand, slug, sc } = d;
  const freqs = sc.table[slug] ?? {};
  const classLabel = file.classes.find((c) => c.slug === slug)?.label ?? slug;
  const locked = revealed || peeked;
  const hotkey = (key: string) => (key === "fold" ? "D" : key === "call" ? "S" : "A");

  const best = sc.acts.reduce(
    (acc, a) => ((freqs[a.key] ?? 0) > acc.f ? { k: a.key, f: freqs[a.key] ?? 0 } : acc),
    { k: "", f: -1 }
  );

  // action lookup per seat for the table chips
  const seatAction = new Map(sc.actions.map((a) => [a.seat, a]));

  // ---- spot selector (gear settings) ----
  const spots = allSpots(file);
  const kindsPresent = {
    rfi: spots.some((s) => s.kind === "rfi"),
    defend: spots.some((s) => s.kind === "defend"),
    vs3bet: spots.some((s) => s.kind === "vs3bet"),
  };
  const heroOpts = heroChoices(file, { ...filter, hero: "any" });
  const vsOpts = vsChoices(file, { ...filter, vs: "any" });
  const matchCount = spots.filter((s) => spotMatches(s, filter)).length;
  const KIND_LABEL: Record<string, string> = { rfi: "Open (RFI)", defend: "vs Open", vs3bet: "vs 3-bet" };
  const vsLabel = filter.kind === "defend" ? "Opener" : filter.kind === "vs3bet" ? "3-bettor" : "Opponent";
  const isAny = filter.kind === "any" && filter.hero === "any" && filter.vs === "any";
  const filterLabel = isAny
    ? "All spots · random"
    : [
        filter.kind === "any" ? "Any spot" : KIND_LABEL[filter.kind],
        filter.hero === "any" ? "any hero" : filter.hero,
        filter.kind === "rfi" ? null : filter.vs === "any" ? "any opp" : `vs ${filter.vs}`,
      ]
        .filter(Boolean)
        .join(" · ");

  // Update a facet, clearing dependents that no longer resolve to a real spot.
  function applyFilter(patch: Partial<SpotFilter>) {
    setFilter((f) => {
      const nf = { ...f, ...patch };
      if (nf.kind === "rfi") nf.vs = "any";
      if (nf.hero !== "any" && !heroChoices(file, { ...nf, hero: "any" }).includes(nf.hero)) nf.hero = "any";
      if (nf.vs !== "any" && !vsChoices(file, { ...nf, vs: "any" }).includes(nf.vs)) nf.vs = "any";
      return nf;
    });
  }

  return (
    <div className="tt">
      {/* spot selector toolbar */}
      <div className="tt-toolbar">
        <button
          className={`tt-spot-btn ${isAny ? "" : "active"}`}
          onClick={() => setShowSettings((s) => !s)}
          aria-expanded={showSettings}
        >
          <span className="tt-gear" aria-hidden>⚙</span>
          <span className="tt-spot-label">{filterLabel}</span>
          <span className="tt-spot-caret" aria-hidden>▾</span>
        </button>
        {showSettings && (
          <>
            <div className="tt-settings-scrim" onClick={() => setShowSettings(false)} />
            <div className="tt-settings" role="dialog" aria-label="Choose practice spot">
              <div className="tt-settings-head">
                <strong>Practice spot</strong>
                <span className="muted small">
                  {matchCount} spot{matchCount === 1 ? "" : "s"} match
                </span>
              </div>
              <div className="tt-set-group">
                <span className="tt-set-label">Spot type</span>
                <div className="tt-seg">
                  <button className={filter.kind === "any" ? "on" : ""} onClick={() => applyFilter({ kind: "any" })}>Any</button>
                  {kindsPresent.rfi && (
                    <button className={filter.kind === "rfi" ? "on" : ""} onClick={() => applyFilter({ kind: "rfi" })}>Open</button>
                  )}
                  {kindsPresent.defend && (
                    <button className={filter.kind === "defend" ? "on" : ""} onClick={() => applyFilter({ kind: "defend" })}>vs Open</button>
                  )}
                  {kindsPresent.vs3bet && (
                    <button className={filter.kind === "vs3bet" ? "on" : ""} onClick={() => applyFilter({ kind: "vs3bet" })}>vs 3-bet</button>
                  )}
                </div>
              </div>
              <div className="tt-set-group">
                <span className="tt-set-label">Your position</span>
                <div className="tt-seg wrap">
                  <button className={filter.hero === "any" ? "on" : ""} onClick={() => applyFilter({ hero: "any" })}>Any</button>
                  {heroOpts.map((p) => (
                    <button key={p} className={filter.hero === p ? "on" : ""} onClick={() => applyFilter({ hero: p })}>{p}</button>
                  ))}
                </div>
              </div>
              <div className="tt-set-group">
                <span className="tt-set-label">{vsLabel}</span>
                {filter.kind === "rfi" ? (
                  <span className="muted small">No opponent — you act first.</span>
                ) : (
                  <div className="tt-seg wrap">
                    <button className={filter.vs === "any" ? "on" : ""} onClick={() => applyFilter({ vs: "any" })}>Any</button>
                    {vsOpts.map((p) => (
                      <button key={p} className={filter.vs === p ? "on" : ""} onClick={() => applyFilter({ vs: p })}>{p}</button>
                    ))}
                  </div>
                )}
              </div>
              <div className="tt-settings-foot">
                <button className="chip ghost" onClick={() => applyFilter({ kind: "any", hero: "any", vs: "any" })}>Reset to random</button>
                <button className="chip on" onClick={() => setShowSettings(false)}>Done</button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* action sequence bar (GTO-Wizard style) */}
      <div className="tt-history">
        {file.positions.map((p) => {
          const a = seatAction.get(p);
          const isHero = p === sc.hero;
          return (
            <div key={p} className={`tt-chip ${a ? a.tone : isHero ? "live" : "future"}`}>
              <span className="tt-chip-pos">{p}</span>
              <span className="tt-chip-act">{a ? a.label : isHero ? "to act" : "—"}</span>
            </div>
          );
        })}
      </div>

      <div className="tt-body">
        {/* poker table */}
        <div className="tt-table-wrap">
          <div className="tt-table">
            <div className="tt-pot">
              pot {potBb(sc, file.format).toFixed(1)} bb
              <span className="muted small"> · {file.depth_bb}bb deep</span>
            </div>
            {file.positions.map((p) => {
              const isHero = p === sc.hero;
              const a = seatAction.get(p);
              const folded = a?.tone === "fold";
              const raised = a?.tone === "raise";
              const n = file.positions.length;
              const heroIdx = file.positions.indexOf(sc.hero);
              const offset = (file.positions.indexOf(p) - heroIdx + n) % n;
              const pos = seatStyle(offset, n);
              return (
                <div
                  key={p}
                  className={`tt-seat ${folded ? "folded" : ""} ${isHero ? "hero" : ""} ${
                    raised ? "raised" : ""
                  }`}
                  style={{ top: pos.top, left: pos.left }}
                >
                  <div className="tt-seat-name">
                    {p}
                    {p === "BTN" && <span className="tt-dealer">D</span>}
                  </div>
                  <div className="tt-seat-stack">{file.depth_bb}</div>
                  {raised && a?.label && (
                    <div className="tt-bet">{a.label.replace("Raise ", "").replace("All-in", "AI")}</div>
                  )}
                  {isHero && (
                    <div className="tt-hole">
                      {sortCardsDesc(hand).map((c) => (
                        <span key={c} className="tt-card" style={{ color: SUIT_CLR[suitOf(c)] }}>
                          {cardLabel(c)[0]}
                          {SUIT_SYM[suitOf(c)]}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* prompt + action buttons */}
          <div className="tt-prompt">
            {sc.kind === "rfi"
              ? `You are ${sc.hero}, first to act.`
              : sc.kind === "defend"
              ? `${sc.opener} ${bbLabel(sc.openTo ?? 2.0, file.depth_bb) === "all-in" ? "jams" : `opens to ${bbLabel(sc.openTo ?? 2.0, file.depth_bb)}`}. You are ${sc.hero}.`
              : `You (${sc.hero}) opened to ${bbLabel(sc.openTo ?? 2.0, file.depth_bb)}; ${sc.threebettor} 3-bet to ${bbLabel(sc.threeBetTo ?? 5.0, file.depth_bb)}. Action?`}{" "}
            <span className="muted">— holding a {classLabel}</span>
          </div>
          <div className="tt-actions">
            {sc.acts.map((a) => (
              <button
                key={a.key}
                className={`tt-btn ${locked && picked === a.key ? "picked" : ""} ${
                  locked && a.key === best.k ? "best" : ""
                }`}
                style={{ background: actClr(a.key, a.color) }}
                onClick={() => pick(a.key)}
                disabled={locked}
              >
                <kbd className="tt-key">{hotkey(a.key)}</kbd>
                <span>{a.label}</span>
                {locked && <span className="tt-btn-freq">{((freqs[a.key] ?? 0) * 100).toFixed(0)}%</span>}
              </button>
            ))}
          </div>
          <div className="tt-hotkeys muted small">
            {sc.acts.map((a) => (
              <span key={a.key}>
                <kbd>{hotkey(a.key)}</kbd> {a.label}
              </span>
            ))}
            <span>
              <kbd>Space</kbd> next hand
            </span>
          </div>
          {locked && (
            <div className="tt-feedback">
              {!revealed ? (
                <span className="muted">Revealed — not scored.</span>
              ) : picked === best.k ? (
                <span className="good">Optimal — GTO plays {best.k} {(best.f * 100).toFixed(0)}%.</span>
              ) : (
                <span className="meh">
                  GTO prefers {sc.acts.find((a) => a.key === best.k)?.label} ({(best.f * 100).toFixed(0)}%).
                </span>
              )}
              <button className="chip" onClick={next}>
                Next hand <kbd>Space</kbd>
              </button>
            </div>
          )}
        </div>

        {/* strategy panel (GTO-Wizard right rail) */}
        <aside className="tt-strategy">
          <div className="tt-strat-head">
            <span>Strategy</span>
            <span className="score">
              {rounds > 0 ? `${((score / rounds) * 100).toFixed(0)}%` : "—"}
              <span className="muted small"> /{rounds}</span>
            </span>
          </div>
          {locked ? (
            <>
              <div className="muted small">GTO action mix for your <strong>{classLabel}</strong></div>
              <div className="tt-strat-bars">
                {sc.acts.map((a) => {
                  const f = (freqs[a.key] ?? 0) * 100;
                  return (
                    <div className="tt-strat-row" key={a.key}>
                      <span className="tt-strat-label">{a.label}</span>
                      <div className="tt-strat-track">
                        <div className="tt-strat-fill" style={{ width: `${f}%`, background: actClr(a.key, a.color) }} />
                      </div>
                      <span className="tt-strat-pct">{f.toFixed(0)}%</span>
                    </div>
                  );
                })}
              </div>
              <div className="tt-strat-note muted small">
                {revealed
                  ? "Revealed — your choice is scored by its GTO frequency."
                  : "Revealed by request — this hand is not scored."}
              </div>
            </>
          ) : (
            <button className="tt-strat-reveal" onClick={() => setPeeked(true)}>
              <span className="tt-strat-eye" aria-hidden>👁</span>
              <span>Reveal solved strategy</span>
              <span className="muted small">Answer with A / S / D — or click to peek (unscored)</span>
            </button>
          )}
        </aside>
      </div>
    </div>
  );
}
