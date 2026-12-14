// `?` overlay (SPEC §2.11): generated from the hotkey registry (active bindings, grouped). Owner: WP0a.
import { useContext, useMemo, useSyncExternalStore } from 'react';
import type { HotkeyScope } from '@contracts';
import { Kbd } from '../ds/Kbd/index.tsx';
import { Modal } from '../ds/Modal/index.tsx';
import { HotkeysCtx } from './api/context.tsx';
import { displayKeys } from './hotkeys.ts';
import s from './ShortcutOverlay.module.css';

const SCOPE_LABEL: Record<HotkeyScope, string> = { global: 'Everywhere', study: 'Study', practice: 'Practice', review: 'Review', lab: 'Lab', reports: 'Reports', modal: 'Dialog' };

export function ShortcutOverlay({ open, onClose }: { open: boolean; onClose(): void }) {
  const mgr = useContext(HotkeysCtx);
  const version = useSyncExternalStore((cb) => mgr?.subscribeRegistry(cb) ?? (() => {}), () => mgr?.active().length ?? 0);
  const groups = useMemo(() => {
    void version;
    const seen = new Set<string>();
    const out = new Map<string, { id: string; label: string; keys: string; scope: HotkeyScope }[]>();
    for (const a of mgr?.active() ?? []) {
      if (a.scope === 'modal' || seen.has(a.binding.id)) continue;
      seen.add(a.binding.id);
      // a binding that does nothing in the current context (e.g. Tab 5 without a family tab) is not listed
      if (!(a.binding.enabled?.() ?? true)) continue;
      const scope = SCOPE_LABEL[a.scope];
      const key = a.binding.group.toLowerCase() === scope.toLowerCase() ? scope : `${scope} · ${a.binding.group}`;
      if (!out.has(key)) out.set(key, []);
      out.get(key)!.push({ id: a.binding.id, label: a.binding.label, keys: a.keys, scope: a.scope });
    }
    return [...out.entries()];
  }, [mgr, version, open]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Modal open={open} title="Keyboard shortcuts" size="lg" onClose={onClose}>
      <div className={s.grid} data-test="shortcut-overlay">
        {groups.map(([group, items]) => (
          <section key={group} className={s.group}>
            <h3 className={s.head}>{group}</h3>
            <dl className={s.list}>
              {items.map((it) => (
                <div key={it.id} className={s.row} data-binding={it.id}>
                  <dt className={s.label}>{it.label}</dt>
                  <dd className={s.keys}><Kbd keys={displayKeys(it.keys)} /></dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <p className={s.note}>
        Press <Kbd keys={['g']} /> then <Kbd keys={['s']} />, <Kbd keys={['p']} />, <Kbd keys={['r']} /> or <Kbd keys={['l']} /> to jump to Study, Practice, Review or Lab.
        Arrow keys stay inside grids and strips while they have focus. Bindings can be exported and imported in Settings › Keyboard.
      </p>
    </Modal>
  );
}
