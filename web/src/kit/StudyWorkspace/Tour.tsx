// Coach-mark tour of the Study page (SPEC §2.1, §8.4 WP2): four steps (line strip, class matrix, detail panel, `T`
// train), shown once (prefs.tourDone) on the entry from Home's "Start here" card, never under freeze or automation (the
// route decides). Each step points at a region by its data-test attribute (first match of a fallback list, so xs
// points at the class table, the detail peek and the ⋯ menu). Non-modal: no `data-overlay`, so every Study and global
// hotkey keeps working while it is shown; Esc closes it. Owner: WP2.
import { useEffect, useLayoutEffect, useState } from 'react';
import { Button, Kbd } from '@ds';
import type { Bp } from './model.ts';
import s from './StudyWorkspace.module.css';

const STEPS: { targets: string[]; title: string; body: string; keys?: string[] }[] = [
  { targets: ['line-strip'], title: 'Walk the hand', body: 'One column per decision. Click any action in any column to re-branch the line; Backspace goes back one action.', keys: ['Backspace'] },
  { targets: ['class-matrix', 'class-table'], title: 'Read the strategy by class', body: 'Each tile is a hand class with its action mix. Hover to preview, click to pin, press 1 again to cycle the views.', keys: ['1'] },
  { targets: ['detail-panel', 'detail-peek'], title: 'Look closer', body: 'The detail panel shows the pinned class: its EVs, example hands, filters, blockers and the node itself.', keys: ['H'] },
  { targets: ['study-train', 'study-more'], title: 'Train this spot', body: 'Turn the spot on screen into a drill and play it against the solution.', keys: ['T'] },
];

function findTarget(targets: string[]): HTMLElement | null {
  for (const t of targets) {
    const el = document.querySelector<HTMLElement>(`[data-test="${t}"]`);
    if (el && el.getClientRects().length) return el;
  }
  return null;
}

export function Tour({ onDone, bp }: { onDone(): void; bp: Bp }) {
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const step = STEPS[i];
  useLayoutEffect(() => {
    const measure = () => {
      const el = findTarget(step.targets);
      setRect(el ? el.getBoundingClientRect() : null);
    };
    const id = requestAnimationFrame(measure);
    window.addEventListener('resize', measure);
    return () => { cancelAnimationFrame(id); window.removeEventListener('resize', measure); };
  }, [step.targets, bp]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onDone(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onDone]);
  const top = rect ? Math.min(window.innerHeight - 200, rect.bottom + 10) : 120;
  const left = rect ? Math.max(12, Math.min(window.innerWidth - 332, rect.left)) : 12;
  return (
    <div className={s.tour} role="dialog" aria-modal="false" aria-label="Study tour" data-test="study-tour">
      {rect && <div className={s.tourRing} style={{ top: rect.top - 4, left: rect.left - 4, width: rect.width + 8, height: rect.height + 8 }} aria-hidden />}
      <div className={s.tourCard} style={{ top, left }}>
        <div className={s.tourStep}>{i + 1} / {STEPS.length}</div>
        <div className={s.tourTitle}>{step.title}</div>
        <p className={s.tourBody}>{step.body}</p>
        {step.keys && <div className={s.tourKeys}><Kbd keys={step.keys} /></div>}
        <div className={s.tourBtns}>
          <Button variant="ghost" size="sm" onClick={onDone}>Skip</Button>
          {i > 0 && <Button variant="secondary" size="sm" onClick={() => setI(i - 1)}>Back</Button>}
          <Button variant="primary" size="sm" onClick={() => (i + 1 < STEPS.length ? setI(i + 1) : onDone())}>{i + 1 < STEPS.length ? 'Next' : 'Done'}</Button>
        </div>
      </div>
    </div>
  );
}
