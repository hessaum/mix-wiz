import { useCallback, useEffect, useState } from "react";
import type { CSSProperties } from "react";
import { cardLabel, classify, suitOf, sortCardsDesc } from "../lib/cards";
import type { RangeFile, SpotKey } from "../lib/ranges";
import { SPOT_ACTIONS, SPOT_LABELS } from "../lib/ranges";

interface Props {
  range: RangeFile;
  spot: SpotKey;
}

function dealHand(): number[] {
  const hand: number[] = [];
  while (hand.length < 5) {
    const c = Math.floor(Math.random() * 52);
    if (!hand.includes(c)) hand.push(c);
  }
  return hand;
}

// Sampling weight for the trainer: how worth-practicing a class's decision is.
// Combines two signals so the deal is distributed across practical EV decisions:
//   • non-fold mass — automatic folds (trash) carry almost no weight, so the
//     ~50% of combos that just fold rarely appear (the user's explicit ask);
//   • mixedness — when a class genuinely splits its action (e.g. 3-bet/call/fold,
//     jam/fold), it is the most instructive, so weight it highest.
// A pure open keeps moderate weight (it is still a real "enter the pot" decision),
// while a pure fold is suppressed. Returns a raw weight ≥ 0; caller adds a floor.
function decisionWeight(freqs: Record<string, number>, keys: string[]): number {
  let maxf = 0;
  let total = 0;
  for (const k of keys) {
    const v = freqs[k] ?? 0;
    total += v;
    if (v > maxf) maxf = v;
  }
  if (total <= 0) return 0; // no data for this class
  const fold = (freqs["fold"] ?? 0) / total;
  const nonFold = 1 - fold; // 0 for a pure fold, 1 for never-fold
  const mixed = 1 - maxf / total; // 0 for any pure action, up to ~1 for an even split
  return nonFold + mixed;
}

const SUIT_SYM = ["♣", "♦", "♥", "♠"];
// Card ink comes from the .card-face.suit-N classes (trainer.css), which derive
// per-suit colors from the --suit-* tokens so the 2-/4-color deck toggle keeps
// working and black suits stay legible on the near-white face.

export function Quiz({ range, spot }: Props) {
  const actions = SPOT_ACTIONS[spot];
  const actionKeys = actions.map((a) => a.key);
  const [focusDecisions, setFocusDecisions] = useState(true);
  const [hand, setHand] = useState<number[]>(() => dealHand());
  const [revealed, setRevealed] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [score, setScore] = useState(0);
  const [rounds, setRounds] = useState(0);

  const slug = classify(hand);
  const freqs = range.ranges[spot]?.[slug] ?? {};

  // Deal a hand, biasing toward decision-rich spots when focus is on. Weighted
  // reservoir sampling over candidates: weight = floor + interest, so near-pure
  // automatic decisions (mostly trash folds) appear rarely but never fully vanish.
  const dealNext = useCallback((): number[] => {
    const hasData = (h: number[]) =>
      Object.keys(range.ranges[spot]?.[classify(h)] ?? {}).length > 0;
    if (!focusDecisions) {
      let h = dealHand();
      for (let g = 0; g < 40 && !hasData(h); g++) h = dealHand();
      return h;
    }
    const FLOOR = 0.05;
    const N = 64;
    let best: number[] | null = null;
    let bestKey = -1;
    let fallback: number[] | null = null;
    for (let i = 0; i < N; i++) {
      const h = dealHand();
      const f = range.ranges[spot]?.[classify(h)];
      if (!f || Object.keys(f).length === 0) continue;
      fallback = h;
      const w = FLOOR + decisionWeight(f, actionKeys);
      // Efraimidis–Spirakis weighted reservoir: pick max of rand^(1/w).
      const key = Math.pow(Math.random(), 1 / w);
      if (key > bestKey) {
        bestKey = key;
        best = h;
      }
    }
    return best ?? fallback ?? dealHand();
  }, [range, spot, focusDecisions, actionKeys]);

  const next = useCallback(() => {
    setHand(dealNext());
    setRevealed(false);
    setPicked(null);
  }, [dealNext]);

  // reset the round when the spot/range/focus changes
  useEffect(() => {
    next();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range.format, range.depth_bb, spot, focusDecisions]);

  function pick(action: string) {
    if (revealed) return;
    setPicked(action);
    setRevealed(true);
    setRounds((r) => r + 1);
    setScore((s) => s + (freqs[action] ?? 0)); // EV captured = GTO freq of chosen action
  }

  const best = actions.reduce(
    (acc, a) => ((freqs[a.key] ?? 0) > acc.f ? { k: a.key, f: freqs[a.key] ?? 0 } : acc),
    { k: "", f: -1 }
  );
  const classLabel = range.classes.find((c) => c.slug === slug)?.label ?? slug;

  return (
    <div className="quiz">
      <div className="quiz-head">
        <div className="quiz-meta">
          <div className="quiz-title">
            {SPOT_LABELS[spot]} <span className="muted">· {range.format.toUpperCase()} {range.depth_bb}bb</span>
          </div>
          <div className="muted small">Pick the action you'd take. Score = GTO frequency of your choice.</div>
          <label className="quiz-focus">
            <input
              type="checkbox"
              checked={focusDecisions}
              onChange={(e) => setFocusDecisions(e.target.checked)}
            />
            Focus on real decisions (down-weight automatic folds)
          </label>
        </div>
        <div className="quiz-hud">
          <div className="hud-chip">
            <span className="hud-label">Score</span>
            <span className="hud-value">{rounds > 0 ? `${((score / rounds) * 100).toFixed(0)}%` : "—"}</span>
          </div>
          <div className="hud-chip plain">
            <span className="hud-label">Hands</span>
            <span className="hud-value">{rounds}</span>
          </div>
        </div>
      </div>

      <div className="cards">
        {sortCardsDesc(hand).map((c) => (
          <div key={c} className={`card-face suit-${suitOf(c)}`}>
            <span className="rank">{cardLabel(c)[0]}</span>
            <span className="suit">{SUIT_SYM[suitOf(c)]}</span>
          </div>
        ))}
      </div>
      <div className="quiz-class">classified as <strong>{classLabel}</strong></div>

      <div className="quiz-actions">
        {actions.map((a) => (
          <button
            key={a.key}
            className={`action-btn ${revealed && picked === a.key ? "picked" : ""} ${
              revealed && a.key === best.k ? "best" : ""
            }`}
            style={{ ["--ac"]: a.color } as CSSProperties}
            onClick={() => pick(a.key)}
            disabled={revealed}
          >
            {a.label}
            {revealed && (
              <span className="freq">{((freqs[a.key] ?? 0) * 100).toFixed(0)}%</span>
            )}
          </button>
        ))}
      </div>

      {revealed && (
        <div className="quiz-feedback">
          {picked === best.k ? (
            <span className="good">Best choice — GTO plays it {(best.f * 100).toFixed(0)}%.</span>
          ) : (
            <span className="meh">
              GTO leans {actions.find((a) => a.key === best.k)?.label} ({(best.f * 100).toFixed(0)}%).
              You captured {((freqs[picked ?? ""] ?? 0) * 100).toFixed(0)}%.
            </span>
          )}
          <button className="chip" onClick={next}>
            Next hand →
          </button>
        </div>
      )}
    </div>
  );
}
