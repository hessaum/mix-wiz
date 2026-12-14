// Design-system gallery at `#/?gallery=1` (SPEC §8.4 WP1): every ds component in all of its states, with demo data
// shaped like real Mix Wiz solutions. The appearance switches at the top (theme, deck, density) only toggle the root
// classes for this page view; they do not write prefs. Owner: WP1.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { GameSlug } from '@contracts';
import { actionFill, allActionFills, GRADE_META, type ThemeName } from '../actionColors.ts';
import { allInkPairs, contrastRatio } from '../contrast.ts';
import { Icon, ICON_NAMES } from '../icons/index.tsx';
import { Banner } from '../Banner/index.tsx';
import { Button } from '../Button/index.tsx';
import { handSize } from '@domain';
import { CardPicker } from '../CardPicker/index.tsx';
import { Chip } from '../Chip/index.tsx';
import { ColumnChooser, DataTable, byNumber, byText, selectionColumn, useColumnVisibility, type DataTableColumn } from '../DataTable/index.tsx';
import { Drawer } from '../Drawer/index.tsx';
import { EmptyState } from '../EmptyState/index.tsx';
import { FreqBar } from '../FreqBar/index.tsx';
import { Hand } from '../Hand/index.tsx';
import { HeatCell } from '../HeatCell/index.tsx';
import { Histogram } from '../Histogram/index.tsx';
import { IconButton } from '../IconButton/index.tsx';
import { Kbd } from '../Kbd/index.tsx';
import { Legend } from '../Legend/index.tsx';
import { LineChart } from '../LineChart/index.tsx';
import { Modal } from '../Modal/index.tsx';
import { Panel } from '../Panel/index.tsx';
import { PlayingCard } from '../PlayingCard/index.tsx';
import { Popover } from '../Popover/index.tsx';
import { Segmented } from '../Segmented/index.tsx';
import { Select } from '../Select/index.tsx';
import { Sheet } from '../Sheet/index.tsx';
import { Skeleton } from '../Skeleton/index.tsx';
import { Slider } from '../Slider/index.tsx';
import { SparkLine } from '../SparkLine/index.tsx';
import { Split } from '../Split/index.tsx';
import { StackedInput } from '../StackedInput/index.tsx';
import { StatTile } from '../StatTile/index.tsx';
import { Tabs } from '../Tabs/index.tsx';
import { TextField } from '../TextField/index.tsx';
import { Toast } from '../Toast/index.tsx';
import { Toggle } from '../Toggle/index.tsx';
import { Tooltip } from '../Tooltip/index.tsx';
import { DEMO_CLASSES, DRAW_OUTCOMES, EV_BY_DEPTH, ROOT_MIX, type DemoClassRow } from './demoData.ts';
import s from './Gallery.module.css';

/** Gallery stand-in for a consumer's class sampler (the app wires the worker); canned 2-7 hands per class. */
const DEMO_SAMPLER = {
  options: [{ key: 'pat7', label: 'Pat 7' }, { key: 'pat8', label: 'Pat 8' }, { key: 'draw1_7', label: '1-card draw to 7' }],
  sample: async (key: string, dead: string[]): Promise<string[] | null> => {
    const hands: Record<string, string[][]> = {
      pat7: [['7s', '5d', '4c', '3h', '2s'], ['7c', '6d', '4h', '3s', '2d']],
      pat8: [['8s', '6d', '4c', '3h', '2s'], ['8c', '7d', '5h', '3s', '2d']],
      draw1_7: [['7s', '5d', '4c', '2h', 'Kd'], ['7c', '4d', '3h', '2s', 'Qc']],
    };
    return (hands[key] ?? []).find((h) => h.every((c) => !dead.includes(c))) ?? null;
  },
};

const SECTIONS = [
  ['foundations', 'Foundations'], ['controls', 'Controls'], ['layout', 'Layout & overlays'],
  ['data', 'Data display'], ['tables', 'Tables'], ['charts', 'Charts'], ['cards', 'Cards'], ['shell', 'Shell components'],
] as const;

const fill = (family: 'fold' | 'passive' | 'aggressive' | 'allin' | 'draw', level: number, key?: string) => actionFill({ family, level, key });
const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const ev = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}`;

/** Section index: a direct child of the page so it stays stuck under the top bar for the whole page. */
function Toc() {
  const ref = useRef<HTMLElement>(null);
  const [fade, setFade] = useState<'left' | 'right' | 'both' | undefined>(undefined);
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const l = el.scrollLeft > 1;
    const r = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setFade(l && r ? 'both' : l ? 'left' : r ? 'right' : undefined);
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);
  return (
    <nav ref={ref} className={s.toc} aria-label="Gallery sections" data-fade={fade} onScroll={measure} data-test="gallery-toc">
      {SECTIONS.map(([id, label]) => (
        <button key={id} type="button" className={s.tocBtn} onClick={() => document.getElementById(`g-${id}`)?.scrollIntoView({ block: 'start' })}>{label}</button>
      ))}
    </nav>
  );
}

export default function DsGallery() {
  const [theme, setTheme] = useState<'dark' | 'cvd'>(() => (typeof document !== 'undefined' && document.documentElement.classList.contains('theme-cvd') ? 'cvd' : 'dark'));
  return (
    <div className={s.page} data-test="ds-gallery">
      <header className={s.header}>
        <div className={s.titleRow}>
          <span className={s.mark} aria-hidden><Icon name="diamond" size={20} /></span>
          <div>
            <h1 className={s.h1}>Design system</h1>
            <p className={s.lede}>Every Mix Wiz ds component in all of its states. Values are demo data shaped like 2-7 cash 100.</p>
          </div>
        </div>
        <Appearance theme={theme} onTheme={setTheme} />
      </header>
      <Toc />
      <Foundations theme={theme === 'cvd' ? 'dark-cvd' : 'dark'} />
      <Controls />
      <LayoutSection />
      <DataDisplay />
      <Tables />
      <Charts />
      <Cards />
      <Shell />
    </div>
  );
}

// ─────────────────────────── scaffolding ───────────────────────────

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={`g-${id}`} className={s.section} aria-labelledby={`g-${id}-h`}>
      <h2 id={`g-${id}-h`} className={s.h2}>{title}</h2>
      <div className={s.grid}>{children}</div>
    </section>
  );
}

function Spec({ title, note, wide, children, test }: { title: string; note?: ReactNode; wide?: boolean; children: ReactNode; test?: string }) {
  return (
    <article className={s.spec} data-wide={wide ? '' : undefined} data-test={test}>
      <div className={s.specHead}>
        <h3 className={s.h3}>{title}</h3>
        {note != null && <p className={s.note}>{note}</p>}
      </div>
      <div className={s.specBody}>{children}</div>
    </article>
  );
}

function Row({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <div className={s.row}>
      {label && <span className={s.rowLabel}>{label}</span>}
      <div className={s.rowBody}>{children}</div>
    </div>
  );
}

function Appearance({ theme, onTheme: setTheme }: { theme: 'dark' | 'cvd'; onTheme(t: 'dark' | 'cvd'): void }) {
  const root = typeof document !== 'undefined' ? document.documentElement : null;
  const [deck, setDeck] = useState<'4' | '2'>(() => (root?.classList.contains('deck-2color') ? '2' : '4'));
  const [density, setDensity] = useState<'compact' | 'comfortable'>(() => (root?.classList.contains('density-comfortable') ? 'comfortable' : 'compact'));
  useEffect(() => { root?.classList.toggle('theme-cvd', theme === 'cvd'); }, [root, theme]);
  useEffect(() => { root?.classList.toggle('deck-2color', deck === '2'); }, [root, deck]);
  useEffect(() => {
    root?.classList.toggle('density-comfortable', density === 'comfortable');
    root?.classList.toggle('density-compact', density === 'compact');
  }, [root, density]);
  return (
    <div className={s.appearance}>
      <Segmented<'dark' | 'cvd'> ariaLabel="Theme" size="sm" value={theme} onChange={setTheme} options={[{ value: 'dark', label: 'Dark' }, { value: 'cvd', label: 'CVD-safe' }]} />
      <Segmented<'4' | '2'> ariaLabel="Deck colours" size="sm" value={deck} onChange={setDeck} options={[{ value: '4', label: '4-colour deck' }, { value: '2', label: '2-colour deck' }]} />
      <Segmented<'compact' | 'comfortable'> ariaLabel="Density" size="sm" value={density} onChange={setDensity} options={[{ value: 'compact', label: 'Compact' }, { value: 'comfortable', label: 'Comfortable' }]} />
    </div>
  );
}

// ─────────────────────────── foundations ───────────────────────────

const SURFACES = ['--surface-0', '--surface-1', '--surface-2', '--surface-3', '--surface-4', '--line', '--line-strong', '--felt'];
const TEXTS = ['--text', '--text-dim', '--text-faint', '--brand', '--brand-hi', '--info', '--warn', '--danger', '--ok'];
const TYPE = [
  ['--fs-2xs', 'TABLE HEADER · 10/12'], ['--fs-xs', 'Chips, legends · 11/14'], ['--fs-sm', 'Dense rows · 12/16'], ['--fs-md', 'Body, controls · 13/18'],
  ['--fs-lg', 'Panel title · 15/20'], ['--fs-xl', 'Page title · 18/24'], ['--fs-2xl', 'KPI 45.7% · 24/30'],
] as const;

function Foundations({ theme }: { theme: ThemeName }) {
  const pairs = allInkPairs().filter((p) => p.theme === theme);
  const low = pairs.reduce((a, p) => (contrastRatio(p.fill, p.ink) < contrastRatio(a.fill, a.ink) ? p : a), pairs[0]);
  const fills = allActionFills(theme);
  return (
    <Section id="foundations" title="Foundations">
      <Spec title="Surfaces & lines" note="Dark blue-gray surfaces, emerald brand.">
        <div className={s.swatches}>
          {SURFACES.map((t) => <Swatch key={t} token={t} />)}
        </div>
      </Spec>
      <Spec title="Text & status">
        <div className={s.textSwatches}>
          {TEXTS.map((t) => <span key={t} style={{ color: `var(${t})` }} className={s.textSample}>{t.replace('--', '')} <code>Aa 0.39</code></span>)}
        </div>
      </Spec>
      <Spec title="Type scale" note="Inter for UI, JetBrains Mono for numbers, cards and line tokens; tabular numerals everywhere.">
        <div className={s.type}>
          {TYPE.map(([t, l]) => <span key={t} style={{ fontSize: `var(${t})`, lineHeight: `var(${t.replace('fs', 'lh')})` }}>{l}</span>)}
          <span className={s.mono}>r-c-d2-p · 7♠5♦4♣3♥2♠ · 0.3931 mbb</span>
        </div>
      </Spec>
      <Spec title="Action colours" note={`Betting and draw fills with their ink (luminance > 0.2 → dark, else white) and contrast ratio. Lowest in this theme: ${low.name.replace('--', '')} ${contrastRatio(low.fill, low.ink).toFixed(2)} : 1.`} wide>
        <div className={s.actionRow}>
          {fills.filter((f) => !f.token.startsWith('--draw')).map((f) => (
            <span key={f.token} className={s.actionChip} style={{ background: f.color, color: f.ink }}>
              <b>{f.token.replace('--act-', '')}</b>
              <span>{contrastRatio(f.hex, f.ink).toFixed(1)}</span>
            </span>
          ))}
        </div>
        <div className={s.actionRow}>
          {fills.filter((f) => f.token.startsWith('--draw')).map((f, i) => (
            <span key={f.token} className={s.actionChip} style={{ background: f.color, color: f.ink }}>
              <b>{['Pat', 'Draw 1', 'Draw 2', 'Draw 3'][i]}</b>
              <span>{contrastRatio(f.hex, f.ink).toFixed(1)}</span>
            </span>
          ))}
        </div>
      </Spec>
      <Spec title="Grades" note="Colour is never the only signal: each tier has a glyph and a name.">
        <div className={s.grades}>
          {Object.entries(GRADE_META).map(([k, g]) => (
            <span key={k} className={s.grade} data-outlined={g.outlined ? '' : undefined} style={{ ['--g' as string]: `var(${g.token})` }}>
              <span className={s.gradeGlyph} aria-hidden>{g.glyph}</span>{g.label}
            </span>
          ))}
        </div>
      </Spec>
      <Spec title="Data scales" note="Sequential (9 steps) and EV diverging (−4 … +4).">
        <div className={s.scale}>{Array.from({ length: 9 }, (_, i) => <span key={i} style={{ background: `var(--seq-${i + 1})` }} />)}</div>
        <div className={s.scale}>{Array.from({ length: 9 }, (_, i) => <HeatCell key={i} value={(i - 4) / 4} scale="div" format={(v) => (v === 0 ? '0' : v > 0 ? '+' : '−')} />)}</div>
        <div className={s.leaks}><span style={{ color: 'var(--leak-high)' }}>▲ too high</span><span style={{ color: 'var(--leak-low)' }}>▼ too low</span></div>
      </Spec>
      <Spec title="Icons" note="Inline SVG, 16/20 px, 1.5 px stroke." wide>
        <div className={s.icons}>
          {ICON_NAMES.map((n) => (
            <Tooltip key={n} content={n}><span className={s.icon} tabIndex={0} aria-label={n}><Icon name={n} size={20} /></span></Tooltip>
          ))}
        </div>
      </Spec>
    </Section>
  );
}

function Swatch({ token }: { token: string }) {
  return (
    <span className={s.swatch}>
      <span className={s.swatchChip} style={{ background: `var(${token})` }} />
      <code>{token.replace('--', '')}</code>
    </span>
  );
}

// ─────────────────────────── controls ───────────────────────────

const GAME_OPTIONS = [
  { value: 'deuce', label: '2-7 Single Draw', group: 'Lowball' }, { value: 'a5', label: 'A-5 Single Draw', group: 'Lowball' },
  { value: 'high', label: 'High Draw', group: 'High' }, { value: 'badeucy', label: 'Badeucy', group: 'Split' },
  { value: 'badacey', label: 'Badacey', group: 'Split' }, { value: 'archie', label: 'Archie 66', group: 'Split' },
  { value: 'badugi', label: 'Badugi', group: 'Triple draw', disabled: true, reason: 'Fixed-limit only: open it from the TD family' },
] as const;

function Controls() {
  const [view, setView] = useState('strategy');
  const [unit, setUnit] = useState<'bb' | 'pot'>('bb');
  const [scale, setScale] = useState<'rh' | 'fh' | 'nm'>('rh');
  const [tab, setTab] = useState('strategy');
  const [pill, setPill] = useState('all');
  const [t1, setT1] = useState(true);
  const [t2, setT2] = useState(false);
  const [game, setGame] = useState<string>('deuce');
  const [depth, setDepth] = useState(100);
  const [budget, setBudget] = useState(40);
  const [freq, setFreq] = useState([25, 34, 41, 0]);
  const [submitted, setSubmitted] = useState<string | null>(null);
  return (
    <Section id="controls" title="Controls">
      <Spec title="Segmented" note="Radio group; ←/→ select, disabled options keep their reason.">
        <Row label="md">
          <Segmented<'bb' | 'pot'> ariaLabel="Units" value={unit} onChange={setUnit} options={[{ value: 'bb', label: 'bb', kbd: 'Space' }, { value: 'pot', label: '% pot' }]} />
        </Row>
        <Row label="sm">
          <Segmented<'rh' | 'fh' | 'nm'> ariaLabel="Range profile" size="sm" value={scale} onChange={setScale}
            options={[{ value: 'rh', label: 'By reach' }, { value: 'fh', label: 'Uniform' }, { value: 'nm', label: 'Relative', disabled: true, reason: 'Needs reach data at this node' }]} />
        </Row>
        <Row label="views">
          <Segmented ariaLabel="View" value={view} onChange={setView}
            options={[{ value: 'strategy', label: 'Strategy' }, { value: 'sev', label: 'Strategy + EV' }, { value: 'ev', label: 'EV' }, { value: 'eq', label: 'Equity', disabled: true, reason: 'No equity model for this node' }]} />
        </Row>
      </Spec>
      <Spec title="Tabs" note="Underline for pages and panels, pill for toolbars; kbd hints, badges, disabled with reason.">
        <Tabs value={tab} onChange={setTab} tabs={[
          { value: 'strategy', label: 'Strategy', kbd: '1' }, { value: 'ranges', label: 'Ranges', kbd: '2' },
          { value: 'breakdown', label: 'Composition', kbd: '3' }, { value: 'reports', label: 'Reports', kbd: '4', badge: '12' },
          { value: 'snow', label: 'Snow', kbd: '5', disabled: true, reason: 'Real-card solutions only' },
        ]} />
        <div className={s.gap} />
        <Tabs variant="pill" value={pill} onChange={setPill} tabs={[{ value: 'all', label: 'All' }, { value: 'grouped', label: 'Grouped' }, { value: 'simple', label: 'Simple' }, { value: 'graph', label: 'Graph' }]} />
      </Spec>
      <Spec title="Toggle" note="role=switch; Space toggles; disabled stays focusable with its reason as the tooltip.">
        <div className={s.stack}>
          <Toggle checked={t1} onChange={setT1} label="Hide off-path classes" />
          <Toggle checked={t2} onChange={setT2} label="Show fallback rows" />
          <Toggle checked={false} onChange={() => {}} label="Show the RNG roll" disabled disabledReason="Turn on RNG mode first" />
        </div>
      </Spec>
      <Spec title="Select" note="Listbox with groups, type-ahead and disabled reasons.">
        <Row label="game"><Select ariaLabel="Game" value={game} onChange={setGame} options={GAME_OPTIONS.map((o) => ({ ...o }))} /></Row>
        <Row label="depth">
          <Select ariaLabel="Depth" value={String(depth)} onChange={(v) => setDepth(Number(v))}
            options={[25, 50, 100, 150, 200].map((d) => ({ value: String(d), label: `${d} bb`, group: 'Cash', disabled: d === 25, reason: d === 25 ? 'Full tree not solved below 50 bb' : undefined }))} />
        </Row>
      </Spec>
      <Spec title="Slider" note="Native range: arrows, PageUp/PageDown, Home/End; marks set values.">
        <Row label="depth">
          <Slider ariaLabel="Depth" value={depth} min={25} max={200} step={25} onChange={setDepth} marks={[{ value: 25, label: '25' }, { value: 50, label: '50' }, { value: 100, label: '100' }, { value: 150, label: '150' }, { value: 200, label: '200' }]} />
        </Row>
        <Row label="budget">
          <Slider ariaLabel="Sample budget (thousands)" value={budget} min={5} max={200} step={5} onChange={setBudget} />
        </Row>
        <p className={s.note}>{depth} bb · {budget}k samples</p>
      </Spec>
      <Spec title="StackedInput" note="Frequency answer over the node's actions: drag boundaries, type numbers, Enter submits." wide>
        <StackedInput
          parts={[
            { key: 'pat', label: 'Pat', color: fill('draw', 0).color, ink: fill('draw', 0).ink },
            { key: 'd1', label: 'Draw 1', color: fill('draw', 1).color, ink: fill('draw', 1).ink },
            { key: 'd2', label: 'Draw 2', color: fill('draw', 2).color, ink: fill('draw', 2).ink },
            { key: 'd3', label: 'Draw 3', color: fill('draw', 3).color, ink: fill('draw', 3).ink },
          ]}
          value={freq}
          onChange={setFreq}
          onSubmit={() => setSubmitted(freq.join(' / '))}
        />
        <p className={s.note} aria-live="polite">{submitted ? `Submitted ${submitted}` : 'Not submitted yet'}</p>
      </Spec>
    </Section>
  );
}

// ─────────────────────────── layout & overlays ───────────────────────────

function LayoutSection() {
  const [drawer, setDrawer] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [sizes, setSizes] = useState<number[]>([50, 30, 20]);
  return (
    <Section id="layout" title="Layout & overlays">
      <Spec title="Panel" note="Title, actions, dense and scroll variants.">
        <div className={s.stack}>
          <Panel title="Actions" actions={<IconButton icon="filter" label="Filter" size="sm" onClick={() => {}} />}>
            <FreqBar ariaLabel="Root mix" segments={[
              { key: 'open', label: 'Open 2.5', value: ROOT_MIX.open, ...pick(fill('aggressive', 3)) },
              { key: 'limp', label: 'Limp', value: ROOT_MIX.limp, ...pick(fill('passive', 0, 'limp')) },
              { key: 'fold', label: 'Fold', value: ROOT_MIX.fold, ...pick(fill('fold', 0)) },
            ]} />
          </Panel>
          <div className={s.fixedH}>
            <Panel title="Scrolling, dense" dense scroll>
              {DEMO_CLASSES.map((c) => <div key={c.slug} className={s.line}>{c.label}<span>{pct(c.prior)}</span></div>)}
            </Panel>
          </div>
        </div>
      </Spec>
      <Spec title="Drawer & Sheet" note="Modal side panel; bottom sheet with peek / half / full snaps (peek is non-modal).">
        <div className={s.row}>
          <Button onClick={() => setDrawer(true)} icon="expand">Open drawer</Button>
          <Button onClick={() => setSheet(true)} icon="chevron-up">Open sheet</Button>
        </div>
        <Drawer open={drawer} side="right" title="Detail" onClose={() => setDrawer(false)}>
          <div className={s.stack}>
            <StatTile label="Pat 9 EV" value="+1.62 bb" sub="demo value" />
            <Toggle checked onChange={() => {}} label="Show blockers" />
            <p className={s.note}>Esc or the scrim closes. Focus stays inside while open.</p>
          </div>
        </Drawer>
        <Sheet open={sheet} title="Pat 9 · LP draw" initial="half" onClose={() => setSheet(false)}>
          <div className={s.stack}>
            <FreqBar ariaLabel="Pat 9 mix" segments={[{ key: 'pat', label: 'Pat', value: 1, ...pick(fill('draw', 0)) }, { key: 'd1', label: 'D1', value: 0, ...pick(fill('draw', 1)) }]} />
            <p className={s.note}>Tap the handle to cycle peek / half / full, drag it, or focus it and press ↑ / ↓.</p>
          </div>
        </Sheet>
      </Spec>
      <Spec title="Skeleton" note="Static placeholders (no shimmer).">
        <div className={s.skeletons}>
          <Skeleton shape="line" rows={3} />
          <Skeleton shape="matrix" rows={3} cols={4} />
          <Skeleton shape="table" rows={3} cols={4} />
          <Skeleton shape="card" />
          <Skeleton shape="block" height={40} />
        </div>
      </Spec>
      <Spec title="Split" note="Drag or focus a divider and use ←/→ (Shift = 10 %); Enter resets. Stacks below 600 px." wide>
        <div className={s.row}>
          <Segmented ariaLabel="Panel preset" size="sm" value={sizes.join()} onChange={(v) => setSizes(v.split(',').map(Number))}
            options={[{ value: '60,25,15', label: 'S' }, { value: '50,30,20', label: 'M' }, { value: '40,33,27', label: 'L' }]} />
        </div>
        <div className={s.splitBox}>
          <Split orientation="h" sizes={sizes} min={[160, 120, 100]}>
            <div className={s.pane}>Matrix</div>
            <div className={s.pane}>Infobox + actions</div>
            <div className={s.pane}>Detail</div>
          </Split>
        </div>
        <div className={s.splitBoxV}>
          <Split orientation="v" sizes={[2, 1]} min={[40, 40]}>
            <div className={s.pane}>Top</div>
            <div className={s.pane}>Bottom</div>
          </Split>
        </div>
      </Spec>
    </Section>
  );
}

function pick(f: { color: string; ink: string }) { return { color: f.color, ink: f.ink }; }

// ─────────────────────────── data display ───────────────────────────

function DataDisplay() {
  const [outline, setOutline] = useState<string | undefined>('d1');
  const [legendOn, setLegendOn] = useState<Record<string, boolean>>({ open: true, limp: true, fold: true });
  const drawSegs = [
    { key: 'pat', label: 'Pat', value: 25.1, ...pick(fill('draw', 0)) },
    { key: 'd1', label: 'Draw 1', value: 33.6, ...pick(fill('draw', 1)) },
    { key: 'd2', label: 'Draw 2', value: 41.2, ...pick(fill('draw', 2)) },
    { key: 'd3', label: 'Draw 3', value: 0, ...pick(fill('draw', 3)) },
  ];
  return (
    <Section id="data" title="Data display">
      <Spec title="StatTile" note="Tone adds a glyph and an edge, never colour alone." wide>
        <div className={s.tiles}>
          <StatTile label="Hands practised" value="1,284 hands" sub="this month" tooltip="Hands dealt in Practice, all drills." />
          <StatTile label="Accuracy" value="91.2%" sub="last 60 decisions" tone="good" />
          <StatTile label="EV loss" value="−2.4 bb/100" tone="bad" sub="Miss + Blunder" />
          <StatTile label="Low sample" value="n = 18" tone="warn" compact sub="below 30" />
        </div>
      </Spec>
      <Spec title="FreqBar" note="Labels inside segments ≥ 12 %; hover or focus + ←/→ for the rest." wide>
        <div className={s.stack}>
          <Row label="root">
            <FreqBar ariaLabel="Root mix" segments={[
              { key: 'open', label: 'Open 2.5', value: ROOT_MIX.open, ...pick(fill('aggressive', 3)) },
              { key: 'limp', label: 'Limp', value: ROOT_MIX.limp, ...pick(fill('passive', 0, 'limp')) },
              { key: 'fold', label: 'Fold', value: ROOT_MIX.fold, ...pick(fill('fold', 0)) },
            ]} />
          </Row>
          <Row label="vs open">
            <FreqBar ariaLabel="BB vs open" height={24} segments={[
              { key: '3bet', label: '3-bet 8.5', value: 18.9, ...pick(fill('aggressive', 4)) },
              { key: 'call', label: 'Call 2.5', value: 81.1, ...pick(fill('passive', 0, 'call')) },
              { key: 'fold', label: 'Fold', value: 0, ...pick(fill('fold', 0)) },
            ]} />
          </Row>
          <Row label="sizes">
            <FreqBar ariaLabel="Post-draw bet sizes" showLabels="always" segments={[
              { key: 'allin', label: 'All-in', value: 3, ...pick(fill('allin', 7)) },
              { key: 'b150', label: '150%', value: 6, ...pick(fill('aggressive', 5)) },
              { key: 'b100', label: '100%', value: 9, ...pick(fill('aggressive', 4)) },
              { key: 'b75', label: '75%', value: 14, ...pick(fill('aggressive', 3)) },
              { key: 'b50', label: '50%', value: 12, ...pick(fill('aggressive', 2)) },
              { key: 'b25', label: '25%', value: 8, ...pick(fill('aggressive', 1)) },
              { key: 'x', label: 'Check', value: 48, ...pick(fill('passive', 0, 'check')) },
            ]} />
          </Row>
          <Row label="draws">
            <FreqBar ariaLabel="LP draw" height={24} outlineKey={outline} markerAt={68} segments={drawSegs} />
          </Row>
          <Row label="outline">
            <Segmented ariaLabel="Your choice" size="sm" value={outline ?? 'none'} onChange={(v) => setOutline(v === 'none' ? undefined : v)}
              options={[{ value: 'none', label: 'None' }, { value: 'pat', label: 'Pat' }, { value: 'd1', label: 'D1' }, { value: 'd2', label: 'D2' }]} />
          </Row>
          <Row label="patterns">
            <FreqBar ariaLabel="Snow, break, pruned and hatch patterns" height={22} segments={[
              { key: 'snow', label: 'Snow', value: 22, ...pick(fill('draw', 0)), pattern: 'snow' },
              { key: 'brk', label: 'Break', value: 26, ...pick(fill('draw', 1)), pattern: 'break' },
              { key: 'pr', label: 'Pruned', value: 22, ...pick(fill('aggressive', 3)), pattern: 'pruned' },
              { key: 'h', label: 'Not split', value: 30, color: 'var(--surface-4)', ink: 'var(--text)', pattern: 'hatch' },
            ]} />
          </Row>
          <Row label="no labels">
            <FreqBar ariaLabel="Compact mix" height={8} showLabels="never" segments={drawSegs} />
          </Row>
          <Row label="empty">
            <FreqBar ariaLabel="Off-path" segments={[{ key: 'x', value: 0, color: 'var(--act-check)', ink: 'var(--ink-dark)' }]} />
          </Row>
        </div>
      </Spec>
      <Spec title="HeatCell" note="Sequential and EV diverging; null renders the off tile; muted = class-B dim. Every step's ink reaches 4.5:1 in both themes (one known-low step pending a token change).">
        <div className={s.stack}>
          <table className={s.heatTable}>
            <thead><tr><th>Class</th><th>Prior</th><th>EV</th></tr></thead>
            <tbody>
              {DEMO_CLASSES.slice(4).map((c, i) => (
                <tr key={c.slug}>
                  <td>{c.label}</td>
                  <td><HeatCell value={c.prior} scale="seq" domain={[0, 0.26]} format={pct} /></td>
                  <td><HeatCell value={c.ev} scale="div" domain={[-3, 3]} format={ev} muted={i === 2} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <Row label="EV −4 … +4">
            <div className={s.scale} data-test="heat-div">{Array.from({ length: 9 }, (_, i) => <HeatCell key={i} value={i - 4} scale="div" domain={[-4, 4]} format={(v) => (v > 0 ? `+${v}` : v < 0 ? `−${-v}` : '0')} />)}</div>
          </Row>
          <Row label="seq 1 … 9">
            <div className={s.scale} data-test="heat-seq">{Array.from({ length: 9 }, (_, i) => <HeatCell key={i} value={i / 8} scale="seq" format={(v) => `${Math.round(v * 100)}`} />)}</div>
          </Row>
        </div>
      </Spec>
      <Spec title="Legend" note="Static, and as toggles (aria-pressed).">
        <div className={s.stack}>
          <Legend items={[
            { key: 'pat', label: 'Pat', color: fill('draw', 0).color, value: '25.1%' },
            { key: 'd1', label: 'Draw 1', color: fill('draw', 1).color, value: '33.6%' },
            { key: 'd2', label: 'Draw 2', color: fill('draw', 2).color, value: '41.2%' },
            { key: 'd3', label: 'Draw 3', color: fill('draw', 3).color, value: '0.0%' },
          ]} />
          <Legend items={(['open', 'limp', 'fold'] as const).map((k) => ({
            key: k, label: k[0].toUpperCase() + k.slice(1), active: legendOn[k],
            color: k === 'open' ? fill('aggressive', 3).color : k === 'limp' ? fill('passive', 0, 'limp').color : fill('fold', 0).color,
            onClick: () => setLegendOn((p) => ({ ...p, [k]: !p[k] })),
          }))} />
        </div>
      </Spec>
      <Spec title="SparkLine">
        <div className={s.row}>
          <SparkLine points={[0.2, 0.5, 0.4, 0.9, 0.7, 1.1, 1.3, 1.2]} />
          <SparkLine points={[3, 2.5, 2.8, 1.9, 1.2, 0.8]} color="var(--danger)" width={120} height={24} />
          <SparkLine points={[1]} />
        </div>
      </Spec>
    </Section>
  );
}

// ─────────────────────────── tables ───────────────────────────

const ALL_COLS = [
  { key: 'class', label: 'Class', locked: true }, { key: 'prior', label: 'Prior' }, { key: 'mix', label: 'Mix' },
  { key: 'open', label: 'Open' }, { key: 'fold', label: 'Fold' }, { key: 'ev', label: 'EV' }, { key: 'kind', label: 'Type' },
];

function Tables() {
  const [sel, setSel] = useState<string | undefined>('pat9');
  const [checked, setChecked] = useState<Set<string>>(new Set(['draw1_8']));
  const [cols, setCols] = useColumnVisibility('gallery-classes', ALL_COLS.map((c) => c.key), ['class', 'prior', 'mix', 'open', 'ev', 'kind']);
  const rows = DEMO_CLASSES;
  const columns: DataTableColumn<DemoClassRow>[] = [
    selectionColumn({ rows, rowKey: (r) => r.slug, selected: checked, onChange: setChecked }),
    { key: 'class', header: 'Class', sticky: true, width: 96, sort: byText((r) => r.slug), cell: (r) => <span className={s.cls}>{r.label}</span> },
    { key: 'prior', header: 'Prior', align: 'right', sort: byNumber((r) => r.prior), cell: (r) => <span className={s.num}>{pct(r.prior)}</span> },
    {
      key: 'mix', header: 'Mix', width: 160, hideBelow: 'sm', cell: (r) => (
        <FreqBar ariaLabel={`${r.label} mix`} height={14} showLabels="never" segments={[
          { key: 'open', value: r.open, ...pick(fill('aggressive', 3)) }, { key: 'limp', value: r.limp, ...pick(fill('passive', 0, 'limp')) }, { key: 'fold', value: r.fold, ...pick(fill('fold', 0)) },
        ]} />
      ),
    },
    { key: 'open', header: 'Open', align: 'right', sort: byNumber((r) => r.open), cell: (r) => <span className={s.num}>{pct(r.open)}</span> },
    { key: 'fold', header: 'Fold', align: 'right', sort: byNumber((r) => r.fold), hideBelow: 'md', cell: (r) => <span className={s.num}>{pct(r.fold)}</span> },
    { key: 'ev', header: 'EV (bb)', align: 'right', width: 84, sort: byNumber((r) => r.ev), cell: (r) => <HeatCell value={r.ev} scale="div" domain={[-3, 3]} format={ev} /> },
    { key: 'kind', header: 'Type', hideBelow: 'md', sort: byText((r) => r.kind), cell: (r) => <span className={s.kind}>{r.kind}</span> },
  ];
  const shown = columns.filter((c) => c.key === '__select' || cols.includes(c.key));
  const total = rows.reduce((a, r) => a + r.prior * r.open, 0);
  return (
    <Section id="tables" title="Tables">
      <Spec title="DataTable" note="Sort by header (click / Enter), ↑/↓ rows, Enter selects; sticky header and first column; Mix hides below 600 px, Fold and Type below 900 px; cards on phones." wide test="datatable-fixture">
        <div className={s.toolbar}>
          <span className={s.note}>{checked.size} selected</span>
          <ColumnChooser columns={ALL_COLS} visible={cols} onChange={setCols} defaults={['class', 'prior', 'mix', 'open', 'ev', 'kind']} />
        </div>
        <div className={s.tableBox}>
          <DataTable
            rows={rows}
            columns={shown}
            rowKey={(r) => r.slug}
            selectedKey={sel}
            onRowClick={(r) => setSel(r.slug)}
            defaultSort={{ key: 'prior', dir: 'asc' }}
            mobile="cards"
            footer={<>Open overall <b className={s.num}>{pct(total)}</b> · demo data</>}
          />
        </div>
      </Spec>
      <Spec title="Dense, scroll on phones">
        <DataTable
          rows={rows.slice(0, 5)}
          dense
          columns={[
            { key: 'class', header: 'Class', cell: (r) => r.label },
            { key: 'prior', header: 'Prior', align: 'right', cell: (r) => <span className={s.num}>{pct(r.prior)}</span> },
            { key: 'ev', header: 'EV', align: 'right', cell: (r) => <span className={s.num}>{r.ev == null ? '—' : ev(r.ev)}</span> },
          ]}
          rowKey={(r) => r.slug}
        />
      </Spec>
      <Spec title="Empty">
        <DataTable rows={[] as DemoClassRow[]} columns={[{ key: 'class', header: 'Class', cell: (r) => r.label }, { key: 'ev', header: 'EV', cell: (r) => String(r.ev) }]}
          rowKey={(r) => r.slug} empty={<EmptyState icon="filter" title="No hands match" body="Clear a filter to see more." />} />
      </Spec>
    </Section>
  );
}

// ─────────────────────────── charts ───────────────────────────

function Charts() {
  const [cum, setCum] = useState(false);
  return (
    <Section id="charts" title="Charts">
      <Spec title="LineChart" note="Hover, or focus the plot and use ←/→; legend toggles series." wide>
        <LineChart
          xLabel="Depth (bb)"
          yLabel="EV (bb)"
          xTicks={EV_BY_DEPTH.depths}
          format={(v) => (v === 0 ? '0' : `${v > 0 ? '+' : ''}${v.toFixed(2)}`)}
          series={[
            { key: 'pat9', label: 'Pat 9', color: 'var(--draw-0)', points: EV_BY_DEPTH.depths.map((x, i) => ({ x, y: EV_BY_DEPTH.pat9[i] })) },
            { key: 'draw1_8', label: 'D1 to 8', color: 'var(--draw-2)', points: EV_BY_DEPTH.depths.map((x, i) => ({ x, y: EV_BY_DEPTH.draw1_8[i] })) },
            { key: 'draw1_10', label: 'D1 to 10', color: 'var(--act-fold)', points: EV_BY_DEPTH.depths.map((x, i) => ({ x, y: EV_BY_DEPTH.draw1_10[i] })) },
          ]}
        />
      </Spec>
      <Spec title="LineChart, empty and loading" note="No finite point (or every series hidden in the legend) shows an explicit state; loading is a Skeleton of the plot.">
        <div className={s.stack}>
          <LineChart xLabel="Depth (bb)" yLabel="EV (bb)" series={[{ key: 'none', label: 'Pat 9', color: 'var(--draw-0)', points: [] }]} />
          <div aria-busy="true" aria-label="Loading chart"><Skeleton shape="block" height={200} /></div>
        </div>
      </Spec>
      <Spec title="Histogram" note="One-card draw holding 8-5-3-2 (a K discarded, 47 unseen cards); cumulative reads “… or better”.">
        <div className={s.row}><Toggle checked={cum} onChange={setCum} label="Cumulative" /></div>
        <Histogram cumulative={cum} bins={DRAW_OUTCOMES.map((b, i) => ({ ...b, color: i < 3 ? 'var(--ok)' : i === 3 ? 'var(--warn)' : 'var(--danger)', hatch: i === 4 }))} />
      </Spec>
      <Spec title="Histogram, horizontal" note="The xs form.">
        <Histogram orientation="h" cumulative={cum} bins={DRAW_OUTCOMES.map((b) => ({ ...b }))} />
      </Spec>
      <Spec title="Histogram, empty and loading" note="No bins (or only zeros): “No data”.">
        <div className={s.stack}>
          <Histogram bins={[]} />
          <div aria-busy="true" aria-label="Loading histogram"><Skeleton shape="block" height={120} /></div>
        </div>
      </Spec>
    </Section>
  );
}

// ─────────────────────────── cards ───────────────────────────

const SIZES = ['xs', 'sm', 'md', 'lg'] as const;
const STATES = ['normal', 'selected', 'discard', 'dead', 'dim', 'new', 'back'] as const;

function Cards() {
  const [discards, setDiscards] = useState([false, false, false, false, true]);
  const [picked, setPicked] = useState<string[]>([]);
  const [game, setGame] = useState<GameSlug>('deuce');
  const [done, setDone] = useState<string | null>(null);
  const [compact, setCompact] = useState<string[]>(['Kc', '4d', '3h']);
  return (
    <Section id="cards" title="Cards">
      <Spec title="PlayingCard: sizes" note="2.5 : 3.5, md 36 × 50; ink from the suit variables (try the 2-colour deck).">
        <div className={s.row}>
          {SIZES.map((z, i) => <PlayingCard key={z} card={['As', 'Kd', '7h', 'Tc'][i]} size={z} />)}
        </div>
      </Spec>
      <Spec title="PlayingCard: states" wide>
        <div className={s.cardStates}>
          {STATES.map((st) => (
            <div key={st} className={s.cardState}>
              <PlayingCard card="8s" state={st} onClick={st === 'normal' || st === 'selected' || st === 'discard' ? () => {} : undefined} />
              <span className={s.note}>{st}</span>
            </div>
          ))}
        </div>
      </Spec>
      <Spec title="Hand" note="Click or Space toggles a discard; digits are the Practice keys.">
        <div className={s.stack}>
          <Hand label="Your cards · draw 1" cards={['9s', '7d', '5c', '4h', '2c']} discards={discards} onToggle={(i) => setDiscards((d) => d.map((x, k) => (k === i ? !x : x)))} />
          <Hand label="After the draw" size="sm" cards={['8s', '7d', '5c', '4h', '2c']} newIdx={[0]} />
          <Hand label="Villain" size="sm" cards={['', '', '', '', '']} />
        </div>
      </Spec>
      <Spec title="CardPicker" note="Type 7s, paste 7♠5♦4♣3♥2♠ / 10s9d8c7h6s / 7s 5d,4c 3h 2s; dead cards greyed; columns follow the game." wide test="cardpicker-fixture">
        <div className={s.row}>
          <Select ariaLabel="Game" value={game} onChange={(g) => { setGame(g); setPicked((p) => p.slice(0, handSize(g))); }} options={[
            { value: 'deuce', label: '2-7 (2 … A)' }, { value: 'a5', label: 'A-5 (A 2 … K)' }, { value: 'high', label: 'High (A K … 2)' },
            { value: 'badeucy', label: 'Badeucy' }, { value: 'badacey', label: 'Badacey' }, { value: 'archie', label: 'Archie 66' }, { value: 'badugi', label: 'Badugi (4 cards)' },
          ]} />
          <span className={s.note} data-test="cardpicker-value">{picked.join(' ') || '—'}</span>
          {done && <span className={s.note}>Done: {done}</span>}
        </div>
        <CardPicker value={picked} max={handSize(game)} dead={['Ah', 'Kd']} game={game} showLiveLabel onChange={setPicked} onDone={() => setDone(picked.join(''))} classSampler={game === 'deuce' ? DEMO_SAMPLER : undefined} />
      </Spec>
      <Spec title="CardPicker, compact" note="Badugi (4 cards), no dead cards.">
        <CardPicker value={compact} max={4} game="badugi" layout="compact" showLiveLabel onChange={setCompact} />
      </Spec>
    </Section>
  );
}

// ─────────────────────────── shell components (WP0a) ───────────────────────────

function Shell() {
  const [modal, setModal] = useState(false);
  const [popAnchor, setPopAnchor] = useState<HTMLButtonElement | null>(null);
  const [pop, setPop] = useState(false);
  const [text, setText] = useState('#pat8,#pat99');
  const [chip, setChip] = useState('cash');
  return (
    <Section id="shell" title="Shell components">
      <Spec title="Button" wide>
        <Row label="variants">
          <Button variant="primary" icon="play">Run</Button>
          <Button>Secondary</Button>
          <Button variant="ghost" icon="copy">Ghost</Button>
          <Button variant="danger">Delete</Button>
          <Button loading>Loading</Button>
          <Button disabled disabledReason="Pick 5 cards first">Disabled</Button>
        </Row>
        <Row label="actions">
          <Button variant="action" actionColor={fill('aggressive', 4).color} ink={fill('aggressive', 4).ink} kbd="R">Raise 8.5</Button>
          <Button variant="action" actionColor={fill('passive', 0, 'call').color} ink={fill('passive', 0, 'call').ink} kbd="C">Call 2.5</Button>
          <Button variant="action" actionColor={fill('fold', 0).color} ink={fill('fold', 0).ink} kbd="F">Fold</Button>
          <Button variant="action" actionColor={fill('allin', 7).color} ink={fill('allin', 7).ink} kbd="A">All-in</Button>
        </Row>
        <Row label="sizes">
          <Button size="sm">Small</Button><Button size="md">Medium</Button><Button size="lg">Large</Button>
          <IconButton icon="pin" label="Pin class" kbd="L" onClick={() => {}} />
          <IconButton icon="eye" label="Reveal" active onClick={() => {}} />
          <IconButton icon="gear" label="Settings" size="sm" onClick={() => {}} />
        </Row>
      </Spec>
      <Spec title="Chip, Kbd, Tooltip">
        <Row label="chips">
          {['cash', 'mtt'].map((c) => <Chip key={c} selected={chip === c} onClick={() => setChip(c)}>{c === 'cash' ? 'Cash' : 'MTT'}</Chip>)}
          <Chip swatch="var(--draw-2)" count="41.2%">Draw 2</Chip>
          <Chip glyph="◆" onRemove={() => {}}>Best</Chip>
          <Chip disabled disabledReason="Not solved">8-max</Chip>
        </Row>
        <Row label="kbd"><Kbd keys={['Shift', 'ArrowUp']} /><Kbd keys={['Alt', 'G']} /><Kbd keys={['?']} /></Row>
        <Row label="tooltip"><Tooltip content="Tooltips open on hover or keyboard focus, after a short delay."><Button size="sm" variant="ghost" icon="info">Hover me</Button></Tooltip></Row>
      </Spec>
      <Spec title="TextField, Popover, Modal">
        <TextField ariaLabel="Range" mono value={text} onChange={setText} error={text.includes('99') ? 'Unknown class "pat99"' : undefined} errorAt={text.indexOf('#pat99') >= 0 ? text.indexOf('#pat99') : undefined} prefix={<Icon name="search" />} />
        <Row>
          <button ref={setPopAnchor} type="button" className={s.linkish} onClick={() => setPop((p) => !p)}>Open popover</button>
          <Popover anchor={popAnchor} open={pop} onClose={() => setPop(false)}>
            <div className={s.popBody}><b>Popover</b><span className={s.note}>Esc or click outside closes.</span><Button size="sm" onClick={() => setPop(false)}>OK</Button></div>
          </Popover>
          <Button size="sm" onClick={() => setModal(true)}>Open modal</Button>
          <Modal open={modal} title="Train this spot" onClose={() => setModal(false)} footer={<><Button variant="ghost" onClick={() => setModal(false)}>Cancel</Button><Button variant="primary" onClick={() => setModal(false)}>Start</Button></>}>
            <p className={s.note}>Modal with focus trap; Esc closes.</p>
          </Modal>
        </Row>
      </Spec>
      <Spec title="Banner, Toast, EmptyState" wide>
        <div className={s.stack}>
          <Banner kind="warn" title="Off-path: BB never reaches this line in the displayed strategy" body="EVs are computed against the solver's raw profile, not an equilibrium value." />
          <Banner kind="info" title="Preview: preflop + draw solve (60k it)" action={{ label: 'Details', run: () => {} }} onDismiss={() => {}} />
          <Banner kind="error" title="Network error" action={{ label: 'Retry', run: () => {} }} />
          <div className={s.toasts}>
            <Toast id="a" kind="success" title="Link copied" onDismiss={() => {}} />
            <Toast id="b" kind="info" title="Snapped: nearest is 150bb" body="cash-125 is not solved" action={{ label: 'Undo', run: () => {} }} onDismiss={() => {}} />
          </div>
          <EmptyState icon="cards" title="No hand class of LP reaches this node in equilibrium." body="The line exists in the tree but is never played." action={{ label: 'Back', run: () => {} }} />
        </div>
      </Spec>
    </Section>
  );
}
