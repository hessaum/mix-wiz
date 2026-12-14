// Library drawer (SPEC §2.8, `L` in the Lab scope): saved ranges (name, game, text, tags), "Imported from Study" entries
// and `$macro` definitions. Click loads into the focused player; Ctrl/⌘-click unions with the current text.
import { useState, type MouseEvent } from 'react';
import type { GameSlug, SavedRange } from '@contracts';
import { Button, Drawer, EmptyState, Segmented, TextField } from '@ds';
import { DSL_MACROS, gameLabel, parseSolutionKey, solutionTitle } from '@domain';
import { MACRO_TAG, newRangeId, saveRange, useSavedRanges } from './rangeStore.ts';
import s from './lab.module.css';

export interface LibraryDrawerProps {
  open: boolean;
  game: GameSlug;
  /** `union` is true for Ctrl/⌘-click (append to the current text). */
  onPick(r: SavedRange, union: boolean): void;
  onClose(): void;
  /** The focused player's current range text, offered for "Save current". A From-Study player carries `source` and is
   *  saved as an "Imported from Study" entry. */
  current?: { text: string; label: string; source?: SavedRange['source'] } | null;
  onManage?(): void;
}

export function LibraryDrawer({ open, game, onPick, onClose, current, onManage }: LibraryDrawerProps) {
  const all = useSavedRanges();
  const [scope, setScope] = useState<'game' | 'all'>('game');
  const [name, setName] = useState('');
  const list = all.filter((r) => scope === 'all' || r.game === game);
  const mine = list.filter((r) => !r.source && !r.tags.includes(MACRO_TAG));
  const imported = list.filter((r) => r.source);
  const macros = list.filter((r) => r.tags.includes(MACRO_TAG));
  const pick = (e: MouseEvent, r: SavedRange) => onPick(r, e.ctrlKey || e.metaKey);
  const save = () => {
    if (!current?.text.trim() || !name.trim()) return;
    saveRange({ id: newRangeId(), name: name.trim(), game, text: current.text.trim(), tags: current.source ? ['study'] : [], ...(current.source ? { source: current.source } : {}) });
    setName('');
  };
  const item = (r: SavedRange) => {
    const src = r.source ? parseSolutionKey(r.source.sol) : null;
    return (
      <li key={r.id}>
        <button type="button" className={s.libItem} onClick={(e) => pick(e, r)} title="Click: load · Ctrl/⌘-click: add to the current range">
          <span className={s.libName}>{r.tags.includes(MACRO_TAG) ? `$${r.name}` : r.name}</span>
          <span className={s.libMeta}>{gameLabel(r.game)}{r.tags.filter((t) => t !== MACRO_TAG).map((t) => ` · ${t}`).join('')}</span>
          <span className={s.libText}>{r.text}</span>
          {src && r.source && <span className={s.libMeta} style={{ gridColumn: '1 / 3' }}>{solutionTitle(src)} · {r.source.tokens.join('-') || 'root'} · seat {r.source.seat}</span>}
        </button>
      </li>
    );
  };
  return (
    <Drawer open={open} side="right" width={400} title="Range library" onClose={onClose}>
      <div className={s.lib}>
        <div className={s.row} style={{ justifyContent: 'space-between' }}>
          <Segmented size="sm" ariaLabel="Which ranges" value={scope} options={[{ value: 'game', label: gameLabel(game) }, { value: 'all', label: 'All games' }]} onChange={(v) => setScope(v as 'game' | 'all')} />
          {onManage && <Button size="sm" variant="ghost" onClick={onManage}>Manage…</Button>}
        </div>
        {current && (
          <div className={s.libGroup}>
            <span className={s.micro}>Save {current.label}{current.source ? ' (imported from Study)' : ''}</span>
            <div className={s.row}>
              <span className={s.grow}><TextField value={name} onChange={setName} placeholder="Name" ariaLabel="Range name" onEnter={save} /></span>
              <Button size="sm" disabled={!name.trim() || !current.text.trim()} disabledReason={!current.text.trim() ? 'The focused player has no range text' : 'Type a name'} onClick={save}>Save</Button>
            </div>
            <span className={s.libText} style={{ gridColumn: 'auto' }}>{current.text || '(empty)'}</span>
          </div>
        )}
        <div className={s.libGroup}>
          <span className={s.micro}>My ranges</span>
          {mine.length ? <ul className={s.lib} style={{ gap: 'var(--sp-3)', listStyle: 'none', margin: 0, padding: 0 }}>{mine.map(item)}</ul>
            : <span className={s.libEmpty}>No saved ranges{scope === 'game' ? ` for ${gameLabel(game)}` : ''} yet.</span>}
        </div>
        <div className={s.libGroup}>
          <span className={s.micro}>Imported from Study</span>
          {imported.length ? <ul className={s.lib} style={{ gap: 'var(--sp-3)', listStyle: 'none', margin: 0, padding: 0 }}>{imported.map(item)}</ul>
            : <span className={s.libEmpty}>Set a player to From Study (Study › Ranges › Open in Lab does this), then save it above to keep its reach-weighted range here.</span>}
        </div>
        <div className={s.libGroup}>
          <span className={s.micro}>Macros</span>
          <ul className={s.lib} style={{ gap: 'var(--sp-3)', listStyle: 'none', margin: 0, padding: 0 }}>
            {macros.map(item)}
            {DSL_MACROS.map((m) => (
              <li key={m.name}>
                <button type="button" className={s.libItem} onClick={(e) => onPick({ id: `builtin:${m.name}`, name: m.name, game, text: `$${m.name}`, tags: ['builtin'] }, e.ctrlKey || e.metaKey)}>
                  <span className={s.libName}>${m.name}</span>
                  <span className={s.libMeta}>built-in</span>
                  <span className={s.libText}>{m.describe}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        {all.length === 0 && !current && <EmptyState icon="cards" title="Your library is empty" body="Save a player's range here, or import one from Study." />}
      </div>
    </Drawer>
  );
}
