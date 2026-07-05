import { useCallback, useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import type { TdSummary, ClassExamples } from "../lib/ranges";
import { loadClassExamples, postTierLabel } from "../lib/ranges";
import { parseHand, rankOf, suitOf } from "../lib/cards";
import { ACT_LABEL, STREET_LABEL, actColor } from "./TripleDrawView";

interface Props {
  summary: TdSummary;
}

const SUIT_SYM = ["♣", "♦", "♥", "♠"];
const SUIT_CLR = ["var(--suit-c)", "var(--suit-d)", "var(--suit-h)", "var(--suit-s)"];
const RANK = ["", "", "2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K", "A"];

function MiniHand({ hand }: { hand: string }) {
  const cards = parseHand(hand) ?? [];
  if (!cards.length) return <span className="td-mini-hand">{hand}</span>;
  return (
    <span className="td-mini-hand">
      {cards.map((c, i) => (
        <span key={i} style={{ color: SUIT_CLR[suitOf(c)] }}>
          {RANK[rankOf(c)]}
          {SUIT_SYM[suitOf(c)]}
        </span>
      ))}
    </span>
  );
}

// How worth-practicing a class's decision is on this street: down-weight pure
// actions (nothing to learn) and pure folds, up-weight genuine mixes. Mirrors the
// heads-up Quiz's decisionWeight so the deal lands on instructive spots.
function decisionWeight(row: Record<string, number>, actions: string[]): number {
  let maxf = 0;
  let total = 0;
  for (const a of actions) {
    const v = row[a] ?? 0;
    total += v;
    if (v > maxf) maxf = v;
  }
  if (total <= 0) return 0;
  const fold = (row["fold"] ?? 0) / total;
  return 1 - fold + (1 - maxf / total);
}

/**
 * Fixed-limit triple-draw quiz, the single-player analog of the multiway
 * TableTrainer: it poses a real solved decision (a hand class on a given street)
 * and scores the action you pick by its GTO frequency. Works for both preflop hand
 * classes (with example holdings) and post-draw made-hand tiers.
 */
export function TripleDrawTrainer({ summary }: Props) {
  const [examples, setExamples] = useState<ClassExamples>({});
  useEffect(() => {
    loadClassExamples().then(setExamples).catch(() => {});
  }, []);

  // All quizzable (street, class) spots with a decision-richness weight.
  const pool = useMemo(() => {
    const items: { si: number; slug: string; w: number }[] = [];
    summary.streets.forEach((st, si) => {
      if (st.actions.length < 2) return; // skip degenerate pat-only draw streets
      for (const slug of Object.keys(st.rows)) {
        const w = 0.05 + decisionWeight(st.rows[slug], st.actions);
        if (w > 0) items.push({ si, slug, w });
      }
    });
    return items;
  }, [summary]);

  const pickIdx = useCallback(() => {
    // Efraimidis–Spirakis weighted reservoir: pick max of rand^(1/w).
    let best = 0;
    let bestKey = -1;
    for (let i = 0; i < pool.length; i++) {
      const key = Math.pow(Math.random(), 1 / pool[i].w);
      if (key > bestKey) {
        bestKey = key;
        best = i;
      }
    }
    return best;
  }, [pool]);

  const [cur, setCur] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [score, setScore] = useState(0);
  const [rounds, setRounds] = useState(0);

  const next = useCallback(() => {
    setCur(pickIdx());
    setRevealed(false);
    setPicked(null);
  }, [pickIdx]);

  // reset when the solution changes (game/format/depth)
  useEffect(() => {
    setScore(0);
    setRounds(0);
    next();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summary]);

  const item = pool[cur];
  const street = item ? summary.streets[item.si] : null;
  const row = street && item ? street.rows[item.slug] ?? {} : {};
  const actions = street ? street.actions : [];

  const doPick = useCallback(
    (a: string) => {
      if (revealed) return;
      setPicked(a);
      setRevealed(true);
      setRounds((r) => r + 1);
      setScore((s) => s + (row[a] ?? 0));
    },
    [revealed, row]
  );

  // hotkeys: number keys pick the nth action; Space/Enter advances after reveal.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t && /^(input|select|textarea)$/i.test(t.tagName)) return;
      if (e.key === " " || e.key === "Enter") {
        if (revealed) {
          e.preventDefault();
          next();
        }
        return;
      }
      const n = parseInt(e.key, 10);
      if (!revealed && n >= 1 && n <= actions.length) doPick(actions[n - 1]);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [revealed, actions, doPick, next]);

  if (!pool.length || !street || !item) {
    return <div className="muted">No quizzable spots in this solution.</div>;
  }

  const label =
    street.space === "pre"
      ? summary.pre_classes.find((c) => c.slug === item.slug)?.label ?? item.slug
      : postTierLabel(summary.game, parseInt(item.slug.replace(/^m/, ""), 10), item.slug);
  const ex = street.space === "pre" ? (examples[summary.game]?.[item.slug] ?? []).slice(0, 3) : [];

  const best = actions.reduce(
    (acc, a) => ((row[a] ?? 0) > acc.f ? { k: a, f: row[a] ?? 0 } : acc),
    { k: "", f: -1 }
  );

  return (
    <div className="quiz td-trainer">
      <div className="quiz-head">
        <div className="quiz-meta">
          <div className="quiz-title">
            {summary.game.toUpperCase()} <span className="muted">· {summary.format.toUpperCase()} {summary.depth_bb}bb · fixed-limit</span>
          </div>
          <div className="muted small">
            Pick the GTO action for this hand on this street. Score = GTO frequency of your choice. Keys 1–
            {actions.length}, Space = next.
          </div>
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

      <div className="td-spot">{STREET_LABEL[street.key] ?? street.key}</div>

      <div className="td-quiz-hand">
        <div className="muted small">You hold</div>
        <div className="td-quiz-class">{label}</div>
        {ex.length > 0 && (
          <div className="td-quiz-examples">
            {ex.map((h) => (
              <MiniHand key={h} hand={h} />
            ))}
          </div>
        )}
      </div>

      <div className="quiz-actions">
        {actions.map((a, i) => (
          <button
            key={a}
            className={`action-btn ${revealed && picked === a ? "picked" : ""} ${
              revealed && a === best.k ? "best" : ""
            }`}
            style={{ ["--ac"]: actColor(a) } as CSSProperties}
            onClick={() => doPick(a)}
            disabled={revealed}
          >
            <span className="td-key">{i + 1}</span> {ACT_LABEL[a] ?? a}
            {revealed && <span className="freq">{((row[a] ?? 0) * 100).toFixed(0)}%</span>}
          </button>
        ))}
      </div>

      {revealed && (
        <div className="quiz-feedback">
          {picked === best.k ? (
            <span className="good">Best choice — GTO plays it {(best.f * 100).toFixed(0)}%.</span>
          ) : (
            <span className="meh">
              GTO leans {ACT_LABEL[best.k] ?? best.k} ({(best.f * 100).toFixed(0)}%). You captured{" "}
              {((row[picked ?? ""] ?? 0) * 100).toFixed(0)}%.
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
