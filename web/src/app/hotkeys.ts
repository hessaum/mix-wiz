// Hotkey manager (SPEC §2.11, D13): ONE window `keydown` listener; scopes; roving-tabindex arrow consumption via
// `[data-roving]`; the `g` chord (1 s window, single letters suspended); presets default / legacy; JSON overrides in
// localStorage['mixwiz.hotkeys.v1'] (by binding id; conflicts rejected). Bindings match on `e.code`.
// Owner: WP0a. Other packages register through `useHotkeys` from `@app`.
import type { HotkeyBinding, HotkeyDeclaration, HotkeyListing, HotkeyScope } from '@contracts';
import { PRACTICE_HOTKEYS } from '../contracts/app.ts';

export const HOTKEYS_KEY = 'mixwiz.hotkeys.v1';

/**
 * Legacy trainer preset (Settings › Practice, §2.9.8): binding id → keys. `A` bet/raise (smallest size), `S`
 * check/call, `D` fold; Study-this-spot moves to `G`; All-in (default `A`) moves to `Shift+A` so the practice scope
 * has no collision. Digits keep their meaning. Ids are the published `PRACTICE_HOTKEYS` (contracts/app.ts).
 */
export const LEGACY_PRESET: Readonly<Record<string, string>> = {
  [PRACTICE_HOTKEYS.raise.id]: 'A',
  [PRACTICE_HOTKEYS.call.id]: 'S',
  [PRACTICE_HOTKEYS.fold.id]: 'D',
  [PRACTICE_HOTKEYS.study.id]: 'G',
  [PRACTICE_HOTKEYS.allin.id]: 'Shift+A',
};

// ───────────── key grammar ─────────────
export interface Stroke { code: string; shift: boolean; alt: boolean; ctrl: boolean; meta: boolean; mod: boolean }

const NAMED: Record<string, string> = {
  '/': 'Slash', '?': 'Shift+Slash', '[': 'BracketLeft', ']': 'BracketRight', ',': 'Comma', '.': 'Period', ';': 'Semicolon',
  "'": 'Quote', '`': 'Backquote', '-': 'Minus', '=': 'Equal', '\\': 'Backslash',
  Esc: 'Escape', Escape: 'Escape', Space: 'Space', Enter: 'Enter', Return: 'Enter', Tab: 'Tab', Backspace: 'Backspace', Delete: 'Delete',
  Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Up: 'ArrowUp', Down: 'ArrowDown', Left: 'ArrowLeft', Right: 'ArrowRight',
  ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown', ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight', Slash: 'Slash',
};

function keyToCode(key: string): { code: string; shift: boolean } | null {
  if (/^[a-z]$/i.test(key)) return { code: `Key${key.toUpperCase()}`, shift: false };
  if (/^[0-9]$/.test(key)) return { code: `Digit${key}`, shift: false };
  if (/^(Key[A-Z]|Digit[0-9]|F\d{1,2}|Numpad\w+)$/.test(key)) return { code: key, shift: false };
  const n = NAMED[key];
  if (!n) return null;
  if (n.startsWith('Shift+')) return { code: n.slice(6), shift: true };
  return { code: n, shift: false };
}

/** Parses one stroke: `Shift+ArrowUp`, `Alt+G`, `Mod+K`, `?`, `S`. `+` as a key is written `Plus`. */
export function parseStroke(s: string): Stroke | null {
  const parts = s.split('+').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  const key = parts[parts.length - 1] === 'Plus' ? '=' : parts[parts.length - 1];
  const st: Stroke = { code: '', shift: false, alt: false, ctrl: false, meta: false, mod: false };
  for (const m of parts.slice(0, -1)) {
    const l = m.toLowerCase();
    if (l === 'shift') st.shift = true;
    else if (l === 'alt' || l === 'option') st.alt = true;
    else if (l === 'ctrl' || l === 'control') st.ctrl = true;
    else if (l === 'meta' || l === 'cmd') st.meta = true;
    else if (l === 'mod') st.mod = true;
    else return null;
  }
  const k = keyToCode(key);
  if (!k) return null;
  st.code = k.code;
  if (k.shift) st.shift = true;
  return st;
}

/** `'g s'` → two strokes (chord); `'Shift+ArrowUp'` → one. */
export function parseKeys(keys: string): Stroke[] | null {
  const strokes = keys.trim().split(/\s+/).map(parseStroke);
  return strokes.every((x): x is Stroke => x != null) && strokes.length > 0 ? strokes : null;
}

export interface KeyLike { code: string; shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean }

export function strokeMatches(st: Stroke, e: KeyLike): boolean {
  if (st.code !== e.code || st.shift !== e.shiftKey || st.alt !== e.altKey) return false;
  if (st.mod) return (e.ctrlKey || e.metaKey) && !(st.ctrl && !e.ctrlKey);
  return st.ctrl === e.ctrlKey && st.meta === e.metaKey;
}

export function strokeKey(st: Stroke): string {
  return `${st.mod ? 'Mod+' : ''}${st.ctrl ? 'Ctrl+' : ''}${st.meta ? 'Meta+' : ''}${st.alt ? 'Alt+' : ''}${st.shift ? 'Shift+' : ''}${st.code}`;
}

/** Display parts for Kbd: `'Shift+ArrowUp'` → ['Shift', 'ArrowUp']; `'g s'` → ['g', 's']. */
export function displayKeys(keys: string): string[] {
  return keys.trim().split(/\s+/).flatMap((s) => (s === '?' || s === '+' ? [s] : s.split('+')));
}

const ARROWS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

// ───────────── registry ─────────────
interface Entry { token: number; scope: HotkeyScope; get(): HotkeyBinding[] }

const SCOPE_RANK: Record<HotkeyScope, number> = { modal: 0, study: 1, practice: 1, review: 1, lab: 1, reports: 1, global: 2 };

export interface HotkeyEnv {
  /** True when an overlay (modal dialog, popover menu) is open. */
  overlayOpen(): boolean;
  /** True when the focus is inside a roving-tabindex widget (`[data-roving]`). */
  inRoving(): boolean;
  /** True when the event target is an INPUT / SELECT / TEXTAREA / contenteditable. */
  isTyping(target: EventTarget | null): boolean;
}

export class HotkeyManager {
  private entries: Entry[] = [];
  private next = 1;
  private known = new Map<string, HotkeyListing>();
  private declarations = new Map<string, HotkeyListing>();
  private chordUntil = 0;
  private chordTimer: ReturnType<typeof setTimeout> | undefined;
  private chordSubs = new Set<() => void>();
  private regSubs = new Set<() => void>();
  overrides: Record<string, string> = {};
  preset: 'default' | 'legacy' = 'default';

  /** Switches the preset (Settings › Practice) and notifies registry listeners (the `?` overlay). */
  setPreset(p: 'default' | 'legacy'): void {
    if (p === this.preset) return;
    this.preset = p;
    this.regSubs.forEach((cb) => cb());
  }
  private env: HotkeyEnv;

  constructor(env: HotkeyEnv) { this.env = env; }

  register(scope: HotkeyScope, get: () => HotkeyBinding[]): () => void {
    const e: Entry = { token: this.next++, scope, get };
    this.entries.push(e);
    for (const b of get()) this.remember(scope, b);
    this.regSubs.forEach((cb) => cb());
    return () => {
      this.entries = this.entries.filter((x) => x !== e);
      this.regSubs.forEach((cb) => cb());
    };
  }

  private remember(scope: HotkeyScope, b: HotkeyBinding): void {
    this.known.set(b.id, { id: b.id, scope, keys: this.effectiveKeys(b), defaultKeys: b.keys, label: b.label, group: b.group });
  }

  /** Keys after the preset and the JSON overrides. */
  effectiveKeys(b: Pick<HotkeyBinding, 'id' | 'keys'>): string {
    return this.overrides[b.id] ?? (this.preset === 'legacy' ? LEGACY_PRESET[b.id] : undefined) ?? b.keys;
  }

  /** Active bindings (registered now), highest-priority scope first. */
  active(): { scope: HotkeyScope; binding: HotkeyBinding; keys: string }[] {
    const sorted = [...this.entries].sort((a, b) => SCOPE_RANK[a.scope] - SCOPE_RANK[b.scope] || b.token - a.token);
    return sorted.flatMap((e) => e.get().map((binding) => ({ scope: e.scope, binding, keys: this.effectiveKeys(binding) })));
  }

  /** Every binding seen in this session (for Settings › Keyboard), with effective keys. */
  list(): HotkeyListing[] {
    for (const e of this.entries) for (const b of e.get()) this.remember(e.scope, b);
    return [...this.known.values()].map((l) => ({ ...l, keys: this.effectiveKeys({ id: l.id, keys: l.defaultKeys }) }));
  }

  /** Declares bindings without handlers (listed by `declared()`; never run). Notifies only when something changed. */
  declare(scope: HotkeyScope, bindings: HotkeyDeclaration[]): void {
    let changed = false;
    for (const b of bindings) {
      const prev = this.declarations.get(b.id);
      if (prev && prev.scope === scope && prev.defaultKeys === b.keys && prev.label === b.label && prev.group === b.group) continue;
      this.declarations.set(b.id, { id: b.id, scope, keys: b.keys, defaultKeys: b.keys, label: b.label, group: b.group });
      changed = true;
    }
    if (changed) this.regSubs.forEach((cb) => cb());
  }

  /**
   * Every binding any scope has registered (this session) or declared, with effective keys (overrides, then the
   * preset). A registered binding's metadata wins over a declaration of the same id.
   */
  declared(): HotkeyListing[] {
    const seen = this.list();
    const ids = new Set(seen.map((l) => l.id));
    const rest = [...this.declarations.values()].filter((l) => !ids.has(l.id))
      .map((l) => ({ ...l, keys: this.effectiveKeys({ id: l.id, keys: l.defaultKeys }) }));
    return [...seen, ...rest];
  }

  exportJson(): string { return JSON.stringify(this.overrides, null, 2); }

  /** Validates and applies overrides (by binding id). Rejects unknown key syntax and conflicts within a scope. */
  importJson(json: string): { ok: true; count: number } | { ok: false; reason: string } {
    let data: unknown;
    try { data = JSON.parse(json); } catch { return { ok: false, reason: 'Not valid JSON' }; }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, reason: 'Expected an object of binding id → keys' };
    const next: Record<string, string> = {};
    for (const [id, keys] of Object.entries(data as Record<string, unknown>)) {
      if (typeof keys !== 'string' || !parseKeys(keys)) return { ok: false, reason: `Invalid keys for "${id}"` };
      next[id] = keys;
    }
    const conflict = this.findConflict(next);
    if (conflict) return { ok: false, reason: conflict };
    this.overrides = next;
    this.regSubs.forEach((cb) => cb());
    return { ok: true, count: Object.keys(next).length };
  }

  /**
   * Two bindings that would share keys in one scope (or with a global one). Default keys that already coincide are
   * by design (bindings of different pages of one scope, e.g. Escape on Review › Hands and › Leaks, both declared at
   * start), so a pair conflicts only when the overrides or the preset moved at least one of them onto those keys.
   */
  private findConflict(over: Record<string, string>): string | null {
    const seen = new Map<string, { id: string; moved: boolean }[]>();
    const sig = (keys: string) => parseKeys(keys)?.map(strokeKey).join(' ') ?? null;
    for (const l of this.declared()) {
      const keys = over[l.id] ?? (this.preset === 'legacy' ? LEGACY_PRESET[l.id] : undefined) ?? l.defaultKeys;
      const k = sig(keys);
      if (!k) continue;
      const moved = k !== sig(l.defaultKeys);
      const scopes = l.scope === 'global' ? ['global', 'study', 'practice', 'review', 'lab', 'reports'] : [l.scope, 'global'];
      for (const sc of scopes) {
        const other = (seen.get(`${sc}|${k}`) ?? []).find((o) => o.id !== l.id && (moved || o.moved));
        if (other) return `"${l.id}" and "${other.id}" would both use ${keys}`;
      }
      const slot = `${l.scope}|${k}`;
      seen.set(slot, [...(seen.get(slot) ?? []), { id: l.id, moved }]);
    }
    return null;
  }

  chordActive(): boolean { return Date.now() < this.chordUntil; }
  subscribeChord(cb: () => void): () => void { this.chordSubs.add(cb); return () => { this.chordSubs.delete(cb); }; }
  subscribeRegistry(cb: () => void): () => void { this.regSubs.add(cb); return () => { this.regSubs.delete(cb); }; }

  private setChord(on: boolean): void {
    clearTimeout(this.chordTimer);
    this.chordUntil = on ? Date.now() + 1000 : 0;
    if (on) this.chordTimer = setTimeout(() => this.setChord(false), 1000);
    this.chordSubs.forEach((cb) => cb());
  }

  /** The window keydown handler. Returns the id of the binding that ran, or null. */
  handle(e: KeyboardEvent): string | null {
    if (e.defaultPrevented) return null;
    const typing = this.env.isTyping(e.target);
    const isEsc = e.code === 'Escape';
    const isModK = e.code === 'KeyK' && (e.ctrlKey || e.metaKey);
    if (typing && !isEsc && !isModK) return null;
    if (['ShiftLeft', 'ShiftRight', 'AltLeft', 'AltRight', 'ControlLeft', 'ControlRight', 'MetaLeft', 'MetaRight'].includes(e.code)) return null;

    let candidates = this.active();
    if (this.env.overlayOpen()) candidates = candidates.filter((c) => c.scope === 'modal');
    if (typing) candidates = candidates.filter((c) => { const s = parseKeys(c.keys); return s?.length === 1 && (s[0].code === 'Escape' || s[0].code === 'KeyK'); });
    const roving = ARROWS.has(e.code) && this.env.inRoving();

    const run = (c: { binding: HotkeyBinding }): string => {
      e.preventDefault();
      c.binding.run(e);
      return c.binding.id;
    };

    if (this.chordActive()) {
      this.setChord(false);
      for (const c of candidates) {
        const s = parseKeys(c.keys);
        if (s && s.length === 2 && strokeMatches(s[1], e) && (c.binding.enabled?.() ?? true)) return run(c);
      }
      return null; // any other key cancels the chord
    }

    // chord prefix: a plain stroke that starts a two-stroke binding
    const starts = candidates.some((c) => { const s = parseKeys(c.keys); return s?.length === 2 && strokeMatches(s[0], e); });
    if (starts && !typing) {
      e.preventDefault();
      this.setChord(true);
      return null;
    }

    for (const c of candidates) {
      const s = parseKeys(c.keys);
      if (!s || s.length !== 1 || !strokeMatches(s[0], e)) continue;
      if (roving && !s[0].shift && !s[0].alt) continue;
      if (roving && s[0].shift) continue; // Shift+arrows are global too; they stay inside the widget
      if (!(c.binding.enabled?.() ?? true)) continue;
      return run(c);
    }
    if (e.code === 'Space' && !typing && !(e.target instanceof HTMLButtonElement)) {
      // Space never scrolls the page (§2.11)
      const t = e.target as HTMLElement | null;
      if (!t?.closest?.('[role="button"], a, summary')) e.preventDefault();
    }
    return null;
  }
}

/** Default browser env. */
export const domHotkeyEnv: HotkeyEnv = {
  overlayOpen: () => typeof document !== 'undefined' && document.querySelector('[aria-modal="true"], [data-overlay]') != null,
  inRoving: () => typeof document !== 'undefined' && !!(document.activeElement as HTMLElement | null)?.closest?.('[data-roving]'),
  isTyping: (t) => {
    const el = t as HTMLElement | null;
    if (!el || typeof el.tagName !== 'string') return false;
    return el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' || el.isContentEditable;
  },
};
