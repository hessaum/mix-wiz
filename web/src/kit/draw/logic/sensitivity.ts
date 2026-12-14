// Opponent-draw sensitivity (SPEC §2.5.6). Pure.
// At an IP draw node the class's Pat % is read in each of the four sibling subtrees (vs the OOP player's Pat / D1 / D2 /
// D3). The auto sentence comes from the lowest class with ≥ 50 % Pat per opponent count, walking down from the strongest
// class ("Pats 10-low or better vs D2; 9-low or better vs D1").
import type { NodeView, PathStep, TreeAdapter } from '../../../contracts/node.ts';
import { actionIndexOfCount, childNode, countOfAction, drawShort, drawSituation, type DrawCount } from './draws.ts';

export interface SiblingRead {
  k: DrawCount;
  nodeId: string | null;          // the sibling IP draw node (null = not in the tree)
  prob: number | null;            // P(OOP draws k), null when unknown
  /** Pat share per row of the sibling (null = row off / not in range there). */
  pat: (number | null)[];
}

export interface SensitivityModel {
  oopLabel: string;
  ipLabel: string;
  rows: { key: string; label: string }[];
  siblings: SiblingRead[];
}

const ROW_ON = 0.005;

/** Reads the four sibling IP draw nodes of the current IP draw node. Null when not at an IP draw node. */
export function readSiblings(
  adapter: Pick<TreeAdapter, 'node'>, path: readonly PathStep[], node: NodeView, probs: (number | null)[] | null,
): SensitivityModel | null {
  const sit = drawSituation(adapter, path, node);
  if (sit.kind !== 'ip-draw' || !sit.round) return null;
  const oopNode = adapter.node(sit.round.oop.nodeId);
  if (!oopNode) return null;
  const rows = node.rows.map((r) => ({ key: r.key, label: r.label }));
  const siblings: SiblingRead[] = ([0, 1, 2, 3] as DrawCount[]).map((k) => {
    const ai = actionIndexOfCount(oopNode, k);
    const id = ai >= 0 ? childNode(adapter, oopNode.id, ai) : null;
    const sib = id ? adapter.node(id) : null;
    const pat = rows.map((r) => {
      if (!sib) return null;
      const ri = sib.rows.findIndex((x) => x.key === r.key);
      if (ri < 0) return null;
      const row = sib.strategy[ri] ?? [];
      if (sib.rowStatus[ri] === 'off' || sib.rowStatus[ri] === 'impossible' || Math.max(0, ...row) <= ROW_ON) return null;
      const pi = sib.actions.findIndex((a) => countOfAction(a) === 0);
      return pi >= 0 ? row[pi] ?? 0 : 0;
    });
    return { k, nodeId: id, prob: probs?.[k] ?? null, pat };
  });
  return { oopLabel: oopNode.actor?.label ?? 'BB', ipLabel: node.actor?.label ?? 'LP', rows, siblings };
}

/** "Pat 10" → "10-low"; other labels unchanged (used in the sentence). */
export function sentenceLabel(label: string): string {
  const m = /^pat\s*([0-9]+|[TJQKA])$/i.exec(label.trim());
  return m ? `${m[1]}-low` : label;
}

/** Index of the weakest class of the leading run (from the strongest down) with Pat ≥ 0.5; −1 when the top on-row is < 0.5. */
export function lowestPatting(pat: readonly (number | null)[]): number {
  let last = -1;
  for (let i = 0; i < pat.length; i++) {
    const p = pat[i];
    if (p == null) continue;           // not in range there: skip
    if (p >= 0.5) last = i;
    else break;
  }
  return last;
}

/** The auto sentence, e.g. "Pats 10-low or better vs D2; 9-low or better vs D1". Probability-0 siblings are skipped. */
export function sensitivitySentence(m: SensitivityModel): string | null {
  const parts: string[] = [];
  for (const s of m.siblings) {
    if (!s.nodeId || s.prob === 0) continue;
    const i = lowestPatting(s.pat);
    parts.push(i < 0 ? `never pats vs ${drawShort(s.k)}` : `${sentenceLabel(m.rows[i].label)} or better vs ${drawShort(s.k)}`);
  }
  if (!parts.length) return null;
  const first = parts[0].startsWith('never') ? `${m.ipLabel} ${parts[0]}` : `Pats ${parts[0]}`;
  return [first, ...parts.slice(1)].join('; ');
}
