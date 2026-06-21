import { useCallback, useEffect, useState } from "react";
import { cardLabel, classify, suitOf } from "../lib/cards";
import type { SixMaxFile } from "../lib/ranges";
import { RFI_ACTIONS, RESPONSE_ACTIONS } from "../lib/ranges";

interface Props {
  file: SixMaxFile;
}

const SUIT_SYM = ["♣", "♦", "♥", "♠"];
const SUIT_CLR = ["#9aa7bd", "#5aa0ff", "#ff6b81", "#e8edf5"];

function deal(): number[] {
  const h: number[] = [];
  while (h.length < 5) {
    const c = Math.floor(Math.random() * 52);
    if (!h.includes(c)) h.push(c);
  }
  return h;
}

interface Scenario {
  kind: "rfi" | "defend";
  table: Record<string, Record<string, number>>;
  actions: { key: string; label: string; color: string }[];
  prompt: string;
}

// Build a random scenario from the solved file: either an RFI for some opening
// position, or a defending spot (responder facing a single open).
function pickScenario(file: SixMaxFile): Scenario {
  const rfiPositions = file.positions.filter((p) => file.rfi[p]);
  const vsKeys = Object.keys(file.vs_open);
  if (Math.random() < 0.5 && rfiPositions.length) {
    const pos = rfiPositions[Math.floor(Math.random() * rfiPositions.length)];
    return {
      kind: "rfi",
      table: file.rfi[pos],
      actions: RFI_ACTIONS,
      prompt: `You are ${pos}, first in. Action?`,
    };
  }
  const key = vsKeys[Math.floor(Math.random() * vsKeys.length)];
  const [opener, responder] = key.split("_v_");
  return {
    kind: "defend",
    table: file.vs_open[key],
    actions: RESPONSE_ACTIONS,
    prompt: `${opener} opens 2.5. You are ${responder}. Action?`,
  };
}

export function SixMaxTrainer({ file }: Props) {
  const [hand, setHand] = useState<number[]>(() => deal());
  const [scenario, setScenario] = useState<Scenario>(() => pickScenario(file));
  const [revealed, setRevealed] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [score, setScore] = useState(0);
  const [rounds, setRounds] = useState(0);

  const slug = classify(hand);
  const freqs = scenario.table[slug] ?? {};

  const next = useCallback(() => {
    // redeal + new scenario, ensuring the class has data in that spot
    let h = deal();
    let sc = pickScenario(file);
    let guard = 0;
    while (Object.keys(sc.table[classify(h)] ?? {}).length === 0 && guard < 30) {
      h = deal();
      sc = pickScenario(file);
      guard++;
    }
    setHand(h);
    setScenario(sc);
    setRevealed(false);
    setPicked(null);
  }, [file]);

  // reset when the underlying file (depth/format) changes
  useEffect(() => {
    next();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file.format, file.depth_bb]);

  function pick(action: string) {
    if (revealed) return;
    setPicked(action);
    setRevealed(true);
    setRounds((r) => r + 1);
    setScore((s) => s + (freqs[action] ?? 0));
  }

  const best = scenario.actions.reduce(
    (acc, a) => ((freqs[a.key] ?? 0) > acc.f ? { k: a.key, f: freqs[a.key] ?? 0 } : acc),
    { k: "", f: -1 }
  );
  const classLabel = file.classes.find((c) => c.slug === slug)?.label ?? slug;

  return (
    <div className="quiz">
      <div className="quiz-head">
        <div>
          <div className="muted">{scenario.prompt}</div>
          <div className="muted small">
            6-max · {file.format.toUpperCase()} {file.depth_bb}bb · pick the GTO action
          </div>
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
      <div className="muted center">
        classified as <strong>{classLabel}</strong>
      </div>

      <div className="quiz-actions">
        {scenario.actions.map((a) => (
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
            {revealed && <span className="freq">{((freqs[a.key] ?? 0) * 100).toFixed(0)}%</span>}
          </button>
        ))}
      </div>

      {revealed && (
        <div className="quiz-feedback">
          {picked === best.k ? (
            <span className="good">Best choice — GTO plays it {(best.f * 100).toFixed(0)}%.</span>
          ) : (
            <span className="meh">
              GTO leans {scenario.actions.find((a) => a.key === best.k)?.label} (
              {(best.f * 100).toFixed(0)}%). You captured {((freqs[picked ?? ""] ?? 0) * 100).toFixed(0)}%.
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
