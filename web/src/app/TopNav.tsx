// Top bar (SPEC §2.1): ◆ Mix Wiz · GameChip (Alt+G) · Study ▾ Practice ▾ Review ▾ Lab ▾ · omnibox trigger · ? · ⚙.
// At < 600 px: ◆, GameChip, context title, ⌕ (the BottomNav carries the areas). Owner: WP0a.
import { useState, type KeyboardEvent, type ReactNode } from 'react';
import type { EntryFrom, Family, GameChipProps, GameSlug, Route } from '@contracts';
import { Icon } from '../ds/icons/index.tsx';
import { IconButton } from '../ds/IconButton/index.tsx';
import { Kbd } from '../ds/Kbd/index.tsx';
import { Popover } from '../ds/Popover/index.tsx';
import { catalogError, ensureFamily } from '../data/catalog.ts';
import { FAMILY_GROUP, FAMILY_LABEL, GAMES, gameLabel, solutionTitle } from '../domain/games.ts';
import { useMemory, useRouter } from './api/context.tsx';
import { prefetchArea, type Area } from './routes.tsx';
import { familyEntry, useShellUi } from './shellUi.ts';
import { useSetGame } from './useSetGame.ts';
import s from './TopNav.module.css';

// ───────────── GameChip ─────────────
export function GameChip({ value, onChange, compact }: GameChipProps) {
  const ui = useShellUi();
  const [btn, setBtn] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [lastSignal, setLastSignal] = useState(ui.gameChipSignal);
  if (ui.gameChipSignal !== lastSignal) { setLastSignal(ui.gameChipSignal); setOpen(true); }
  return (
    <>
      <button
        ref={setBtn}
        type="button"
        className={s.gameChip}
        data-compact={compact ? '' : undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Game (Alt+G)"
        data-test="game-chip"
        onClick={() => setOpen((o) => !o)}
      >
        <span className={s.gameLabel}>{gameLabel(value)}</span>
        <Icon name="chevron-down" size={16} />
      </button>
      <Popover anchor={btn} open={open} onClose={() => setOpen(false)}>
        <div role="menu" aria-label="Game" className={s.menu} data-test="game-menu" onKeyDown={menuKeys}>
          <div className={s.menuHead}>Game</div>
          {GAMES.map((g) => (
            <button
              key={g.slug}
              type="button"
              role="menuitemradio"
              aria-checked={g.slug === value}
              className={s.item}
              data-autofocus={g.slug === value ? '' : undefined}
              onClick={() => { setOpen(false); onChange(g.slug); btn?.focus({ preventScroll: true }); }}
            >
              <span className={s.check}>{g.slug === value ? <Icon name="check" size={16} /> : null}</span>
              <span className={s.itemLabel}>{g.label}</span>
              {g.tag && <span className={s.tag}>{g.tag}</span>}
            </button>
          ))}
        </div>
      </Popover>
    </>
  );
}

/** Arrow-key navigation inside menus (the global hotkeys are suspended while a popover is open). */
export function menuKeys(e: KeyboardEvent<HTMLDivElement>) {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])')];
  if (!items.length) return;
  e.preventDefault();
  const i = items.indexOf(document.activeElement as HTMLElement);
  const n = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1
    : e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
  items[n].focus();
}

// ───────────── area menus ─────────────
interface MenuItem { key: string; label: ReactNode; sub?: string; glyph?: ReactNode; to?: Route; entry?: EntryFrom; disabled?: string; retry?(): void; group?: string }

function NavMenu({ area, label, items, active, onOpen }: { area: Area; label: string; items: () => MenuItem[]; active: boolean; onOpen?(): void }) {
  const { navigate, href } = useRouter();
  const [btn, setBtn] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const list = open ? items() : [];
  return (
    <>
      <button
        ref={setBtn}
        type="button"
        className={s.navBtn}
        aria-current={active ? 'page' : undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        data-test={`nav-${area}`}
        onMouseEnter={() => prefetchArea(area)}
        onFocus={() => prefetchArea(area)}
        onClick={() => { setOpen((o) => !o); onOpen?.(); }}
      >
        {label}
        <Icon name="chevron-down" size={16} />
      </button>
      <Popover anchor={btn} open={open} onClose={() => setOpen(false)}>
        <div role="menu" aria-label={label} className={s.menu} onKeyDown={menuKeys}>
          {list.map((it, i) => {
            const head = it.group && it.group !== list[i - 1]?.group ? <div className={s.menuHead} key={`g-${it.group}`}>{it.group}</div> : null;
            return (
              <div key={it.key}>
                {head}
                <a
                  role="menuitem"
                  className={s.item}
                  href={it.to && !it.disabled ? href(it.to) : undefined}
                  aria-disabled={it.disabled ? true : undefined}
                  title={it.disabled}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                    e.preventDefault();
                    if (it.disabled || !it.to) return;
                    setOpen(false);
                    navigate(it.to, it.entry ? { entry: it.entry } : undefined);
                  }}
                >
                  <span className={s.check}>{it.glyph}</span>
                  <span className={s.itemText}>
                    <span className={s.itemLabel}>{it.label}</span>
                    {(it.sub || it.disabled) && <span className={s.itemSub}>{it.disabled ?? it.sub}</span>}
                  </span>
                </a>
                {it.disabled && it.retry && (
                  <button type="button" className={s.retry} onClick={it.retry}>Retry</button>
                )}
              </div>
            );
          })}
        </div>
      </Popover>
    </>
  );
}

const FAMILY_ORDER: Family[] = ['hu', 'mw', 'rc', 'td'];

/** The Study menu is active for Study, Reports and the Solution library (its "Solution library" item). */
export function studyAreaActive(r: Route): boolean {
  return r.area === 'study' || r.area === 'reports' || r.area === 'library';
}
const FAMILY_ICON = { hu: 'family-hu', mw: 'family-mw', rc: 'family-rc', td: 'family-td' } as const;

export function areaTitle(r: Route): string {
  switch (r.area) {
    case 'home': return 'Home';
    case 'study': return solutionTitle(r.sol);
    case 'reports': return 'Reports';
    case 'practice': return 'Practice';
    case 'review': return 'Review';
    case 'lab': return 'Lab';
    case 'hand': return 'Hand report';
    case 'library': return 'Library';
    case 'settings': return 'Settings';
  }
}

export function TopNav() {
  const { route, navigate, href } = useRouter();
  const { memory } = useMemory();
  const ui = useShellUi();
  const setGame = useSetGame();
  const [, setTick] = useState(0);
  const game: GameSlug = route.area === 'study' ? route.sol.game : route.area === 'hand' ? route.game : memory.game;

  const studyItems = (): MenuItem[] => FAMILY_ORDER.map((f): MenuItem => {
    const to = familyEntry(f, memory.game, memory.lastByFamily[f]);
    const err = catalogError(f);
    return {
      key: f,
      group: FAMILY_GROUP[f],
      glyph: <Icon name={FAMILY_ICON[f]} size={16} />,
      label: FAMILY_LABEL[f],
      sub: to.area === 'study' ? `${memory.lastByFamily[f] ? 'last: ' : ''}${solutionTitle(to.sol)}` : undefined,
      to,
      entry: 'nav',  // §2.2.1: a nav click on Study auto-opens the Solution Picker (router entry.bare)
      disabled: err ? `Solutions unavailable: ${err}` : undefined,
      retry: err ? () => { ensureFamily(f).finally(() => setTick((t) => t + 1)); } : undefined,
    };
  }).concat([{ key: 'library', group: 'More', label: 'Solution library', sub: 'Catalog and quality of every solve', to: { area: 'library', page: 'catalog' } }]);

  const practiceItems = (): MenuItem[] => [
    { key: 'home', label: 'Practice home', sub: 'Continue, quick starts, packs', to: { area: 'practice', page: 'home' } },
    { key: 'quick', label: 'Quick drill', sub: 'Heads-up draw, single-raised pot', to: { area: 'practice', page: 'play', drill: 'preset:hu-draw-srp' } },
    { key: 'drills', label: 'Drills', to: { area: 'practice', page: 'drills' } },
    { key: 'sessions', label: 'Sessions', to: { area: 'practice', page: 'sessions' } },
    { key: 'stats', label: 'Stats', to: { area: 'practice', page: 'stats' } },
  ];
  const reviewItems = (): MenuItem[] => [
    { key: 'hands', label: 'Hands', sub: 'Every graded hand you played', to: { area: 'review', page: 'hands', params: {} } },
    { key: 'leaks', label: 'Leaks', sub: 'Where your frequencies drift', to: { area: 'review', page: 'leaks', params: {} } },
    { key: 'new', label: 'Review a hand', sub: 'Paste or enter a hand', to: { area: 'review', page: 'new', params: {} } },
  ];
  const labItems = (): MenuItem[] => [
    { key: 'equity', label: 'Equity calculator', to: { area: 'lab', page: 'equity', params: { g: memory.game } } },
    { key: 'classeq', label: 'Class equity', to: { area: 'lab', page: 'classeq', params: { g: memory.game } } },
    { key: 'outcomes', label: 'Draw outcomes', to: { area: 'lab', page: 'outcomes', params: { g: memory.game } } },
    { key: 'library', label: 'Range library', to: { area: 'lab', page: 'library', params: {} } },
  ];

  const loadStudyCatalogs = () => {
    Promise.allSettled(FAMILY_ORDER.map((f) => ensureFamily(f))).then(() => setTick((t) => t + 1));
  };

  return (
    <header className={s.bar}>
      <a
        className={s.brand}
        href={href({ area: 'home' })}
        onClick={(e) => { if (!e.metaKey && !e.ctrlKey) { e.preventDefault(); navigate({ area: 'home' }); } }}
        aria-label="Mix Wiz home"
      >
        <Icon name="diamond" size={16} className={s.diamond} />
        <span className={s.brandText}>Mix Wiz</span>
      </a>
      <GameChip value={game} onChange={setGame} />
      <nav className={s.nav} aria-label="Areas">
        <NavMenu area="study" label="Study" active={studyAreaActive(route)} items={studyItems} onOpen={loadStudyCatalogs} />
        <NavMenu area="practice" label="Practice" active={route.area === 'practice'} items={practiceItems} />
        <NavMenu area="review" label="Review" active={route.area === 'review'} items={reviewItems} />
        <NavMenu area="lab" label="Lab" active={route.area === 'lab' || route.area === 'hand'} items={labItems} />
      </nav>
      <span className={s.context}>{areaTitle(route)}</span>
      <button type="button" className={s.omni} onClick={() => ui.setOmniboxOpen(true)} aria-label="Search (/)" data-test="omnibox-trigger">
        <Icon name="search" size={16} />
        <span className={s.omniText}>hand, class, spot or &gt;command</span>
        <span className={s.omniKbd}><Kbd keys={['/']} /></span>
      </button>
      <span className={s.tools}>
        <IconButton icon="help" label="Keyboard shortcuts" kbd="?" onClick={() => ui.setShortcutsOpen(true)} />
        <a
          className={s.gear}
          href={href({ area: 'settings' })}
          aria-label="Settings"
          title="Settings"
          aria-current={route.area === 'settings' ? 'page' : undefined}
          data-test="nav-settings"
          onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); navigate({ area: 'settings' }); } }}
        >
          <Icon name="gear" size={20} />
        </a>
      </span>
    </header>
  );
}
