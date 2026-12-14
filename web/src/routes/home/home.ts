// Pure helpers of the Home page (first-run rule, family entry solutions, Continue-card labels). Owner: WP7.
import type { Family, GameSlug, SolutionId } from '../../contracts/ids.ts';
import type { Memory } from '../../contracts/prefs.ts';
import type { Route, StudyQuery } from '../../contracts/route.ts';
import type { SessionRecord } from '../../contracts/practice.ts';
import { CLASS_CATALOG } from '../../domain/classes.ts';
import { defaultHuSrc, gameLabel } from '../../domain/games.ts';

/** First run: nothing studied, no Lab run, and only shell pages visited so far. */
export function isFirstRun(m: Memory): boolean {
  return Object.keys(m.lastByFamily).length === 0 && !m.lastLab && ['', 'home', 'library', 'settings'].includes(m.lastArea);
}

export function familySolution(f: Family, game: GameSlug): SolutionId {
  switch (f) {
    case 'hu': return { family: 'hu', game, fmt: 'cash', depth: 100, src: defaultHuSrc(game, 'cash', 100) };
    case 'mw': return { family: 'mw', game, fmt: 'cash', depth: 100, seats: 6 };
    case 'rc': return { family: 'rc', game, fmt: 'cash', depth: 100 };
    case 'td': return { family: 'td', game, fmt: 'cash', depth: 100 };
  }
}

/** Study route of a spot (Strategy tab, line `tokens`, optional pinned row). Kept here rather than imported from
 *  `@kit/reports` so the static Home chunk does not pull the reports kit (SPEC §7.4). HU without `src` opens the full tree. */
export function studyRoute(sol: SolutionId, tokens: readonly string[], row?: string | null): Route {
  const q: StudyQuery = { line: [...tokens], tab: 'strategy', view: 's', mode: null, scale: null };
  if (row) q.pinnedRow = row;
  return { area: 'study', sol: sol.family === 'hu' && !sol.src ? { ...sol, src: 'full' } : sol, q };
}

/** Human label of a stored Study hash (`#/study/hu/deuce/cash-100?...&n=r-c-d2`): title, raw line, readable line. */
export function describeStudyHash(hash: string): { title: string; line: string; lineText: string } {
  const [path, query = ''] = hash.replace(/^#\/?/, '').split('?');
  const seg = path.split('/');
  const q = new URLSearchParams(query);
  const family = (seg[1] ?? 'hu') as Family;
  const game = seg[2] as GameSlug | undefined;
  const fmtDepth = seg[3] ?? '';
  const [fmt, depth] = fmtDepth.split('-');
  const seats = seg[4] ? ` · ${seg[4]}` : '';
  const src = family === 'hu' && q.get('src') ? ` · ${q.get('src') === 'full' ? 'Full hand' : 'Preflop + draw'}` : '';
  const title = `${game ? gameLabel(game) : ''} · ${fmt === 'mtt' ? 'MTT' : 'Cash'} ${depth ?? ''}bb${seats}${src}`;
  const n = q.get('n');
  const tokens = n ? n.split('-').filter(Boolean) : [];
  return { title, line: n ?? 'root', lineText: describeLine(family, tokens) };
}

const ACTION_WORD: Record<string, string> = { f: 'Fold', x: 'Check', c: 'Call', l: 'Limp', a: 'All-in', p: 'Pat' };

/**
 * A readable line for a Continue card, e.g. `r-c-d2` → "LP Open › BB Call › BB Draw 2" (hu / rc: LP then BB preflop,
 * BB first after the draw; td: SB / BB, `c` first is a complete; mw: "Folds to CO › CO Raise 3 › Call").
 * At most `max` steps are shown (the earlier ones collapse to "…").
 */
export function describeLine(family: Family, tokens: readonly string[], max = 4): string {
  if (!tokens.length) return 'Root (first decision)';
  const steps: string[] = [];
  if (family === 'mw') {
    let actor: string | null = null;
    for (const t of tokens) {
      const pos = /^@([A-Z][A-Z0-9]*)$/.exec(t);
      if (pos) { actor = pos[1]; steps.push(`Folds to ${actor}`); continue; }
      const r = /^r(\d+(?:\.\d+)?)?$/.exec(t);
      const word = r ? `Raise${r[1] ? ` ${r[1]}` : ''}` : ACTION_WORD[t] ?? t;
      steps.push(actor ? `${actor} ${word}` : word);
      actor = null;
    }
  } else {
    const names = family === 'td' ? ['SB', 'BB'] : ['LP', 'BB'];
    let phase = 'pre' as 'pre' | 'draw' | 'bet';
    let actor = 0;
    let raises = 0;
    let acted = 0;
    let open = false; // a bet / raise is pending on this betting street
    let draws = 0;
    let round = 0;
    for (const t of tokens) {
      const who = names[actor];
      if (phase === 'draw') {
        const d = /^d([123])$/.exec(t);
        steps.push(`${who} ${t === 'p' ? 'Pat' : d ? `Draw ${d[1]}` : t}`);
        draws++;
        actor = 1 - actor;
        if (draws >= 2) { phase = 'bet'; actor = 1; acted = 0; raises = 0; open = false; }
        continue;
      }
      let word: string;
      const r = /^r(\d+(?:\.\d+)?)?$/.exec(t);
      if (r) {
        word = phase === 'pre' && raises === 0 ? (acted === 0 ? (family === 'td' ? 'Raise' : 'Open') : 'Raise') : raises === 1 && phase === 'pre' ? '3-bet' : raises === 2 && phase === 'pre' ? '4-bet' : 'Raise';
        raises++; open = true;
      } else if (/^b(\d+)?$/.test(t)) { word = 'Bet'; raises++; open = true; }
      else if (t === 'c' && phase === 'pre' && family === 'td' && acted === 0) { word = 'Complete'; }
      else word = ACTION_WORD[t] ?? t;
      steps.push(`${who} ${word}`);
      acted++;
      if (t === 'f') break;
      const closes = (t === 'c' && open) || (t === 'x' && (phase === 'pre' || acted >= 2));
      if (t === 'a') { open = true; raises++; }
      actor = 1 - actor;
      if (closes && (phase === 'pre' || round < (family === 'td' ? 3 : 1))) { phase = 'draw'; actor = 1; draws = 0; raises = 0; acted = 0; open = false; round++; }
    }
  }
  return steps.length > max ? `… › ${steps.slice(-max).join(' › ')}` : steps.join(' › ');
}

/** "Pat 8 vs 1-card draw to 7" + "2-7 · Equity" from a stored Lab hash. */
export function describeLabHash(hash: string): { title: string; sub: string } {
  const [path, query = ''] = hash.replace(/^#\/?/, '').split('?');
  const page = path.split('/')[1] ?? 'equity';
  const q = new URLSearchParams(query);
  const game = (q.get('g') ?? 'deuce') as GameSlug;
  const cls = CLASS_CATALOG[game] ?? [];
  const player = (spec: string | null): string | null => {
    if (!spec) return null;
    const body = spec.split('~')[0];
    const m = /^([ch]):(.*)$/.exec(body);
    if (!m) return body || null;
    if (m[1] === 'h') return m[2].replace('/', ' / ');
    const slugs = m[2].split(',').filter(Boolean);
    const labels = slugs.map((x) => cls.find((c) => c.slug === x)?.label ?? x);
    return labels.length > 2 ? `${labels.slice(0, 2).join(' / ')} +${labels.length - 2}` : labels.join(' / ');
  };
  const players = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'].map((k) => player(q.get(k))).filter((x): x is string => !!x);
  const pageLabel = page === 'outcomes' ? 'Draw outcomes' : page === 'classeq' ? 'Class equity' : 'Equity';
  const title = players.length ? `${players.slice(0, 2).join(' vs ')}${players.length > 2 ? ` +${players.length - 2}` : ''}` : pageLabel;
  return { title, sub: `${gameLabel(game)} · ${pageLabel}` };
}

/** Progress of a drill from its sessions (newest first): sessions, hands played, last session's average score. */
export function drillProgress(sessions: readonly SessionRecord[]): { sessions: number; hands: number; lastScore: number | null; lastHands: number; planned: number } | null {
  if (!sessions.length) return null;
  const last = sessions[0];
  const graded = last.graded.ev + last.graded.freq;
  return {
    sessions: sessions.length, hands: sessions.reduce((a, x) => a + (x.hands ?? 0), 0),
    lastScore: graded > 0 ? Math.round(last.scoreSum / graded) : null, lastHands: last.hands, planned: last.drill.mode.handsPerSession ?? 0,
  };
}

