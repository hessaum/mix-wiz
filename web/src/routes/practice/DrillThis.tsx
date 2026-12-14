// [+ Drill this] (SPEC §2.9.1): adds the decision's spot to a target deck: the Mistakes deck or any user `spots` drill.
import type { DecisionRecord, Drill } from '@contracts';
import { useToast } from '@app';
import { mistakesSpots, saveDrill, setMistakesSpots } from '@data';
import { Button, Modal } from '@ds';
import { decisionWhere } from '@kit/practice';
import { useDrills } from './shared.ts';
import s from './practice.module.css';

type Spot = Extract<Drill['start'], { kind: 'spots' }>['spots'][number];
const same = (a: Spot, b: Spot) => a.solKey === b.solKey && a.tokens.join('-') === b.tokens.join('-') && (a.rowKey ?? '') === (b.rowKey ?? '');

export function DrillThis({ decision, hand, seed, onClose }: { decision: DecisionRecord; hand?: string; seed?: number; onClose(): void }) {
  const toast = useToast();
  const drills = useDrills().filter((d) => d.start.kind === 'spots' && !d.builtIn);
  const spot: Spot = { solKey: decision.solKey, tokens: decision.tokens, rowKey: decision.rowKey || undefined, hand, seed };
  const addTo = (target: 'mistakes' | Drill) => {
    if (target === 'mistakes') {
      const deck = mistakesSpots();
      if (!deck.some((x) => same(x, spot))) setMistakesSpots([...deck, spot]);
      toast.show({ kind: 'success', title: 'Added to the Mistakes deck' });
    } else if (target.start.kind === 'spots') {
      const spots = target.start.spots.some((x) => same(x, spot)) ? target.start.spots : [...target.start.spots, spot];
      saveDrill({ ...target, start: { kind: 'spots', spots } });
      toast.show({ kind: 'success', title: `Added to ${target.name}` });
    }
    onClose();
  };
  return (
    <Modal open title="Drill this spot" size="sm" onClose={onClose}>
      <p className={s.dim}>Add this decision ({decisionWhere(decision)}) to a deck:</p>
      {decision.offPath !== 'on' && (
        <p className={s.dim} data-test="drill-this-offpath">This decision is off-path (class {decision.offPath}): no hand reaches it in equilibrium, so a drill may never deal it. Study the line instead, or drill an earlier decision.</p>
      )}
      <div className={s.deckList}>
        <Button onClick={() => addTo('mistakes')}>Mistakes deck</Button>
        {drills.map((d) => <Button key={d.id} onClick={() => addTo(d)}>{d.name}</Button>)}
      </div>
      {drills.length === 0 && <p className={s.dim}>Create a drill with a spot list in the builder to collect spots in your own decks.</p>}
    </Modal>
  );
}
