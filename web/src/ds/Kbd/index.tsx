// Keyboard hint (SPEC §3.3 KbdProps). Hidden on `pointer: coarse` and when prefs.hotkeyHints is off (reset.css). Owner: WP0a.
import type { KbdProps } from '@contracts';
import s from './Kbd.module.css';

const PRETTY: Record<string, string> = {
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Shift: '⇧', Alt: 'Alt', Ctrl: 'Ctrl', Meta: '⌘', Mod: 'Ctrl/⌘',
  Enter: '↵', Escape: 'Esc', Esc: 'Esc', Backspace: '⌫', Space: 'Space', Slash: '/', ' ': 'Space',
};

export function prettyKey(k: string): string { return PRETTY[k] ?? (k.length === 1 ? k.toUpperCase() : k); }

export function Kbd({ keys }: KbdProps) {
  return (
    <span className={s.kbd} data-kbd-hint="">
      {keys.map((k, i) => <kbd key={i} className={s.key}>{prettyKey(k)}</kbd>)}
    </span>
  );
}
