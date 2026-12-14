// One player of the Lab situation (SPEC §2.8): spec kind [Hand | Classes | Range | From Study], the cards / classes /
// range text with live combo count and inline errors, the draw policy, and Triple Draw history chips.
import { useMemo, useState, type ReactNode } from 'react';
import type { DrawPolicy, GameSlug, PlayerSpec } from '@contracts';
import { Button, CardPicker, Chip, Hand, Icon, Popover, Segmented, TextField, Tooltip } from '@ds';
import { dslExamples, handSize, parseSolutionKey, solutionTitle } from '@domain';
import { call, ensureTable } from '@data';
import { EstimateTag } from '@kit/honest';
import { HistoryChips } from './HistoryChips.tsx';
import { PolicySelect } from './PolicySelect.tsx';
import { labClassSampler, type ClassSamplerDeps } from './classSampler.ts';
import { fmtCombos, fmtPct, playerColor } from './util.ts';
import s from './lab.module.css';

export interface PlayerCount {
  combos: number; share: number; pending: boolean; needsTable: boolean; exact: boolean; error?: string | null;
  /** Set when the game has no hand table, so class / percent counts can never be computed (Badugi). */
  unavailable?: string | null;
}

export interface PlayerRowProps {
  index: number;
  game: GameSlug;
  value: PlayerSpec;
  onChange(p: PlayerSpec): void;
  onRemove?(): void;
  focused?: boolean;
  onFocus?(): void;
  /** Draws remaining (policies only matter when ≥ 1). */
  dr?: number;
  /** Past draw rounds shown as history chips (Triple Draw, dr < 3). */
  historyRounds?: number;
  classes?: { slug: string; label: string; short?: string }[];
  /** Cards used by other players and the dead list (greyed in the picker, rejected as duplicates). */
  used?: string[];
  count?: PlayerCount | null;
  rangeError?: { message: string; at: number } | null;
  /** Text of the §2.8 default policy for this player. */
  defaultPolicyText?: string;
  /** Text of the policy actually played (shown next to the select). */
  resolvedPolicyText?: string;
  pickerOpen?: boolean;
  onPickerOpen?(open: boolean): void;
  /** Enter inside the player's text fields (the Lab runs when the situation is valid). */
  onEnter?(): void;
}

type Mode = PlayerSpec['kind'];
const MODES: { value: Mode; label: string }[] = [
  { value: 'hand', label: 'Hand' }, { value: 'classes', label: 'Classes' }, { value: 'range', label: 'Range' }, { value: 'node', label: 'From Study' },
];
const RANKS = '23456789TJQKA';

function parseCards(text: string): string[] | null {
  const t = text.replace(/[\s,]+/g, '');
  const out: string[] = [];
  let i = 0;
  while (i < t.length) {
    let r: string;
    if (t.startsWith('10', i)) { r = 'T'; i += 2; } else { r = t[i].toUpperCase(); i++; }
    if (!RANKS.includes(r)) return null;
    const su = ({ c: 'c', d: 'd', h: 'h', s: 's', '♣': 'c', '♦': 'd', '♥': 'h', '♠': 's' } as Record<string, string>)[t[i]?.toLowerCase() ?? ''] ?? null;
    if (!su) return null;
    i++;
    out.push(r + su);
  }
  return out;
}

function handText(p: Extract<PlayerSpec, { kind: 'hand' }>): string {
  if (p.discards) return `${p.cards.filter((c) => !p.discards?.includes(c)).join('')}/${p.discards.join('')}`;
  return p.cards.join('');
}

/** Converts a player when its kind changes, keeping what can be kept. */
function convert(p: PlayerSpec, to: Mode, classes: { slug: string }[]): PlayerSpec {
  const base = { policy: null as DrawPolicy | null, ...(p.history ? { history: p.history } : {}) };
  if (to === p.kind) return p;
  switch (to) {
    case 'hand': return { kind: 'hand', cards: [], ...base };
    case 'classes': {
      if (p.kind === 'range') {
        const keys = p.text.split(',').map((x) => /^\s*#([A-Za-z0-9_]+)\s*$/.exec(x)?.[1]).filter((x): x is string => !!x && classes.some((c) => c.slug === x));
        return { kind: 'classes', classes: keys.map((key) => ({ key, weight: 1 })), ...base };
      }
      return { kind: 'classes', classes: [], ...base };
    }
    case 'range': {
      if (p.kind === 'classes') return { kind: 'range', text: p.classes.map((c) => `#${c.key}${c.weight !== 1 ? `@${c.weight}` : ''}`).join(','), ...base };
      if (p.kind === 'hand' && p.cards.length) return { kind: 'range', text: p.cards.join(''), ...base };
      return { kind: 'range', text: '', ...base };
    }
    case 'node': return { kind: 'node', sol: 'hu:deuce:cash:100:full', tokens: ['r', 'c'], seat: 1, ...base };
  }
}

export function PlayerRow(props: PlayerRowProps) {
  const { index, game, value, onChange, onRemove, focused, onFocus, dr = 1, historyRounds = 0, classes = [], used = [], count, rangeError,
    defaultPolicyText, resolvedPolicyText, pickerOpen = false, onPickerOpen, onEnter } = props;
  const n = handSize(game);
  const label = `P${index + 1}`;
  const color = playerColor(index);
  const [pickAnchor, setPickAnchor] = useState<HTMLElement | null>(null);
  const [helpAnchor, setHelpAnchor] = useState<HTMLElement | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);

  return (
    <div className={s.player} data-focused={focused ? '' : undefined} style={{ ['--p-color' as string]: color }} onFocusCapture={onFocus} data-test={`player-${index + 1}`}
      tabIndex={-1} role="group" aria-label={`Player ${index + 1}`}>
      <button type="button" className={s.playerTag} onClick={onFocus} aria-label={`Focus ${label} (key ${index + 1})`} title={`${label} · press ${index + 1} to focus`}>{index + 1}</button>
      <div className={s.playerMain}>
        <div className={s.playerHead}>
          <Segmented size="sm" ariaLabel={`${label} input`} value={value.kind} options={MODES} onChange={(m) => onChange(convert(value, m, classes))} />
          {value.kind === 'hand' && <HandEditor {...{ value, onChange, game, n, used, label, pickerOpen, onPickerOpen, pickAnchor, setPickAnchor, onEnter, classes }} />}
        </div>
        {value.kind === 'classes' && (
          <div className={s.classChips} role="group" aria-label={`${label} classes`}>
            {classes.map((c) => {
              const cur = value.classes.find((x) => x.key === c.slug);
              return (
                <Chip key={c.slug} selected={!!cur} count={cur && cur.weight !== 1 ? `@${cur.weight}` : undefined}
                  onClick={() => onChange({ ...value, classes: cur ? value.classes.filter((x) => x.key !== c.slug) : [...value.classes, { key: c.slug, weight: 1 }] })}>
                  {c.label}
                </Chip>
              );
            })}
            {value.classes.filter((x) => !classes.some((c) => c.slug === x.key)).map((x) => (
              <Chip key={x.key} selected onRemove={() => onChange({ ...value, classes: value.classes.filter((y) => y.key !== x.key) })}>{x.key} (not in {game})</Chip>
            ))}
          </div>
        )}
        {value.kind === 'range' && (
          <div className={s.row} style={{ alignItems: 'flex-start' }}>
            <span className={s.grow}>
              <TextField value={value.text} onChange={(t) => onChange({ ...value, text: t })} mono placeholder="#pat8,#pat9,#draw1_7@0.5 · 86- · 7543x · 10%" ariaLabel={`${label} range`}
                error={rangeError?.message} errorAt={rangeError?.at} onEnter={onEnter} />
            </span>
            <span ref={setHelpAnchor}>
              <button type="button" className={s.iconBtn} aria-label="Range syntax help" aria-expanded={helpOpen} onClick={() => setHelpOpen((o) => !o)}><Icon name="info" /></button>
            </span>
            <Popover anchor={helpAnchor} open={helpOpen} onClose={() => setHelpOpen(false)} placement="bottom">
              <div className={s.builder} style={{ maxWidth: 420 }}>
                <span className={s.micro}>Range syntax · examples</span>
                <table className={s.table}><tbody>
                  {dslExamples(game).map((e) => (
                    <tr key={e.text}><td className={s.mono}><button type="button" className={s.linkBtn} onClick={() => { onChange({ ...value, text: e.text }); setHelpOpen(false); }}>{e.text}</button></td><td style={{ textAlign: 'left', whiteSpace: 'normal' }}>{e.means}</td></tr>
                  ))}
                </tbody></table>
                <span className={s.faint} style={{ fontSize: 'var(--fs-xs)' }}>, union · & or : intersection · ! subtract · @w weight · (…) groups · $macro</span>
              </div>
            </Popover>
          </div>
        )}
        {value.kind === 'node' && <NodeEditor value={value} onChange={onChange} label={label} />}
        {value.kind !== 'hand' && <CountLine count={count} />}
        {dr >= 1 && (
          <div className={s.policyLine}>
            <PolicySelect
              game={game}
              kind={value.kind}
              value={value.kind === 'hand' && value.discards && value.policy?.kind === 'keep' ? value.policy : value.policy}
              keep={value.kind === 'hand' && value.discards ? value.cards.filter((c) => !value.discards?.includes(c)) : null}
              solver={value.kind === 'node' ? { sol: value.sol, tokens: value.tokens, seat: value.seat } : null}
              defaultText={defaultPolicyText}
              ariaLabel={`${label} draw policy`}
              onChange={(p) => onChange(value.kind === 'hand' && p?.kind !== 'keep' ? { ...value, discards: undefined, policy: p } : { ...value, policy: p })}
            />
            {resolvedPolicyText && <span className={s.policyResolved}>plays: {resolvedPolicyText}</span>}
          </div>
        )}
        {historyRounds > 0 && (
          <HistoryChips label={label} rounds={historyRounds} value={value.history ?? []} onChange={(h) => onChange({ ...value, history: h.length ? h : undefined })} />
        )}
      </div>
      <div className={s.playerSide}>
        {onRemove && (
          <Tooltip content={`Remove ${label}`}>
            <button type="button" className={s.iconBtn} aria-label={`Remove ${label}`} onClick={onRemove}><Icon name="close" /></button>
          </Tooltip>
        )}
      </div>
    </div>
  );
}

function CountLine({ count }: { count?: PlayerCount | null }) {
  if (!count) return null;
  let body: ReactNode;
  if (count.error) body = <span>{count.error}</span>;
  else if (count.unavailable) body = <span>{count.unavailable}</span>;
  else if (count.needsTable) body = <span>Loading the hand table (.bin needed for class ranges: 2.6 MB)…</span>;
  else if (count.pending && !Number.isFinite(count.combos)) body = <span>Counting…</span>;
  else body = (
    <>
      <span><b>{fmtPct(count.share, count.share < 0.01 ? 2 : 1)}</b> of dealt</span>
      <span>·</span>
      <span><b>{fmtCombos(count.combos)}</b> combos</span>
      <EstimateTag kind={count.exact ? 'exact' : 'approx'} detail={count.exact ? 'Exact count over the hand table' : '≈ share × 2,598,960 (no card removal)'} />
      {count.pending && <span className={s.faint}>updating…</span>}
    </>
  );
  return <div className={s.countLine} aria-live="polite">{body}</div>;
}

/** The `@data` worker calls behind the picker's "Random from class" (classSampler.ts). */
const SAMPLER_DEPS: ClassSamplerDeps = { ensureTable: (g, k) => ensureTable(g, k), sampleClassHands: (req) => call(req) };

function HandEditor({ value, onChange, game, n, used, label, pickerOpen, onPickerOpen, pickAnchor, setPickAnchor, onEnter, classes }: {
  value: Extract<PlayerSpec, { kind: 'hand' }>; onChange(p: PlayerSpec): void; game: GameSlug; n: number; used: string[]; label: string;
  pickerOpen: boolean; onPickerOpen?(o: boolean): void; pickAnchor: HTMLElement | null; setPickAnchor(e: HTMLElement | null): void; onEnter?(): void;
  classes: { slug: string; label: string }[];
}) {
  const sampler = useMemo(() => labClassSampler(game, classes, SAMPLER_DEPS), [game, classes]);
  const committed = handText(value);
  const [text, setText] = useState(committed);
  const [err, setErr] = useState<string | undefined>();
  // follow external changes (URL, picker, toggles) unless the user is mid-edit on an equivalent value
  const [lastCommitted, setLastCommitted] = useState(committed);
  if (lastCommitted !== committed) { setLastCommitted(committed); setText(committed); setErr(undefined); }
  const [openLocal, setOpenLocal] = useState(false);
  const open = onPickerOpen ? pickerOpen : openLocal;
  const setOpen = (o: boolean) => (onPickerOpen ? onPickerOpen(o) : setOpenLocal(o));

  const commit = (t: string) => {
    setText(t);
    const slash = t.indexOf('/');
    const keptTxt = slash >= 0 ? t.slice(0, slash) : t;
    const discTxt = slash >= 0 ? t.slice(slash + 1) : null;
    const kept = parseCards(keptTxt);
    const disc = discTxt == null ? null : parseCards(discTxt);
    if (!kept || (discTxt != null && !disc)) { setErr('Cards look like 7s5d4c3h2s (kept/discards: 7s5d4c3h/9s)'); return; }
    const all = [...kept, ...(disc ?? [])];
    const dup = all.find((c, i) => all.indexOf(c) !== i) ?? all.find((c) => used.includes(c));
    if (dup) { setErr(`${dup} is already used`); return; }
    if (all.length > n) { setErr(`A ${game === 'badugi' ? 'Badugi' : ''} hand has ${n} cards`); return; }
    if (disc != null && all.length !== n) { setErr(`Kept + discards must make ${n} cards`); return; }
    setErr(all.length < n && t.trim() ? `${n - all.length} more card${n - all.length === 1 ? '' : 's'}` : undefined);
    const next: PlayerSpec = disc != null
      ? { ...value, cards: all, discards: disc, policy: { kind: 'keep', keep: kept } }
      : { ...value, cards: all, discards: undefined, policy: value.policy?.kind === 'keep' ? null : value.policy };
    setLastCommitted(handText(next as Extract<PlayerSpec, { kind: 'hand' }>));
    onChange(next);
  };

  const toggle = (i: number) => {
    const card = value.cards[i];
    if (!card) return;
    const d = new Set(value.discards ?? []);
    if (d.has(card)) d.delete(card); else d.add(card);
    const discards = value.cards.filter((c) => d.has(c));
    if (discards.length === 0 && !value.discards) return;
    const kept = value.cards.filter((c) => !d.has(c));
    onChange({ ...value, discards: d.size || value.discards ? discards : undefined, policy: { kind: 'keep', keep: kept } });
  };
  const slots = Array.from({ length: Math.max(0, n - value.cards.length) });

  return (
    <div className={s.cardsLine}>
      <div className={s.cardsSlots}>
        {value.cards.length > 0 && (
          <Hand cards={value.cards} size="sm" discards={value.cards.map((c) => value.discards?.includes(c) ?? false)} onToggle={value.cards.length === n ? toggle : undefined} />
        )}
        {slots.map((_, i) => <span key={i} className={s.slot} aria-hidden />)}
      </div>
      <span style={{ width: 170 }}>
        <TextField value={text} onChange={commit} mono placeholder={n === 4 ? 'As2d3h4c' : '7s5d4c3h/9s'} ariaLabel={`${label} cards`} error={err} onEnter={onEnter} />
      </span>
      <span ref={setPickAnchor}>
        <Button size="sm" variant="ghost" icon="cards" kbd="H" onClick={() => setOpen(!open)}>Pick</Button>
      </span>
      {value.discards && value.discards.length > 0 && <span className={s.keptNote}>discarding {value.discards.join(' ')}</span>}
      {value.cards.length === n && !value.discards && <span className={s.keptNote}>click cards to mark discards</span>}
      <Popover anchor={pickAnchor} open={open} onClose={() => setOpen(false)} placement="bottom-start">
        <div style={{ padding: 'var(--sp-4)' }}>
          <CardPicker value={value.cards} max={n as 4 | 5} dead={used} game={game} showLiveLabel
            onChange={(cards) => onChange({ ...value, cards, discards: undefined, policy: value.policy?.kind === 'keep' ? null : value.policy })}
            onDone={() => setOpen(false)} classSampler={sampler} />
        </div>
      </Popover>
    </div>
  );
}

function NodeEditor({ value, onChange, label }: { value: Extract<PlayerSpec, { kind: 'node' }>; onChange(p: PlayerSpec): void; label: string }) {
  const committed = `${value.sol}:${value.tokens.join('-')}:${value.seat}`;
  const [text, setText] = useState(committed);
  const [err, setErr] = useState<string | undefined>();
  const [last, setLast] = useState(committed);
  if (last !== committed) { setLast(committed); setText(committed); }
  const sol = parseSolutionKey(value.sol);
  const commit = (t: string) => {
    setText(t);
    const parts = t.split(':');
    const fam = parts[0];
    const arity = fam === 'hu' || fam === 'mw' ? 5 : 4;
    const key = parts.slice(0, arity).join(':');
    const seat = Number(parts[arity + 1]);
    if (parts.length !== arity + 2 || !parseSolutionKey(key) || !Number.isInteger(seat)) { setErr('Write <solution key>:<line>:<seat>, e.g. hu:deuce:cash:100:full:r-c:1'); return; }
    setErr(undefined);
    setLast(t);
    onChange({ ...value, sol: key, tokens: parts[arity] ? parts[arity].split('-') : [], seat });
  };
  return (
    <div className={s.row} style={{ alignItems: 'flex-start' }}>
      <span className={s.grow}><TextField value={text} onChange={commit} mono ariaLabel={`${label} Study node`} error={err} /></span>
      <span className={s.keptNote} style={{ paddingTop: 6 }}>
        {sol ? `${solutionTitle(sol)} · ${value.tokens.join('-') || 'root'} · seat ${value.seat}` : ''}
        {' · '}reach-weighted range at this node
      </span>
    </div>
  );
}
