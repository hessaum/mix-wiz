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

function pickScenario(file: SixMaxFile): Scenario {
  const rfiPositions = file.positions.filter((p) => file.rfi[p]);
  const vsKeys = Object.keys(file.vs_open);
  const vs3Keys = file.vs_3bet ? Object.keys(file.vs_3bet) : [];
  const order = file.positions; // UTG..BB action order
  const r = Math.random();

  // ~40% RFI, ~40% defend, ~20% vs-3bet (the deeper preflop layer)
  if (r < 0.4 && rfiPositions.length) {
    const hero = rfiPositions[Math.floor(Math.random() * rfiPositions.length)];
    const heroIdx = order.indexOf(hero);
    const actions = order
      .slice(0, heroIdx)
      .map((seat) => ({ seat, label: "Fold", tone: "fold" as const }));
    return { hero, actions, table: file.rfi[hero], acts: RFI_ACTIONS, kind: "rfi" };
  }
  if (r < 0.8 || vs3Keys.length === 0) {
    const key = vsKeys[Math.floor(Math.random() * vsKeys.length)];
    const [opener, hero] = key.split("_v_");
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
    return { hero, actions, table: file.vs_open[key], acts: RESPONSE_ACTIONS, kind: "defend", opener, openTo };
  }
  // vs-3bet: hero = opener, faces a 3-bet from the 3-bettor (BB), now acts
  const key = vs3Keys[Math.floor(Math.random() * vs3Keys.length)];
  const [hero, threebettor] = key.split("_v_");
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
    table: file.vs_3bet![key],
    acts: FOURBET_ACTIONS,
    kind: "vs3bet",
    opener: hero,
    threebettor,
    openTo,
    threeBetTo,
  };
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
function dealForScenario(file: SixMaxFile, examples: ClassExamples): Deal {
  const gameEx = examples[file.game ?? "deuce"] ?? {};
  for (let i = 0; i < 12; i++) {
    const sc = pickScenario(file);
    const slug = pickWeightedClass(file, sc.table, gameEx);
    if (slug) {
      const list = gameEx[slug];
      const hstr = list[Math.floor(Math.random() * list.length)];
      const hand = parseHand(hstr);
      if (hand) return { hand, slug, sc };
    }
  }
  // Fallback (shouldn't happen): random deal classified the legacy way.
  const sc = pickScenario(file);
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

  useEffect(() => {
    loadClassExamples().then(setExamples).catch(() => setExamples({}));
  }, []);

  const next = useCallback(() => {
    if (!examples) return;
    setD(dealForScenario(file, examples));
    setRevealed(false);
    setPeeked(false);
    setPicked(null);
  }, [file, examples]);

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
  }, [examples, file.format, file.depth_bb, file.game]);

  // GTO-Wizard-style hotkeys: A = raise, S = call, D = fold, Space = next/skip.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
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
  }, [d, revealed, peeked, pick, next]);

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

  return (
    <div className="tt">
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
