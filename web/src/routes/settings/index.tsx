// `#/settings` (§1.4, §2.11, §7): Appearance (deck, colour-vision theme, density, motion, key hints), Units, Study
// defaults, Practice defaults (hotkey preset), Data (storage estimate, memory cache stats, clear cached solution files,
// export / import practice history + drills) and Keyboard (registry listing, Import / Export bindings JSON). Every
// control writes prefs immediately (persisted by the store). Owner: WP7.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Drill, HotkeyDeclaration, HotkeyListing, Prefs } from '@contracts';
import { PRACTICE_HOTKEYS } from '@contracts';
import { useHistoryStore, useHotkeyRegistry, usePrefs, useToast } from '@app';
import { cacheStats, clearMemoryCaches, listDrills, saveDrill } from '@data';
import { actionFill, Button, Kbd, Toggle } from '@ds';
import { REPORT_HOTKEYS } from '@kit/reports';
import { Choice } from './Choice.tsx';
import { keyboardGroups } from './keyboard.ts';
import s from './Settings.module.css';

const SECTIONS = [
  { id: 'appearance', label: 'Appearance' },
  { id: 'units', label: 'Units' },
  { id: 'study', label: 'Study defaults' },
  { id: 'practice', label: 'Practice defaults' },
  { id: 'data', label: 'Data' },
  { id: 'keyboard', label: 'Keyboard' },
] as const;

function Section({ id, title, note, children }: { id: string; title: string; note?: string; children: ReactNode }) {
  return (
    <section id={`settings-${id}`} className={s.section} aria-labelledby={`settings-${id}-h`}>
      <div className={s.sectionHead}>
        <h2 id={`settings-${id}-h`} className={s.h2}>{title}</h2>
        {note && <p className={s.sectionNote}>{note}</p>}
      </div>
      {children}
    </section>
  );
}

function Row({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className={s.row}>
      <div className={s.rowText}><span className={s.rowLabel}>{label}</span>{hint && <span className={s.rowHint}>{hint}</span>}</div>
      <div className={s.rowControl}>{children}</div>
    </div>
  );
}

export default function SettingsRoute() {
  const { prefs, set } = usePrefs();
  const p = <K extends keyof Prefs>(k: K) => (v: Prefs[K]) => set({ [k]: v } as Partial<Prefs>);
  return (
    <div className={s.page} data-test="settings-page">
      <nav className={s.nav} aria-label="Settings sections">
        <h1 className={s.navTitle}>Settings</h1>
        {SECTIONS.map((x) => <a key={x.id} className={s.navLink} href={`#settings-${x.id}`} onClick={(e) => { e.preventDefault(); document.getElementById(`settings-${x.id}`)?.scrollIntoView({ block: 'start' }); }}>{x.label}</a>)}
      </nav>
      <div className={s.main}>
        <Section id="appearance" title="Appearance">
          <Row label="Card deck" hint="Four colours give each suit its own colour; two colours use red and black only.">
            <Choice label="Card deck" value={prefs.deck} onChange={p('deck')} options={[
              { value: '4', label: <><SuitSwatch four /> 4-colour</>, test: 'deck-4' },
              { value: '2', label: <><SuitSwatch /> 2-colour</>, test: 'deck-2' },
            ]} />
          </Row>
          <Row label="Colour theme" hint="The colour-vision-friendly theme moves action colours to a blue / orange / purple set with distinct lightness.">
            <Choice label="Colour theme" value={prefs.theme} onChange={p('theme')} options={[
              { value: 'dark', label: <><ThemeSwatch theme="dark" /> Standard</>, test: 'theme-dark' },
              { value: 'dark-cvd', label: <><ThemeSwatch theme="dark-cvd" /> Colour-vision friendly</>, test: 'theme-cvd' },
            ]} />
          </Row>
          <Row label="Density">
            <Choice label="Density" value={prefs.density} onChange={p('density')} options={[{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]} />
          </Row>
          <Row label="Reduce motion" hint="System follows your operating system setting.">
            <Choice label="Reduce motion" value={prefs.reduceMotion} onChange={p('reduceMotion')} options={[{ value: 'system', label: 'System' }, { value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]} />
          </Row>
          <Row label="Keyboard hints" hint="Show key caps next to controls (always hidden on touch screens).">
            <Toggle label="Keyboard hints" checked={prefs.hotkeyHints} onChange={p('hotkeyHints')} />
          </Row>
        </Section>

        <Section id="units" title="Units">
          <Row label="Bet sizes" hint={<>Toggle anywhere with <Kbd keys={['Space']} /></>}>
            <Choice label="Bet sizes" value={prefs.sizeUnit} onChange={p('sizeUnit')} options={[{ value: 'bb', label: 'Big blinds' }, { value: 'pot', label: '% of pot' }]} />
          </Row>
          <Row label="EV" hint={<>Toggle anywhere with <Kbd keys={['Shift', 'Space']} /></>}>
            <Choice label="EV unit" value={prefs.evUnit} onChange={p('evUnit')} options={[{ value: 'bb', label: 'Big blinds' }, { value: 'pot', label: '% of pot' }]} />
          </Row>
          <Row label="Triple Draw amounts" hint="Fixed-limit amounts in big blinds or small bets (1 SB = 1 bb in this abstraction).">
            <Choice label="Triple Draw amounts" value={prefs.flUnit} onChange={p('flUnit')} options={[{ value: 'bb', label: 'Big blinds' }, { value: 'sb', label: 'Small bets' }]} />
          </Row>
        </Section>

        <Section id="study" title="Study defaults" note="Used when a link does not say otherwise; links always win.">
          <Row label="Action grouping" hint={<>Cycle with <Kbd keys={['S']} /></>}>
            <Choice label="Action grouping" value={prefs.grouping} onChange={p('grouping')} options={[{ value: 'all', label: 'All' }, { value: 'grouped', label: 'Grouped' }, { value: 'simple', label: 'Simple' }, { value: 'graph', label: 'Graph' }]} />
          </Row>
          <Row label="Matrix scale" hint="By reach sizes cells by how often the class arrives; Uniform gives every class the same size; Relative scales to the largest cell.">
            <Choice label="Matrix scale" value={prefs.scale} onChange={p('scale')} options={[{ value: 'rh', label: 'By reach' }, { value: 'fh', label: 'Uniform' }, { value: 'nm', label: 'Relative' }]} />
          </Row>
          <Row label="Class view" hint={<>Matrix or table (<Kbd keys={['W']} />); Auto picks by screen width.</>}>
            <Choice label="Class view" value={prefs.matrixMode} onChange={p('matrixMode')} options={[{ value: 'auto', label: 'Auto' }, { value: 'm', label: 'Matrix' }, { value: 't', label: 'Table' }]} />
          </Row>
          <Row label="Layout">
            <Choice label="Layout" value={prefs.layout} onChange={p('layout')} options={[{ value: 'split', label: 'Split' }, { value: 'split-m', label: 'Split + matrix' }, { value: 'focus', label: 'Focus' }, { value: 'wide', label: 'Wide' }, { value: 'wide-m', label: 'Wide + matrix' }]} />
          </Row>
          <Row label="Detail panel size">
            <Choice label="Detail panel size" value={prefs.panelSize} onChange={p('panelSize')} options={[{ value: 'S', label: 'S' }, { value: 'M', label: 'M' }, { value: 'L', label: 'L' }]} />
          </Row>
          <Row label="Compare EV threshold" hint="EV differences smaller than this (bb) count as indifferent in Compare EV.">
            <input className={s.numInput} type="number" min={0} max={5} step={0.01} aria-label="Compare EV threshold in bb" value={prefs.cmpThresholdBb}
              onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v >= 0) set({ cmpThresholdBb: v }); }} />
          </Row>
          <Row label="Open the solution picker" hint="When Study opens without a solution in the link.">
            <Toggle label="Open the solution picker" checked={prefs.showPickerOnStudy} onChange={p('showPickerOnStudy')} />
          </Row>
          <Row label="Study tour" hint="The four-step introduction shown the first time Study opens.">
            <Button size="sm" variant="secondary" disabled={!prefs.tourDone} disabledReason="The tour has not run yet" onClick={() => set({ tourDone: false })}>Show again</Button>
          </Row>
        </Section>

        <Section id="practice" title="Practice defaults">
          <Row label="Hotkey preset" hint={prefs.hotkeyPreset === 'legacy' ? 'A bet / raise (smallest size) · S check / call · D fold; Study this spot moves to G.' : 'Digits pick actions; desktop-solver conventions elsewhere.'}>
            <Choice label="Hotkey preset" value={prefs.hotkeyPreset} onChange={p('hotkeyPreset')} options={[{ value: 'default', label: 'Default' }, { value: 'legacy', label: 'Legacy A / S / D', test: 'preset-legacy' }]} />
          </Row>
          <Row label="Table info box">
            <Choice label="Table info box" value={prefs.infoboxMode} onChange={p('infoboxMode')} options={[{ value: 'text', label: 'Text' }, { value: 'table', label: 'Seats' }]} />
          </Row>
          <Row label="Review row density">
            <Choice label="Review row density" value={prefs.reviewDensity} onChange={p('reviewDensity')} options={[{ value: 'S', label: 'S' }, { value: 'M', label: 'M' }, { value: 'L', label: 'L' }]} />
          </Row>
        </Section>

        <DataSection />
        <KeyboardSection />
      </div>
    </div>
  );
}

function SuitSwatch({ four }: { four?: boolean }) {
  const tokens = four ? ['--suit-s', '--suit-h', '--suit-d', '--suit-c'] : ['--suit-s', '--suit-h', '--suit-h', '--suit-s'];
  return <span className={s.swatches} aria-hidden>{tokens.map((t, i) => <span key={i} className={s.sw} style={{ background: four ? `var(${t})` : i % 3 === 0 ? 'var(--text)' : 'var(--suit-h)' }} />)}</span>;
}

function ThemeSwatch({ theme }: { theme: Prefs['theme'] }) {
  const fams = [{ family: 'aggressive', level: 1 }, { family: 'passive', level: 0, key: 'call' }, { family: 'fold', level: 0 }, { family: 'draw', level: 2 }] as const;
  return <span className={s.swatches} aria-hidden>{fams.map((f, i) => <span key={i} className={s.sw} style={{ background: actionFill(f, theme).hex }} />)}</span>;
}

const fmtBytes = (b: number | undefined) => (b == null ? '—' : b > 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.round(b / 1e3)} KB`);

/** User-facing names of the memory cache tiers (data/cache.ts CACHE_CAPS). */
const CACHE_LABEL: Record<string, { label: string; sub: string }> = {
  big: { label: 'Large solution files in memory', sub: 'full-hand and walk trees' },
  bin: { label: 'Hand tables in memory', sub: 'class and tier lookup tables' },
  small: { label: 'Small files in memory', sub: 'preflop solves, manifests, summaries' },
};

const DRILL_FAMILIES = new Set(['hu', 'mw', 'rc', 'td']);
/** Shape check of an imported drill (the drill builder validates the rest when it is opened). */
function isImportableDrill(d: unknown): d is Drill {
  if (!d || typeof d !== 'object') return false;
  const x = d as Partial<Drill>;
  return x.version === 1 && typeof x.id === 'string' && x.id.length > 0 && typeof x.name === 'string'
    && !!x.sol && typeof x.sol === 'object' && DRILL_FAMILIES.has(String(x.sol.family)) && typeof x.sol.game === 'string' && Array.isArray(x.sol.depths)
    && !!x.mode && typeof x.mode === 'object' && typeof x.mode.handsPerSession === 'number'
    && !!x.start && typeof x.start === 'object' && !!x.hands && typeof x.hands === 'object' && !!x.display && typeof x.display === 'object';
}

function DataSection() {
  const toast = useToast();
  const store = useHistoryStore();
  const [est, setEst] = useState<{ usage?: number; quota?: number } | null>(null);
  const [stats, setStats] = useState(() => cacheStats());
  const [rangesEntries, setRangesEntries] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ text: string; err?: boolean } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const refresh = async () => {
    setStats(cacheStats());
    try { setEst(await navigator.storage?.estimate?.() ?? null); } catch { setEst(null); }
    try {
      if (!('caches' in window)) { setRangesEntries(null); return; }
      let n = 0;
      for (const name of await caches.keys()) {
        const c = await caches.open(name);
        n += (await c.keys()).filter((r) => new URL(r.url).pathname.includes('/ranges/')).length;
      }
      setRangesEntries(n);
    } catch { setRangesEntries(null); }
  };
  useEffect(() => {
    let alive = true;
    void (async () => { if (alive) await refresh(); })();
    return () => { alive = false; };
  }, []);
  const clearRanges = async () => {
    clearMemoryCaches();
    let n = 0;
    try {
      if ('caches' in window) {
        for (const name of await caches.keys()) {
          const c = await caches.open(name);
          for (const r of await c.keys()) if (new URL(r.url).pathname.includes('/ranges/')) { await c.delete(r); n++; }
        }
      }
    } catch { /* cache storage unavailable */ }
    await refresh();
    toast.show({ kind: 'success', title: 'Cached solution files cleared', body: `${n} stored file${n === 1 ? '' : 's'} removed; memory caches emptied. Files download again when needed.` });
  };
  const exportAll = async () => {
    const history = (await store.available()) ? JSON.parse(await store.exportAll()) as unknown : null;
    const blob = new Blob([JSON.stringify({ app: 'mixwiz', version: 1, exportedAt: new Date().toISOString(), history, drills: listDrills() }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mixwiz-practice-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMsg({ text: 'Exported practice history and drills.' });
  };
  const importFile = async (f: File) => {
    try {
      const data = JSON.parse(await f.text()) as { history?: unknown; drills?: unknown };
      if (!data || typeof data !== 'object') throw new Error('not a Mix Wiz export file');
      let hands = 0;
      if (data.history != null) {
        if (await store.available()) hands = await store.importAll(JSON.stringify(data.history));
      }
      const list: unknown[] = Array.isArray(data.drills) ? data.drills : [];
      const drills = list.filter(isImportableDrill);
      const skipped = list.length - drills.length;
      let failed = 0;
      for (const d of drills) { try { saveDrill(d); } catch { failed++; } }
      const ok = drills.length - failed;
      setMsg({ text: `Imported ${hands} hand${hands === 1 ? '' : 's'} and ${ok} drill${ok === 1 ? '' : 's'}.${skipped + failed ? ` Skipped ${skipped + failed} drill${skipped + failed === 1 ? '' : 's'} that ${skipped + failed === 1 ? 'is' : 'are'} not a valid Mix Wiz drill.` : ''}`, err: skipped + failed > 0 && ok === 0 && hands === 0 });
    } catch (e) {
      setMsg({ text: `Import failed: ${e instanceof Error ? e.message : String(e)}`, err: true });
    }
  };
  return (
    <Section id="data" title="Data" note="Everything stays in this browser. Solution files are cached for offline use; practice history lives in IndexedDB.">
      <div className={s.stats} data-test="data-stats">
        <div className={s.stat}><span className={s.statLabel}>Storage used</span><span className={s.statValue}>{fmtBytes(est?.usage)}</span><span className={s.statSub}>of {fmtBytes(est?.quota)} available</span></div>
        <div className={s.stat}><span className={s.statLabel}>Solution files saved offline</span><span className={s.statValue}>{rangesEntries ?? '—'}</span><span className={s.statSub}>{rangesEntries == null ? 'offline cache unavailable' : 'files kept for offline use'}</span></div>
        {(Object.keys(stats) as (keyof typeof stats)[]).map((k) => (
          <div key={k} className={s.stat} title={stats[k].keys.join('\n')}>
            <span className={s.statLabel}>{CACHE_LABEL[k]?.label ?? `Memory cache (${k})`}</span>
            <span className={s.statValue}>{stats[k].entries} <span className={s.statSub}>of {stats[k].cap} slots</span></span>
            <span className={s.statSub}>{CACHE_LABEL[k]?.sub ?? ''}{stats[k].entries ? ` · ${stats[k].keys.slice(0, 2).map((x) => x.replace(/^[^:]*:/, '')).join(', ')}` : ' · empty'}</span>
          </div>
        ))}
      </div>
      <Row label="Clear cached solution files" hint="Deletes the solution files saved for offline use and empties the memory caches.">
        <Button size="sm" variant="danger" onClick={() => void clearRanges()}>Clear</Button>
      </Row>
      <Row label="Practice history and drills" hint="One JSON file with your hands, sessions and saved drills.">
        <Button size="sm" variant="secondary" onClick={() => void exportAll()}>Export</Button>
        <Button size="sm" variant="secondary" onClick={() => fileRef.current?.click()}>Import</Button>
        <input ref={fileRef} className={s.hiddenFile} type="file" accept="application/json,.json" aria-label="Import practice file" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ''; }} />
      </Row>
      {msg && <p className={`${s.msg} ${msg.err ? s.msgErr : ''}`} role="status" style={{ padding: '0 var(--sp-6) var(--sp-5)' }}>{msg.text}</p>}
    </Section>
  );
}

/** Practice table bindings (§2.9.8, published ids), declared so they are listed even when no practice table is open. */
const PRACTICE_LABELS: Record<keyof typeof PRACTICE_HOTKEYS, string> = {
  fold: 'Fold', call: 'Check / call', raise: 'Bet / raise (opens sizes)', allin: 'All-in', pat: 'Stand pat', next: 'Continue / next hand',
  nextN: 'Next hand', rewind: 'Rewind (change your action, unscored)', study: 'Study this spot', reveal: 'Reveal (unscored)', info: 'Info panel', close: 'Close panels / pause menu',
};
const PRACTICE_DECLARATIONS: HotkeyDeclaration[] = (Object.keys(PRACTICE_HOTKEYS) as (keyof typeof PRACTICE_HOTKEYS)[])
  .map((k) => ({ id: PRACTICE_HOTKEYS[k].id, keys: PRACTICE_HOTKEYS[k].keys, label: PRACTICE_LABELS[k], group: 'Table' }));
const REPORT_DECLARATIONS: HotkeyDeclaration[] = Object.values(REPORT_HOTKEYS);

function KeyboardSection() {
  const reg = useHotkeyRegistry();
  const [text, setText] = useState('');
  const [msg, setMsg] = useState<{ text: string; err?: boolean } | null>(null);
  const { declare } = reg;
  // Practice (published ids) and Reports (WP7's own table) are declared so they list while not mounted; declare() is
  // idempotent and notifies only on a change
  useEffect(() => { declare('practice', PRACTICE_DECLARATIONS); declare('reports', REPORT_DECLARATIONS); }, [declare]);
  // Study, Review and Lab are declared by the shell at app start (contracts/hotkeys.ts), so every scope is listed
  const groups = keyboardGroups(reg.declared());
  return (
    <Section id="keyboard" title="Keyboard" note="Every binding with its current keys (the Practice preset and your overrides applied), by screen. Some only act in context (multiway seats, Triple Draw streets, an open hand). Bindings can be exported and imported as JSON (overrides by binding id; conflicting keys are rejected).">
      <div className={s.keysWrap}>
        <table className={s.keys} data-test="keyboard-list">
          <thead><tr><th scope="col">Action</th><th scope="col">Keys</th><th scope="col">Scope</th></tr></thead>
          <tbody>
            {groups.map((g) => (
              <KeyGroup key={g.title} title={g.title} items={g.items} />
            ))}
          </tbody>
        </table>
      </div>
      <div className={s.io}>
        <div className={s.ioRow}>
          <Button size="sm" variant="secondary" icon="copy" onClick={() => { const j = reg.exportJson(); setText(j); void navigator.clipboard?.writeText(j).catch(() => {}); setMsg({ text: 'Bindings exported below (and copied).' }); }}>Export bindings (JSON)</Button>
          <Button size="sm" variant="secondary" disabled={!text.trim()} disabledReason="Paste bindings JSON first" onClick={() => {
            const r = reg.importJson(text);
            setMsg(r.ok ? { text: `Imported ${r.count} binding${r.count === 1 ? '' : 's'}.` } : { text: `Not imported: ${r.reason}`, err: true });
          }}>Import bindings (JSON)</Button>
        </div>
        <textarea className={s.textarea} aria-label="Bindings JSON" value={text} spellCheck={false} placeholder='{"study.train": "T"}' onChange={(e) => setText(e.target.value)} />
        {msg && <p className={`${s.msg} ${msg.err ? s.msgErr : ''}`} role="status">{msg.text}</p>}
      </div>
    </Section>
  );
}

function KeyGroup({ title, items }: { title: string; items: readonly HotkeyListing[] }) {
  return (
    <>
      <tr className={s.groupRow}><th colSpan={3} scope="colgroup">{title}</th></tr>
      {items.map((l) => (
        <tr key={l.id}>
          <td>{l.label}</td>
          <td><Kbd keys={l.keys.split('+')} />{l.keys !== l.defaultKeys && <span className={s.changed}>changed (default {l.defaultKeys})</span>}</td>
          <td className={s.rowHint}>{l.scope}</td>
        </tr>
      ))}
    </>
  );
}
