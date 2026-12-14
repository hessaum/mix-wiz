// certificates.ts (SPEC §5.1): exact labels, values and qualifiers per family.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { certificatesFor, fmtMbb, labCertificate, researchCertificate } from './certificates.ts';

const RANGES = new URL('../../public/ranges/', import.meta.url);
const raw = (f: string) => JSON.parse(readFileSync(new URL(f, RANGES), 'utf8'));
const byId = (cs: ReturnType<typeof certificatesFor>) => Object.fromEntries(cs.map((c) => [c.id, c]));

test('hu: displayed-strategy exploitability per source, opener EV, iterations, post-draw', () => {
  const full = byId(certificatesFor({ family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' }, raw('fullhand_deuce_cash_100bb.json')));
  assert.equal(full.exploitability.label, 'Exploitability (displayed strategy)');
  assert.equal(full.exploitability.value, '0.14 mbb');
  assert.equal(full.exploitability.qualifier, 'full tree · 200k it');
  assert.match(full.exploitability.tooltip, /raw solver average/);
  assert.equal(full['opener-ev'].value, '+0.374 bb');
  assert.equal(full.iterations.label, 'CFR+ iterations');
  const pre = byId(certificatesFor({ family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'pre' }, raw('cash_100bb.json')));
  assert.equal(pre.exploitability.value, '0.19 mbb');
  assert.equal(pre.exploitability.qualifier, 'preflop + draw · 60k it');
  assert.equal(pre['post-draw'].label, 'Post-draw betting: modeled');
  const shallow = byId(certificatesFor({ family: 'hu', game: 'deuce', fmt: 'mtt', depth: 20, src: 'pre' }, raw('mtt_20bb.json')));
  assert.equal(shallow['post-draw'].label, 'Post-draw betting: modeled', 'ADR-0020: post-draw betting at every HU depth');
  const legacy = byId(certificatesFor({ family: 'hu', game: 'deuce', fmt: 'mtt', depth: 20, src: 'pre' }, { ...raw('mtt_20bb.json'), post_draw_betting: false }));
  assert.equal(legacy['post-draw'].label, 'Post-draw betting: checked down');
});

test('mw: best-response (bad tone, max over seats), regret bound (not real-game ε), per-seat ε', () => {
  const c = byId(certificatesFor({ family: 'mw', game: 'deuce', fmt: 'cash', depth: 100, seats: 6 }, raw('sixmax_deuce_6max_cash_100bb.json')));
  assert.equal(c['mc-br'].label, 'Real-game exploitability (best-response)');
  assert.equal(c['mc-br'].value, '6.32 bb');
  // ADR-0021: SB complete + blind-vs-blind post-draw (V1f) — the sampled BR is clairvoyant there, not a certificate
  assert.equal(c['mc-br'].tone, 'neutral');
  assert.equal(c['mc-br'].qualifier, 'max over seats · not a certificate (clairvoyant through post-draw)');
  const leaf = byId(certificatesFor({ family: 'mw', game: 'deuce', fmt: 'mtt', depth: 20, seats: 6 }, raw('sixmax_deuce_6max_mtt_20bb.json')));
  assert.equal(leaf['mc-br'].qualifier, 'max over seats');
  assert.equal(c['nash-gap'].label, 'Abstraction regret bound');
  assert.equal(c['nash-gap'].value, '943 mbb');
  assert.equal(c['nash-gap'].qualifier, 'not real-game ε');
  assert.equal(c['eps-SB'].value, '6.32 bb');
  assert.equal(c['max-in'].label, '≤3 players to the draw');
});

test('rc and td wording', () => {
  const rc = byId(certificatesFor({ family: 'rc', game: 'deuce', fmt: 'cash', depth: 100 }, raw('humc_deuce_cash_100bb.json')));
  assert.equal(rc.convergence.label, 'Convergence bound (avg regret, abstraction)');
  assert.equal(rc.convergence.value, '714 mbb');
  assert.equal(rc.convergence.qualifier, '— not a real-game exploitability');
  const td = byId(certificatesFor({ family: 'td', game: 'deuce', fmt: 'cash', depth: 100 }, raw('td_deuce_cash_100bb.json')));
  assert.equal(td.exploitability.label, 'Nash gap (exploitability)');
  assert.equal(td.exploitability.qualifier, 'display purified client-side');
  assert.equal(td['sb-ev'].label, 'SB EV');
  assert.equal(td.cap.label, 'Cap 3 raises');
  assert.equal(td['draw-model'].label, 'Draw model: 1 draw (later draws pat)');
  assert.equal(researchCertificate(40000).label, '40,000 samples per cell');
  assert.equal(labCertificate({ method: 'mc', samples: 20000, se: 0.0031 }).label, 'Monte Carlo · 20,000 samples · ±0.31%');
  assert.equal(labCertificate({ method: 'exact', samples: 1081, se: null }).label, 'Exact · 1,081 runouts');
});

test('lab certificate run states: running, stopped, partial exact, no SE, tier model', () => {
  const mc = { method: 'mc' as const, samples: 20000, se: 0.0031 };
  assert.equal(labCertificate(mc).qualifier, undefined);
  assert.equal(labCertificate(mc, { running: true }).qualifier, 'running');
  const stopped = labCertificate({ ...mc, samples: 4000 }, { stoppedOf: 100000 });
  assert.equal(stopped.qualifier, 'stopped at 4,000 of 100,000');
  assert.equal(stopped.tone, 'warn');
  assert.equal(labCertificate({ method: 'mc', samples: 1, se: null }).label, 'Monte Carlo · 1 sample');
  assert.match(labCertificate({ method: 'mc', samples: 1, se: null }).qualifier ?? '', /no ±/);
  const part = labCertificate({ method: 'exact', samples: 500, se: 0 }, { partial: true });
  assert.equal(part.qualifier, 'partial enumeration');
  assert.equal(part.tone, 'warn');
  assert.match(part.tooltip, /not exact/);
  assert.equal(labCertificate({ method: 'exact', samples: 1, se: 0 }).label, 'Exact · 1 runout');
  const tier = labCertificate({ method: 'tier-model', samples: 0, se: null });
  assert.equal(tier.label, 'Tier model');
  assert.equal(tier.qualifier, 'no card removal');
  assert.match(researchCertificate(40000).tooltip, /not specific to this spot or depth/);
});

test('fmtMbb: a tiny positive exploitability never reads as exactly zero', () => {
  assert.equal(fmtMbb(0.002), '<0.01 mbb');
  assert.equal(fmtMbb(0), '0.00 mbb');
  assert.equal(fmtMbb(0.39), '0.39 mbb');
  assert.equal(fmtMbb(1139), '1,139 mbb');
});
