// Library "what the files model": notes derived from the catalog caps (contracts A–C), never a depth rule.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHuEntries, buildMwEntries, catalogFrom, setCapsIndex } from '../../data/catalog.ts';
import { modelScopeOf } from './modelScope.ts';

test('model scope: data-derived HU / multiway / Triple Draw notes', () => {
  const manifests = { deuce: { abstraction_version: 2, iterations: 1, cash_depths: [20, 100], mtt_depths: [] } };
  setCapsIndex({
    'cash_20bb.json': 'lpj@2/6.5/14/3,4.5/10', 'cash_100bb.json': 'lp', 'sixmax_deuce_3max_cash_100bb.json': 'lb@BTN=2,2.3;SB=2,2.3',
    'sixmax_deuce_6max_cash_100bb.json': '@UTG2=2,2.3', 'sixmax_deuce_6max_mtt_20bb.json': '@UTG2=2.5,3',
  });
  try {
    const hu = buildHuEntries(manifests, []);
    const mw = buildMwEntries(['deuce_3max_cash_100bb', 'deuce_6max_cash_100bb', 'deuce_6max_mtt_20bb']);
    // Library "what the files model": data-derived notes
    const cat = catalogFrom({ hu, mw, rc: [] });
    const m = modelScopeOf(cat, ['deuce']);
    const note = (id: string) => m.notes.find((n) => n.id === id)?.text ?? '';
    assert.match(note('hu-limp'), /every depth/);
    assert.match(note('hu-sizes'), /1 of 2 files carry per-depth sizes/);
    assert.match(note('mw-limp'), /only the small blind may complete/);
    // SB-complete counts are read from the files per format (never a fixed "N of 90")
    assert.match(note('mw-limp'), /and only in cash \(1 of 2 cash multiway files offer it\)/);
    assert.match(note('mw-post'), /in 1 of 3 files \(those with the small-blind complete\) every blind-vs-blind pot, limped or raised/);
    assert.match(note('mw-post'), /every other multiway pot ends at the all-in draw-equity leaf/);
    assert.match(note('mw-post'), /clairvoyant/);
    assert.match(note('mw-post'), /not a certificate/);
    assert.doesNotMatch(note('mw-post'), /indicative|3\+ players/);
    assert.match(note('mw-sizes'), /all 3 files use two in-band open sizes per seat/);
    assert.doesNotMatch(note('mw-sizes'), /the others/, 'no "others" clause when every file is sized');
    assert.match(note('td-complete'), /Complete/);
    assert.ok(!m.notes.some((n) => /GTO Wizard|Odds Oracle/i.test(n.text)));
    assert.deepEqual(m.caps.find((r) => r.family === 'hu')!.limp, [20, 100]);
    // multiway rows pool seat counts: 100bb cash limps at 3-max only
    const mwCash = m.caps.find((r) => r.family === 'mw' && r.fmt === 'cash')!;
    assert.deepEqual(mwCash.limp, [100]);
    assert.deepEqual(mwCash.limpPartial, [100]);
  } finally {
    setCapsIndex(null);
  }
});

test('model scope: legacy data (no index) says limp / post-draw follow the files and the fixed lattice', () => {
  setCapsIndex(null);
  const hu = buildHuEntries({ deuce: { abstraction_version: 2, iterations: 1, cash_depths: [20, 100], mtt_depths: [] } }, []);
  const m = modelScopeOf(catalogFrom({ hu }), ['deuce']);
  const note = (id: string) => m.notes.find((n) => n.id === id)?.text ?? '';
  assert.match(note('hu-limp'), /only where a file says so/);
  assert.match(note('hu-sizes'), /fixed size lattice/);
  assert.deepEqual(m.caps[0].postDraw, [100]);
});

test('model scope: one HU spot without the limp is named; short multiway files disclose the added 2.2', () => {
  setCapsIndex({
    'cash_100bb.json': 'lp@3/10.2/22.8/3.5,6/10,17.5', 'archie_mtt_10bb.json': 'pj@3.5/11.9/26.6/5,10/14.5', 'archie_cash_100bb.json': 'lp@2.2/7.5/16.8/3.5,6/10,17.5',
    'mtt_10bb.json': 'lpj@2/6.8/15.2/5,10/14.5',
    'sixmax_deuce_6max_mtt_20bb.json': 'j@UTG2=2,2.2;HJ=2,2.2', 'sixmax_deuce_6max_cash_100bb.json': 'lb@UTG2=2.5,3',
  });
  try {
    const hu = buildHuEntries({
      deuce: { abstraction_version: 2, iterations: 1, cash_depths: [100], mtt_depths: [10] },
      archie: { abstraction_version: 2, iterations: 1, cash_depths: [100], mtt_depths: [10] },
    }, []);
    const mw = buildMwEntries(['deuce_6max_mtt_20bb', 'deuce_6max_cash_100bb']);
    const m = modelScopeOf(catalogFrom({ hu, mw, rc: [] }), ['deuce', 'archie']);
    const note = (id: string) => m.notes.find((n) => n.id === id)?.text ?? '';
    assert.match(note('hu-limp'), /every file offers the open-limp except Archie 66 MTT 10bb/);
    assert.match(note('hu-limp'), /artifact of the iso sizes, ADR-0020/);
    assert.doesNotMatch(note('hu-limp'), /check the hand down/);
    assert.match(note('mw-sizes'), /the 2\.2 size that file also offers is an added candidate outside that band/);
  } finally {
    setCapsIndex(null);
  }
});
