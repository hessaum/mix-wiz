// Bottom tab bar at < 600 px (SPEC §2.1, §2.13): Study · Practice · Review · Lab · More. Owner: WP0a.
import { useState } from 'react';
import type { EntryFrom, Route } from '@contracts';
import { Icon, type IconProps } from '../ds/icons/index.tsx';
import { Popover } from '../ds/Popover/index.tsx';
import { useMemory, useRouter } from './api/context.tsx';
import { prefetchArea, type Area } from './routes.tsx';
import { familyEntry, useShellUi } from './shellUi.ts';
import { menuKeys, studyAreaActive } from './TopNav.tsx';
import s from './BottomNav.module.css';
import t from './TopNav.module.css';

interface Tab { area: Area; label: string; icon: IconProps['name']; to: () => Route; active: (r: Route) => boolean; entry?: EntryFrom }

export function BottomNav() {
  const { route, navigate, href } = useRouter();
  const { memory } = useMemory();
  const ui = useShellUi();
  const [more, setMore] = useState<HTMLButtonElement | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const tabs: Tab[] = [
    { area: 'study', label: 'Study', icon: 'matrix', to: () => familyEntry('hu', memory.game, memory.lastByFamily.hu), active: studyAreaActive, entry: 'nav' },
    { area: 'practice', label: 'Practice', icon: 'cards', to: () => ({ area: 'practice', page: 'home' }), active: (r) => r.area === 'practice' },
    { area: 'review', label: 'Review', icon: 'table', to: () => ({ area: 'review', page: 'hands', params: {} }), active: (r) => r.area === 'review' },
    { area: 'lab', label: 'Lab', icon: 'chart', to: () => ({ area: 'lab', page: 'equity', params: { g: memory.game } }), active: (r) => r.area === 'lab' || r.area === 'hand' },
  ];
  const moreItems: { label: string; run(): void; current?: boolean }[] = [
    { label: 'Search', run: () => ui.setOmniboxOpen(true) },
    { label: 'Library', run: () => navigate({ area: 'library', page: 'catalog' }), current: route.area === 'library' },
    { label: 'Settings', run: () => navigate({ area: 'settings' }), current: route.area === 'settings' },
    { label: 'Home', run: () => navigate({ area: 'home' }), current: route.area === 'home' },
  ];
  // Settings and Home live under More: the More tab is current for them (Library also lights Study, like the top bar).
  const moreActive = route.area === 'settings' || route.area === 'home';
  return (
    <nav className={s.bar} aria-label="Areas">
      {tabs.map((tab) => {
        const to = tab.to();
        return (
          <a
            key={tab.area}
            className={s.tab}
            href={href(to)}
            aria-current={tab.active(route) ? 'page' : undefined}
            onFocus={() => prefetchArea(tab.area)}
            onClick={(e) => { e.preventDefault(); navigate(to, tab.entry ? { entry: tab.entry } : undefined); }}
          >
            <Icon name={tab.icon} size={20} />
            <span>{tab.label}</span>
          </a>
        );
      })}
      <button ref={setMore} type="button" className={s.tab} aria-haspopup="menu" aria-expanded={moreOpen} aria-current={moreActive ? 'page' : undefined} onClick={() => setMoreOpen((o) => !o)}>
        <Icon name="more" size={20} />
        <span>More</span>
      </button>
      <Popover anchor={more} open={moreOpen} placement="top" onClose={() => setMoreOpen(false)}>
        <div role="menu" className={t.menu} onKeyDown={menuKeys}>
          {moreItems.map((it) => (
            <button key={it.label} type="button" role="menuitem" className={t.item} aria-current={it.current ? 'page' : undefined} onClick={() => { setMoreOpen(false); it.run(); }}>
              <span className={t.itemLabel}>{it.label}</span>
            </button>
          ))}
        </div>
      </Popover>
    </nav>
  );
}
