// Review › Review a hand › Paste hand (SPEC §2.10.3). Owner: WP6.
// A text area for one or many hands in the Mix Wiz text format ("Copy as text" in the replayer). A single hand pre-fills
// the Wizard (steps 1–4) for the user to confirm; several hands are analysed at once, every analysed hand is saved with
// `source: 'paste'`, and a summary shows hands, graded decisions, unsupported count, EV loss and the worst 3.
// Each hand gets a status line: Analyzed / Partially analyzed (reason) / Unsupported (reason).
import { useState } from 'react';
import type { HandRecord } from '@contracts';
import { Banner, Button } from '@ds';
import { displayLineToken, parseHandHistory, type ParsedHandText } from '@domain';
import { STATUS_TEXT, STATUS_TONE, statusLine } from './AnalysisView.tsx';
import { seatOf, solShort } from './format.ts';
import type { ReviewAnalysis, ReviewEngine } from './types.ts';
import { parsedToWizard, type WizardValue } from './wizardModel.ts';
import r from './review.module.css';
import s from './ReviewWizard.module.css';

export interface PasteHandProps {
  engine: ReviewEngine;
  /** One parsed hand: open the Wizard pre-filled. */
  /** `heroFlags`: per line token, marked "(hero)" in the text (unmarked hero-seat rows were played by the drill). */
  onPrefill(v: WizardValue, rawText: string, heroFlags?: boolean[]): void;
  onDone?(hands: HandRecord[]): void;
  onOpenHand?(id: string): void;
  /** Initial text (e.g. a hand handed over by Copy as text). */
  initial?: string;
}

interface Row { parsed: ParsedHandText; analysis: ReviewAnalysis | null; error?: string }

const PLACEHOLDER = `Mix Wiz hand h_… · 2026-12-04 12:00 UTC
Solution: hu:deuce:cash:100:full · …
Hero: LP · 9s 7d 5c 4h 2c · class pat9
--- Pre-draw ---
LP (hero): Open to 2.5
BB: Call
…`;

export function PasteHand({ engine, onPrefill, onDone, onOpenHand, initial = '' }: PasteHandProps) {
  const [text, setText] = useState(initial);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async () => {
    const parsed = parseHandHistory(text);
    if (parsed.length === 1 && parsed[0].ok) {
      const v = parsedToWizard(parsed[0]);
      if (v) { onPrefill(v, text, parsed[0].steps?.length === v.line.length ? parsed[0].steps.map((st) => st.isHero) : undefined); return; }
    }
    setBusy(true);
    const out: Row[] = [];
    const base = Date.now();
    for (let i = 0; i < parsed.length; i++) {
      const p = parsed[i];
      if (!p.ok) { out.push({ parsed: p, analysis: null }); continue; }
      const input = engine.fromParsed(p, `p_${base.toString(36)}_${i}`);
      if (!input) { out.push({ parsed: p, analysis: null, error: p.reason ?? 'Unsupported' }); continue; }
      try {
        out.push({ parsed: p, analysis: await engine.analyze(input) });
      } catch (e) {
        out.push({ parsed: p, analysis: null, error: `Unsupported: ${e instanceof Error ? e.message : String(e)}` });
      }
    }
    const saved = out.map((x) => x.analysis).filter((a): a is ReviewAnalysis => !!a && a.status !== 'unsupported').map((a) => a.hand);
    try {
      if (saved.length) await engine.save(saved);
      onDone?.(saved);
    } finally {
      setRows(out);
      setBusy(false);
    }
  };

  const analysed = rows?.map((x) => x.analysis).filter((a): a is ReviewAnalysis => !!a) ?? [];
  const unsupported = rows ? rows.filter((x) => !x.analysis || x.analysis.status === 'unsupported').length : 0;
  const graded = analysed.reduce((a, x) => a + x.graded, 0);
  const loss = analysed.reduce((a, x) => a + x.hand.decisions.reduce((b, d) => b + (d.grade && d.lossBb != null ? d.lossBb : 0), 0), 0);
  const worst = analysed.flatMap((a) => a.hand.decisions.filter((d) => d.grade && d.lossBb != null).map((d) => ({ h: a.hand, d })))
    .sort((a, b) => (b.d.lossBb ?? 0) - (a.d.lossBb ?? 0)).slice(0, 3);

  return (
    <div className={s.paste}>
      <p className={s.help}>
        Paste one or more hands in the Mix Wiz text format (Copy as text in a hand&rsquo;s replayer). One hand opens the Wizard pre-filled; several are analysed and saved at once.
      </p>
      <textarea className={s.textarea} value={text} onChange={(e) => setText(e.target.value)} placeholder={PLACEHOLDER} aria-label="Hand histories" spellCheck={false}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && text.trim()) { e.preventDefault(); void run(); } }} data-test="paste-text" />
      <div className={s.row}>
        <Button variant="primary" kbd="⌘Enter" loading={busy} disabled={!text.trim()} disabledReason="Paste a hand first" onClick={() => void run()}>Analyze</Button>
        {text && <Button variant="ghost" onClick={() => { setText(''); setRows(null); }}>Clear</Button>}
        <span className={r.dim}>Other site formats are not supported yet.</span>
      </div>

      {rows && (
        <>
          {rows.length > 1 && (
            <div className={s.summary} role="group" aria-label="Summary">
              <div className={s.tile}><div className={s.tileK}>Hands</div><div className={s.tileV}>{rows.length}</div></div>
              <div className={s.tile}><div className={s.tileK}>Graded decisions</div><div className={s.tileV}>{graded}</div></div>
              <div className={s.tile}><div className={s.tileK}>Unsupported</div><div className={s.tileV}>{unsupported}</div></div>
              <div className={s.tile}><div className={s.tileK}>EV loss</div><div className={s.tileV}>{loss < 0.005 ? '0.00' : loss.toFixed(2)}</div></div>
            </div>
          )}
          {worst.length > 0 && rows.length > 1 && (
            <div>
              <div className={s.tileK}>Worst 3</div>
              <ol className={s.worst3}>
                {worst.map(({ h, d }) => (
                  <li key={`${h.id}:${d.tokens.length}`}>
                    <Button size="sm" variant="ghost" onClick={() => onOpenHand?.(h.id)}>{solShort(h.sol)} {seatOf(h)}</Button>
                    {' '}<span className={r.mono}>{d.tokens.map(displayLineToken).join('-') || 'root'}</span> · {d.options.find((o) => o.key === d.chosen)?.label ?? d.chosen} · <span className={`${r.mono} ${r.neg}`}>−{(d.lossBb ?? 0).toFixed(2)} bb</span>
                  </li>
                ))}
              </ol>
            </div>
          )}
          {rows.length === 0 && <Banner kind="warn" title="No hands found in the text" />}
          <ul className={s.results} aria-label="Pasted hands">
            {rows.map((x, i) => {
              const status = x.analysis?.status ?? 'unsupported';
              const text = x.analysis ? statusLine(x.analysis) : (x.error ?? x.parsed.reason ?? 'Unsupported');
              return (
                <li key={i} className={s.resultRow} data-test="paste-result" data-status={status}>
                  <span className={r.badge} data-tone={STATUS_TONE[status]}>{STATUS_TEXT[status]}</span>
                  <span className={s.resultMain}>
                    <span>{x.parsed.hand?.sol ? `${solShort(x.parsed.hand.sol as HandRecord['sol'])} · ` : ''}Hand {i + 1}{x.parsed.firstLine ? <span className={r.faint}> · line {x.parsed.firstLine}</span> : null}</span>
                    <span className={r.dim}>{x.analysis ? `${text} · ${x.analysis.graded}/${x.analysis.heroSteps} graded` : text}</span>
                  </span>
                  {x.analysis && x.analysis.status !== 'unsupported' && onOpenHand && <Button size="sm" variant="ghost" onClick={() => onOpenHand(x.analysis!.hand.id)}>Open</Button>}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
