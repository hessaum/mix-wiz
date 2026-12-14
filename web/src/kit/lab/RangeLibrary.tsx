// Range library page (`#/lab/library`, SPEC §2.8): saved ranges per game, "Imported from Study" entries and `$macro`
// definitions, with add / edit / delete, validation against the range grammar, and JSON import / export.
import { useMemo, useState } from 'react';
import type { GameSlug, SavedRange } from '@contracts';
import { Button, Chip, EmptyState, Segmented, TextField } from '@ds';
import { CLASS_CATALOG, DSL_MACROS, GAMES, SHORT, gameLabel, parseHandDsl, parseSolutionKey, solutionTitle } from '@domain';
import { MACRO_TAG, deleteRange, exportRanges, importRanges, macrosFor, newRangeId, saveRange, useSavedRanges } from './rangeStore.ts';
import s from './lab.module.css';

export interface RangeLibraryProps {
  game: GameSlug;
  onOpenInLab?(r: SavedRange): void;
  onToast?(kind: 'info' | 'error' | 'success', title: string, body?: string): void;
}

interface Draft { id: string | null; name: string; game: GameSlug; text: string; tags: string; macro: boolean }
const blank = (game: GameSlug): Draft => ({ id: null, name: '', game, text: '', tags: '', macro: false });

export function RangeLibrary({ game, onOpenInLab, onToast }: RangeLibraryProps) {
  const all = useSavedRanges();
  const [scope, setScope] = useState<'game' | 'all'>('game');
  const [draft, setDraft] = useState<Draft>(() => blank(game));
  const [importText, setImportText] = useState<string | null>(null);
  const rows = all.filter((r) => scope === 'all' || r.game === game);
  const mine = rows.filter((r) => !r.source);
  const imported = rows.filter((r) => r.source);

  const parse = useMemo(() => {
    if (!draft.text.trim()) return null;
    const classes = CLASS_CATALOG[draft.game]?.map((c, i) => ({ ...c, short: SHORT[draft.game]?.[i] })) ?? [];
    return parseHandDsl(draft.text, draft.game, { classes, macros: macrosFor(draft.game, all) });
  }, [draft.text, draft.game, all]);
  const editingSource = draft.id ? all.find((r) => r.id === draft.id)?.source : undefined;
  const nameOk = draft.macro ? /^[A-Za-z0-9_]+$/.test(draft.name) && !DSL_MACROS.some((m) => m.name === draft.name) : draft.name.trim().length > 0;
  // an imported Study entry keeps its node reference; only its name and tags are edited
  const canSave = nameOk && (editingSource ? true : parse?.ok === true);

  const save = () => {
    if (!canSave) return;
    const prev = draft.id ? all.find((r) => r.id === draft.id) : undefined;
    const tags = draft.tags.split(',').map((t) => t.trim()).filter(Boolean).filter((t) => t !== MACRO_TAG);
    if (draft.macro) tags.push(MACRO_TAG);
    saveRange({ id: draft.id ?? newRangeId(), name: draft.name.trim(), game: draft.game, text: draft.text.trim(), tags, ...(prev?.source ? { source: prev.source } : {}) });
    onToast?.('success', draft.id ? 'Range updated' : 'Range saved', draft.name.trim());
    setDraft(blank(game));
  };
  const edit = (r: SavedRange) => setDraft({ id: r.id, name: r.name, game: r.game, text: r.text, tags: r.tags.filter((t) => t !== MACRO_TAG).join(', '), macro: r.tags.includes(MACRO_TAG) });
  const doExport = () => {
    const blob = new Blob([exportRanges()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'mixwiz-ranges.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const doImport = () => {
    if (importText == null) return;
    const r = importRanges(importText);
    if (r.ok) { onToast?.('success', `Imported ${r.count} range${r.count === 1 ? '' : 's'}`); setImportText(null); }
    else onToast?.('error', 'Import failed', r.reason);
  };

  const table = (list: SavedRange[]) => (
    <div className={s.tableWrap}>
      <table className={s.libTable}>
        <thead><tr><th>Name</th><th>Game</th><th>Range</th><th>Tags</th><th aria-label="Actions" /></tr></thead>
        <tbody>
          {list.map((r) => {
            const src = r.source ? parseSolutionKey(r.source.sol) : null;
            return (
              <tr key={r.id}>
                <td><b>{r.tags.includes(MACRO_TAG) ? `$${r.name}` : r.name}</b>{src && r.source && <div className={s.libMeta}>{solutionTitle(src)} · {r.source.tokens.join('-') || 'root'} · seat {r.source.seat}</div>}</td>
                <td>{gameLabel(r.game)}</td>
                <td className={s.textCell} title={r.text}>{r.text}</td>
                <td>{r.tags.filter((t) => t !== MACRO_TAG).join(', ') || (r.tags.includes(MACRO_TAG) ? 'macro' : '')}</td>
                <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                  {onOpenInLab && <Button size="sm" variant="ghost" onClick={() => onOpenInLab(r)}>Open</Button>}
                  <Button size="sm" variant="ghost" onClick={() => edit(r)}>Edit</Button>
                  <Button size="sm" variant="ghost" onClick={() => { deleteRange(r.id); onToast?.('info', 'Range deleted', r.name); }}>Delete</Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
  const macroClasses = CLASS_CATALOG[game]?.map((c) => ({ slug: c.slug }));

  return (
    <div className={s.lib}>
      <div className={s.row} style={{ justifyContent: 'space-between' }}>
        <Segmented size="sm" ariaLabel="Which ranges" value={scope} options={[{ value: 'game', label: `${gameLabel(game)} only` }, { value: 'all', label: 'All games' }]} onChange={(v) => setScope(v as 'game' | 'all')} />
        <span className={s.row}>
          <Button size="sm" variant="ghost" icon="copy" onClick={doExport} disabled={all.length === 0} disabledReason="Nothing to export">Export JSON</Button>
          <Button size="sm" variant="ghost" onClick={() => setImportText(importText == null ? '' : null)}>Import JSON…</Button>
        </span>
      </div>
      {importText != null && (
        <div className={s.libGroup}>
          <span className={s.micro}>Paste exported JSON</span>
          <textarea className={`${s.input} ${s.mono}`} style={{ height: 96, padding: 'var(--sp-4)' }} value={importText} onChange={(e) => setImportText(e.target.value)} aria-label="Ranges JSON" />
          <span className={s.row}><Button size="sm" variant="primary" onClick={doImport} disabled={!importText.trim()}>Import</Button><Button size="sm" variant="ghost" onClick={() => setImportText(null)}>Cancel</Button></span>
        </div>
      )}
      <div className={s.libGroup} data-test="lib-mine">
        <span className={s.micro}>My ranges and $macros</span>
        {mine.length === 0 ? (
          <EmptyState icon="cards" title={`No saved ranges${scope === 'game' ? ` for ${gameLabel(game)}` : ''}`} body="Save ranges from the equity calculator (L) or add one below." />
        ) : table(mine)}
      </div>
      <div className={s.libGroup} data-test="lib-imported">
        <span className={s.micro}>Imported from Study</span>
        {imported.length === 0
          ? <span className={s.libEmpty}>None yet. Set a Lab player to From Study (Study › Ranges › Open in Lab does this), then save it from the library drawer (L).</span>
          : table(imported)}
      </div>
      <div className={s.libGroup}>
        <span className={s.micro}>{draft.id ? 'Edit range' : 'Add a range'}</span>
        <div className={s.form}>
          <label htmlFor="lib-game">Game</label>
          <select id="lib-game" className={s.native} value={draft.game} onChange={(e) => setDraft({ ...draft, game: e.target.value as GameSlug })}>
            {GAMES.map((g) => <option key={g.slug} value={g.slug}>{g.label}</option>)}
          </select>
          <label>Name</label>
          <TextField value={draft.name} onChange={(v) => setDraft({ ...draft, name: v })} placeholder={draft.macro ? 'macro name, e.g. mysnows' : 'e.g. BB 3-bet bluffs'} ariaLabel="Name"
            error={draft.name && !nameOk ? (draft.macro ? 'Macro names use letters, digits and _ and must not shadow a built-in' : undefined) : undefined} />
          <label>Range</label>
          <TextField value={draft.text} onChange={(v) => setDraft({ ...draft, text: v })} mono placeholder="#pat8,#pat9!8s7d6c5h4s" ariaLabel="Range text"
            error={!editingSource && parse && !parse.ok ? parse.error : undefined} errorAt={!editingSource && parse && !parse.ok ? parse.at : undefined} onEnter={save} />
          <label>Tags</label>
          <TextField value={draft.tags} onChange={(v) => setDraft({ ...draft, tags: v })} placeholder="comma separated" ariaLabel="Tags" />
          <span />
          <span className={s.row}>
            <Chip selected={draft.macro} glyph={draft.macro ? '✓' : undefined} onClick={() => setDraft({ ...draft, macro: !draft.macro })}>Define as $macro</Chip>
            <span className={s.grow} />
            {draft.id && <Button size="sm" variant="ghost" onClick={() => setDraft(blank(game))}>Cancel</Button>}
            <Button size="sm" variant="primary" disabled={!canSave} disabledReason={!nameOk ? 'Type a valid name' : 'Fix the range text'} onClick={save}>{draft.id ? 'Update' : 'Save'}</Button>
          </span>
        </div>
      </div>
      <div className={s.libGroup} data-test="lib-macros">
        <span className={s.micro}>Built-in macros</span>
        <div className={s.tableWrap}>
          <table className={s.libTable}>
            <thead><tr><th>Macro</th><th>Means</th><th>In {gameLabel(game)}</th></tr></thead>
            <tbody>
              {DSL_MACROS.map((m) => {
                const t = m.name === 'nopair' || m.name === 'rainbow' ? 'built-in test' : m.text(game, macroClasses);
                return (
                  <tr key={m.name}>
                    <td className={s.mono}><b>${m.name}</b></td>
                    <td style={{ whiteSpace: 'normal' }}>{m.describe}</td>
                    <td className={s.textCell} title={t ?? m.why}>{t ?? `not defined (${m.why ?? 'not available'})`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
