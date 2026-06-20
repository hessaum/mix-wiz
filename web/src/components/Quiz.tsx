import { useCallback, useEffect, useState } from "react";
import { cardLabel, classify, suitOf } from "../lib/cards";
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

const SUIT_SYM = ["♣", "♦", "♥", "♠"];
const SUIT_CLR = ["#9aa7bd", "#5aa0ff", "#ff6b81", "#e8edf5"];

export function Quiz({ range, spot }: Props) {
  const actions = SPOT_ACTIONS[spot];
  const [hand, setHand] = useState<number[]>(() => dealHand());
  const [revealed, setRevealed] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [score, setScore] = useState(0);
  const [rounds, setRounds] = useState(0);

  const slug = classify(hand);
  const freqs = range.ranges[spot]?.[slug] ?? {};

  const next = useCallback(() => {
    // redeal until we hit a hand whose spot has data
    let h = dealHand();
    let guard = 0;
    while (Object.keys(range.ranges[spot]?.[classify(h)] ?? {}).length === 0 && guard < 20) {
      h = dealHand();
      guard++;
    }
    setHand(h);
    setRevealed(false);
    setPicked(null);
  }, [range, spot]);

  // reset the round when the spot/range changes
  useEffect(() => {
    next();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range.format, range.depth_bb, spot]);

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
        <div>
          <div className="muted">{SPOT_LABELS[spot]} · {range.format.toUpperCase()} {range.depth_bb}bb</div>
          <div className="muted small">Pick the action you'd take. Score = GTO frequency of your choice.</div>
        </div>
        <div className="score">
          {rounds > 0 ? `${((score / rounds) * 100).toFixed(0)}%` : "—"}
          <span className="muted small"> over {rounds}</span>
        </div>
      </div>

      <div className="cards">
        {hand.map((c) => (
          <div key={c} className="card-face" style={{ color: SUIT_CLR[suitOf(c)] }}>
            <span>{cardLabel(c)[0]}</span>
            <span className="suit">{SUIT_SYM[suitOf(c)]}</span>
          </div>
        ))}
      </div>
      <div className="muted center">classified as <strong>{classLabel}</strong></div>

      <div className="quiz-actions">
        {actions.map((a) => (
          <button
            key={a.key}
            className={`action-btn ${revealed && picked === a.key ? "picked" : ""} ${
              revealed && a.key === best.k ? "best" : ""
            }`}
            style={{ borderColor: a.color }}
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
