// Omnibox shell (SPEC §2.1): `/` or Ctrl/⌘+K. Built-in Solution and Command providers; Hand / Class / Spot come from
// `data/search/*` (stubs until WP0b); packages add providers with `useOmniboxProvider`. Catalogs load on first open.
// Enter opens, Ctrl/⌘+Enter opens in a new tab. Owner: WP0a.
import { useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Family, GameSlug, OmniboxProps, OmniboxProvider, OmniboxResult, Route, SolutionId } from '@contracts';
import { Icon } from '../ds/icons/index.tsx';
import { Kbd } from '../ds/Kbd/index.tsx';
import { Modal } from '../ds/Modal/index.tsx';
// narrow module imports (not the @data / @domain barrels) keep the data layer out of the shell entry chunk (§7.4)
import { ensureFamily, getCatalog } from '../data/catalog.ts';
import { searchHands } from '../data/search/hand.ts';
import { searchClasses } from '../data/search/class.ts';
import { searchSpots } from '../data/search/spot.ts';
import { FAMILY_LABEL, GAMES, isGameSlug, parseSolutionKey, solutionKey, solutionTitle } from '../domain/games.ts';
import { OmniboxCtx, useMemory, usePrefs, useRouter } from './api/context.tsx';
import { familyDefault, familyEntry, useShellUi } from './shellUi.ts';
import { rankSpotResults } from './omniRank.ts';
import { useSetGame } from './useSetGame.ts';
import { defaultStudyQuery } from './router/legacy.ts';
import s from './Omnibox.module.css';

const GROUPS: { id: OmniboxResult['group']; label: string }[] = [
  { id: 'hand', label: 'Hand' }, { id: 'class', label: 'Class' }, { id: 'spot', label: 'Spot' }, { id: 'solution', label: 'Solution' }, { id: 'command', label: 'Commands' },
];
const FAMILIES: Family[] = ['hu', 'mw', 'rc', 'td'];

function gameFromText(t: string): GameSlug | null {
  const x = t.trim().toLowerCase();
  if (isGameSlug(x)) return x;
  return GAMES.find((g) => g.label.toLowerCase() === x || g.label.toLowerCase().replace(/[^a-z0-9]/g, '') === x.replace(/[^a-z0-9]/g, ''))?.slug ?? null;
}

interface CmdCtx { route: Route; game: GameSlug; setPrefs: ReturnType<typeof usePrefs>['set']; openGameChip(): void; openShortcuts(): void; setGame(g: GameSlug): void }

const GO: Record<string, Route> = {
  home: { area: 'home' }, study: { area: 'study', sol: { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' }, q: defaultStudyQuery() },
  practice: { area: 'practice', page: 'home' }, review: { area: 'review', page: 'hands', params: {} }, lab: { area: 'lab', page: 'equity', params: {} },
  library: { area: 'library', page: 'catalog' }, settings: { area: 'settings' }, reports: { area: 'reports', kind: 'pots', params: { a: 'hu:deuce:cash:100:full' } },
};

function commandResults(q: string, c: CmdCtx): OmniboxResult[] {
  const [name = '', ...rest] = q.slice(1).trim().split(/\s+/);
  const arg = rest.join(' ');
  const r = c.route;
  const study = r.area === 'study' ? r : null;
  const all: (OmniboxResult & { cmd: string })[] = [];
  const add = (cmd: string, title: string, subtitle: string, x: { to?: Route; run?(): void } | null) => {
    // listed even without a usable argument: choosing it then completes the input (`>depth `) instead of running
    all.push({ id: `cmd:${cmd}:${title}`, group: 'command', title, subtitle, cmd, ...(x ?? {}) });
  };
  const n = Number(arg);
  add('depth', `>depth ${arg || 'N'}`, study ? 'Change the stack depth (snaps to the nearest solved depth)' : 'Open a Study solution first',
    study && n > 0 ? { to: { ...study, sol: { ...study.sol, depth: n } } } : null);
  const g = gameFromText(arg);
  add('game', `>game ${arg || '…'}`, 'Change the global game', g ? { run: () => c.setGame(g) } : { run: c.openGameChip });
  if (study) {
    add('mtt', '>mtt', 'Switch to the MTT format', { to: { ...study, sol: { ...study.sol, fmt: 'mtt' } } });
    add('cash', '>cash', 'Switch to the Cash format', { to: { ...study, sol: { ...study.sol, fmt: 'cash' } } });
    if (study.sol.family === 'hu') {
      add('src', `>src ${arg || 'pre | full'}`, 'Heads-up source: pre (RangeFile) or full (full-hand tree)',
        arg === 'pre' || arg === 'full' ? { to: { ...study, sol: { ...study.sol, src: arg } } } : null);
    }
    if (study.sol.family === 'mw') {
      add('seats', `>seats ${arg || 'N'}`, 'Multiway table size (3–8)', n >= 3 && n <= 8 ? { to: { ...study, sol: { ...study.sol, seats: n } } } : null);
    }
    add('train', '>train', 'Build a drill from this spot', { to: { area: 'practice', page: 'drill-new' } });
  }
  add('deck', `>deck ${arg || '2 | 4'}`, 'Deck colours', arg === '2' || arg === '4' ? { run: () => c.setPrefs({ deck: arg }) } : null);
  add('units', `>units ${arg || 'bb | pot'}`, 'Bet size units', arg === 'bb' || arg === 'pot' ? { run: () => c.setPrefs({ sizeUnit: arg }) } : null);
  const goTo = GO[arg];
  add('go', `>go ${arg || 'study | practice | review | lab'}`, 'Go to an area', goTo ? { to: goTo } : null);
  add('keys', '>keys', 'Keyboard shortcuts', { run: c.openShortcuts });
  return all.filter((x) => x.cmd.startsWith(name.toLowerCase()) || name === '').map(({ cmd: _cmd, ...x }) => { void _cmd; return x; });
}

function solutionResults(q: string): OmniboxResult[] {
  const typed = parseSolutionKey(q.trim());
  if (typed) {
    return [{ id: `sol:${q}`, group: 'solution', title: solutionTitle(typed), subtitle: solutionKey(typed), to: { area: 'study', sol: typed, q: defaultStudyQuery() } }];
  }
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length || q.trim().length < 2) return [];
  const cat = getCatalog();
  const out: OmniboxResult[] = [];
  for (const f of FAMILIES) {
    if (!cat.loaded(f)) continue;
    for (const e of cat.list(f)) {
      const hay = `${solutionTitle(e.sol)} ${e.key} ${FAMILY_LABEL[f]}`.toLowerCase();
      if (words.every((w) => hay.includes(w))) out.push({ id: `sol:${e.key}`, group: 'solution', title: solutionTitle(e.sol), subtitle: `${FAMILY_LABEL[f]} · ${e.file}`, to: { area: 'study', sol: e.sol, q: defaultStudyQuery() } });
      if (out.length >= 8) return out;
    }
  }
  return out;
}

const SEARCH_PROVIDERS: OmniboxProvider[] = [
  { id: 'hand', search: (q, ctx) => searchHands(q, ctx) },
  { id: 'class', search: (q, ctx) => searchClasses(q, ctx) },
  // every match: the Omnibox re-ranks them by context and caps the list (omniRank.ts)
  { id: 'spot', search: (q, ctx) => searchSpots(q, ctx, Infinity) },
];

async function safeSearch(p: OmniboxProvider, q: string, ctx: { route: Route; game: GameSlug }): Promise<OmniboxResult[]> {
  try { return await p.search(q, ctx); } catch { return []; } // NotImplemented stubs and provider errors stay silent
}

export function Omnibox({ open, onClose }: OmniboxProps) {
  const { route, navigate, href } = useRouter();
  const { memory } = useMemory();
  const prefs = usePrefs();
  const ui = useShellUi();
  const setGame = useSetGame();
  const reg = useContext(OmniboxCtx);
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState('');
  const [results, setResults] = useState<OmniboxResult[]>([]);
  const [active, setActive] = useState(0);
  const [catTick, setCatTick] = useState(0);
  const [spotMore, setSpotMore] = useState(0);

  useEffect(() => {
    if (!open) return;
    Promise.allSettled(FAMILIES.map((f) => ensureFamily(f))).then(() => setCatTick((t) => t + 1));
  }, [open]);

  const game = route.area === 'study' ? route.sol.game : route.area === 'hand' ? route.game : memory.game;
  // Spot ranking context: the open solution, then the last one of each family (memory), then the heads-up default
  const prefer = useMemo<SolutionId[]>(() => {
    const out: SolutionId[] = route.area === 'study' ? [route.sol] : [];
    for (const f of FAMILIES) {
      const last = memory.lastByFamily[f];
      if (!last) continue;
      const r = familyEntry(f, game, last);
      if (r.area === 'study') out.push(r.sol);
    }
    out.push(familyDefault('hu', game));
    return out;
  }, [route, memory.lastByFamily, game]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    const ctx = { route, game };
    const query = q.trim();
    const sync: OmniboxResult[] = query.startsWith('>')
      ? commandResults(query, { route, game, setPrefs: prefs.set, openGameChip: ui.openGameChip, openShortcuts: () => ui.setShortcutsOpen(true), setGame })
      : solutionResults(query);
    if (query.startsWith('>') || !query) {
      Promise.resolve().then(() => { if (alive) { setResults(sync); setSpotMore(0); setActive(0); } });
      return () => { alive = false; };
    }
    const providers = [...SEARCH_PROVIDERS, ...(reg?.providers() ?? [])];
    Promise.all(providers.map((p) => safeSearch(p, query, ctx))).then((lists) => {
      if (!alive) return;
      let more = 0;
      const ranked = lists.map((list, i) => {
        if (providers[i].id !== 'spot') return list;
        const r = rankSpotResults(list, prefer);
        more += r.more;
        return r.shown;
      });
      setResults([...ranked.flat(), ...sync]);
      setSpotMore(more);
      setActive(0);
    });
    return () => { alive = false; };
  }, [q, open, route, game, prefs.set, ui, reg, catTick, setGame, prefer]);

  const ordered = useMemo(() => GROUPS.flatMap((g) => results.filter((r) => r.group === g.id)), [results]);

  const choose = (r: OmniboxResult | undefined, newTab: boolean) => {
    if (!r) return;
    if (!r.to && !r.run) {
      if (r.group === 'command') { setQ(`>${r.id.split(':')[1]} `); input.current?.focus(); }
      return;
    }
    if (newTab && r.to) { window.open(href(r.to), '_blank', 'noopener'); return; }
    onClose();
    setQ('');
    if (r.to) navigate(r.to);
    else r.run?.();
  };

  return (
    <Modal open={open} title="Search" size="lg" initialFocus="input" onClose={() => { setQ(''); onClose(); }}>
      <div className={s.box} data-test="omnibox">
        <div className={s.field}>
          <Icon name="search" size={20} />
          <input
            ref={input}
            className={s.input}
            value={q}
            placeholder="7s5d4c3h2s · pat 8 · BB vs open 2-7 cash 100 · >depth 50"
            aria-label="Search hands, classes, spots, solutions or >commands"
            aria-controls={listId}
            aria-activedescendant={ordered[active] ? `${listId}-${active}` : undefined}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, ordered.length - 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
              else if (e.key === 'Enter') { e.preventDefault(); choose(ordered[active], e.metaKey || e.ctrlKey); }
            }}
          />
        </div>
        <div id={listId} role="listbox" className={s.list}>
          {ordered.length === 0 && (
            <div className={s.empty}>
              {q.trim() ? 'No matches yet.' : 'Type a hand (7s5d4c3h2s), a class (pat 8), a spot, a solution, or > for commands.'}
            </div>
          )}
          {GROUPS.map((g) => {
            const items = ordered.filter((r) => r.group === g.id);
            if (!items.length) return null;
            return (
              <div key={g.id} role="group" aria-label={g.label}>
                <div className={s.groupHead}>{g.label}</div>
                {items.map((r) => {
                  const i = ordered.indexOf(r);
                  return (
                    <div
                      key={r.id}
                      id={`${listId}-${i}`}
                      role="option"
                      aria-selected={i === active}
                      className={s.option}
                      onMouseMove={() => setActive(i)}
                      onClick={(e) => choose(r, e.metaKey || e.ctrlKey)}
                    >
                      <span className={s.title}>{r.title}</span>
                      {r.subtitle && <span className={s.sub}>{r.subtitle}</span>}
                    </div>
                  );
                })}
                {g.id === 'spot' && spotMore > 0 && (
                  <div className={s.more} data-test="omnibox-spot-more">+{spotMore.toLocaleString('en-US')} more {spotMore === 1 ? 'spot' : 'spots'} · add a format, depth or family to narrow</div>
                )}
              </div>
            );
          })}
        </div>
        <div className={s.foot}>
          <span><Kbd keys={['Enter']} /> open</span>
          <span><Kbd keys={['Mod', 'Enter']} /> new tab</span>
          <span><Kbd keys={['Esc']} /> close</span>
        </div>
      </div>
    </Modal>
  );
}
