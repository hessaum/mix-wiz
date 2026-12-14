// PublicDrawBanner text (SPEC §2.5.2). Pure.
//   OOP draw node: "BB declares first. LP sees this."
//   IP draw node:  "BB drew 2. LP draws in position."
//   Post-draw:     "BB drew 2 · LP stood pat"
import type { NodeInfo } from '../../../contracts/node.ts';

/** "drew **2**" / "stood **pat**" as parts. */
function drew(k: number): BannerPart[] {
  return k === 0 ? [{ text: 'stood ' }, { text: 'pat', strong: true }] : [{ text: 'drew ' }, { text: String(k), strong: true }];
}

/** One run of the banner; `strong` parts are the public counts. */
export interface BannerPart { text: string; strong?: boolean }

type Hist = NodeInfo['drawHistory'][number];

function opponentOf(info: NodeInfo): Hist | null {
  const me = info.node.actor?.seat;
  return info.drawHistory.find((h) => h.seat !== me) ?? null;
}
function selfOf(info: NodeInfo): Hist | null {
  const me = info.node.actor?.seat;
  return info.drawHistory.find((h) => h.seat === me) ?? null;
}

/** The seat that draws first in a round (OOP): the actor when OOP, else the other player. */
function oopFirst(info: NodeInfo): [Hist | null, Hist | null] {
  const self = selfOf(info);
  const opp = opponentOf(info);
  return info.position === 'IP' ? [opp, self] : [self, opp];
}

export function bannerParts(info: NodeInfo): BannerPart[] | null {
  const node = info.node;
  if (node.kind === 'terminal') return null;
  const isDraw = node.actions.length > 0 && node.actions.every((a) => a.family === 'draw');
  const self = selfOf(info);
  const opp = opponentOf(info);
  const actor = node.actor?.label ?? info.actorLabel;
  if (isDraw) {
    const mine = self?.draws.length ?? 0;
    const theirs = opp?.draws.length ?? 0;
    if (opp && theirs > mine) {
      const k = opp.draws[opp.draws.length - 1];
      return [{ text: `${opp.label} ` }, ...drew(k), { text: `. ${actor} draws in position.` }];
    }
    const other = opp?.label ?? (actor === 'BB' ? 'LP' : 'BB');
    return [{ text: `${actor} declares first. ${other} sees this.` }];
  }
  const [first, second] = oopFirst(info);
  const parts: BannerPart[] = [];
  for (const h of [first, second]) {
    if (!h || h.draws.length === 0) continue;
    if (parts.length) parts.push({ text: ' · ' });
    parts.push({ text: `${h.label} ` }, ...drew(h.draws[h.draws.length - 1]));
  }
  if (!parts.length) return null;
  const rounds = Math.max(first?.draws.length ?? 0, second?.draws.length ?? 0);
  if (rounds > 1) parts.unshift({ text: `Draw ${rounds}: ` });
  return parts;
}

export function bannerText(info: NodeInfo): string | null {
  const p = bannerParts(info);
  return p ? p.map((x) => x.text).join('') : null;
}
