import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeStudyHash, familySolution, isFirstRun, studyRoute } from './home.ts';

test('first run: empty memory, or only shell pages visited', () => {
  const m = { game: 'deuce' as const, lastByFamily: {}, lastArea: '', panels: {} };
  assert.equal(isFirstRun(m), true);
  assert.equal(isFirstRun({ ...m, lastArea: 'home' }), true);
  assert.equal(isFirstRun({ ...m, lastArea: 'practice' }), false);
  assert.equal(isFirstRun({ ...m, lastByFamily: { hu: '#/study/hu/deuce/cash-100' } }), false);
  assert.equal(isFirstRun({ ...m, lastLab: '#/lab/equity' }), false);
});

test('family entry solutions and study hash labels', () => {
  assert.deepEqual(familySolution('hu', 'deuce'), { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' });
  assert.equal(familySolution('hu', 'badugi').src, 'pre');
  assert.equal(familySolution('mw', 'a5').seats, 6);
  const d = describeStudyHash('#/study/hu/deuce/cash-100?src=full&n=r-c-d2');
  assert.equal(d.line, 'r-c-d2');
  assert.match(d.title, /2-7 · Cash 100bb/);
});

test('readable lines, lab runs and drill progress for the Continue cards', async () => {
  const { describeLine, describeLabHash, drillProgress } = await import('./home.ts');
  assert.equal(describeLine('hu', ['r', 'c', 'd2']), 'LP Open › BB Call › BB Draw 2');
  assert.equal(describeLine('hu', []), 'Root (first decision)');
  assert.equal(describeLine('hu', ['l', 'r', 'c', 'p', 'd1', 'x']), '… › LP Call › BB Pat › LP Draw 1 › BB Check');
  assert.equal(describeLine('hu', ['l', 'r', 'c'], 9), 'LP Limp › BB Raise › LP Call');
  assert.equal(describeLine('hu', ['r', 'r', 'c'], 9), 'LP Open › BB 3-bet › LP Call');
  assert.equal(describeLine('td', ['c', 'x', 'p'], 9), 'SB Complete › BB Check › BB Pat');
  assert.equal(describeLine('mw', ['@CO', 'r3', 'c'], 9), 'Folds to CO › CO Raise 3 › Call');
  assert.equal(describeStudyHash('#/study/hu/deuce/cash-100?src=full&n=r-c').lineText, 'LP Open › BB Call');
  const lab = describeLabHash('#/lab/equity?g=deuce&p1=c:pat8&p2=c:draw1_7&dr=1');
  assert.equal(lab.title, 'Pat 8 vs 1-card draw to 7');
  assert.match(lab.sub, /2-7 · Equity/);
  assert.equal(drillProgress([]), null);
  const sess = (hands: number, scoreSum: number, graded: number) => ({ hands, scoreSum, graded: { ev: graded, freq: 0 }, drill: { mode: { handsPerSession: 20 } } }) as unknown as Parameters<typeof drillProgress>[0][number];
  const pr = drillProgress([sess(12, 900, 10), sess(20, 1500, 20)]);
  assert.deepEqual(pr, { sessions: 2, hands: 32, lastScore: 90, lastHands: 12, planned: 20 });
});

test('studyRoute: Strategy tab on the line, optional pin, HU without src opens the full tree', () => {
  assert.deepEqual(studyRoute({ family: 'hu', game: 'deuce', fmt: 'cash', depth: 100 }, ['r', 'c', 'd2'], 'draw1_9'), {
    area: 'study', sol: { family: 'hu', game: 'deuce', fmt: 'cash', depth: 100, src: 'full' },
    q: { line: ['r', 'c', 'd2'], tab: 'strategy', view: 's', mode: null, scale: null, pinnedRow: 'draw1_9' },
  });
  const mw = studyRoute(familySolution('mw', 'deuce'), []);
  assert.deepEqual(mw, { area: 'study', sol: familySolution('mw', 'deuce'), q: { line: [], tab: 'strategy', view: 's', mode: null, scale: null } });
});
