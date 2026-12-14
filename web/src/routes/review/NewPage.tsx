// Review › Review a hand (`#/review/new`, tabs `tab=paste|wizard`, SPEC §2.10.3). Owner: WP6.
import { useState } from 'react';
import { useRouter, useToast } from '@app';
import { Tabs } from '@ds';
import { PasteHand, ReviewWizard, wizardFromParams, wizardToParams, type WizardValue } from '@kit/review';
import { useReviewEngine } from './data.ts';
import s from './review.module.css';

export function NewPage() {
  const { route, navigate } = useRouter();
  const toast = useToast();
  const reviewEngine = useReviewEngine();
  const params = route.area === 'review' ? route.params : {};
  const tab = params.tab === 'wizard' ? 'wizard' : 'paste';
  const value = wizardFromParams(params);
  // One saved hand per distinct input: re-running Analyze on an unchanged hand overwrites its record; any change of
  // solution, seat, cards, line or draws (or a new paste) starts a new hand id, so earlier analyses stay in history.
  const inputKey = JSON.stringify(wizardToParams(value));
  const [base] = useState(() => Date.now().toString(36));
  const [ids, setIds] = useState<{ key: string; n: number; prefix: 'm' | 'p' }>({ key: inputKey, n: 0, prefix: 'm' });
  if (ids.key !== inputKey) setIds({ key: inputKey, n: ids.n + 1, prefix: value.src === 'paste' ? ids.prefix : 'm' });
  const handId = `${ids.prefix}_${base}_${ids.n}`;
  const [rawText, setRawText] = useState<string | undefined>(undefined);
  const [heroFlags, setHeroFlags] = useState<{ line: string; flags: boolean[] } | undefined>(undefined);

  const setWizard = (v: WizardValue, replace = true) => navigate({ area: 'review', page: 'new', params: wizardToParams(v) }, { replace });
  const openHand = (id: string) => navigate({ area: 'review', page: 'hand', handId: id, params: {} });

  return (
    <div className={s.newPage}>
      <Tabs variant="pill" value={tab} onChange={(t) => navigate({ area: 'review', page: 'new', params: t === 'wizard' ? wizardToParams(value) : { tab: 'paste' } }, { replace: true })}
        tabs={[{ value: 'paste', label: 'Paste hand' }, { value: 'wizard', label: 'Wizard' }]} />
      {tab === 'paste' ? (
        <PasteHand engine={reviewEngine} onOpenHand={openHand}
          onPrefill={(v, text, flags) => { setRawText(text); setHeroFlags(flags ? { line: v.line.join('-'), flags } : undefined); setIds((x) => ({ key: '', n: x.n + 1, prefix: 'p' })); setWizard(v, false); }}
          onDone={(hs) => { if (hs.length) toast.show({ kind: 'success', title: `Saved ${hs.length} hand${hs.length === 1 ? '' : 's'} to Review › Hands`, action: { label: 'Open', run: () => navigate({ area: 'review', page: 'hands', params: { f: 'source:paste' } }) } }); }} />
      ) : (
        <ReviewWizard value={value} onChange={(v) => setWizard(v)} engine={reviewEngine} handId={handId} rawText={value.src === 'paste' ? rawText : undefined} heroFlags={value.src === 'paste' ? heroFlags : undefined}
          onOpenHand={openHand} />
      )}
    </div>
  );
}
