// Lab result certificate (SPEC §2.8 RESULT header, §5.4): run state → labCertificate qualifier.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { EquityResult } from '../../contracts/lab.ts';
import { isPartialExact, labResultCertificate } from './resultCert.ts';

const res = (over: Partial<EquityResult>): EquityResult => ({ method: 'mc', samples: 20000, se: 0.0031, players: [], policyText: [], warnings: [], ...over });

test('MC: label carries samples and ±SE; a stopped run says how far it got', () => {
  assert.equal(labResultCertificate(res({}), {}).label, 'Monte Carlo · 20,000 samples · ±0.31%');
  const c = labResultCertificate(res({ samples: 3000 }), { cancelled: true, stoppedOf: 100000 });
  assert.equal(c.qualifier, 'stopped at 3,000 of 100,000');
  // while running, the stop budget is not a stop
  assert.equal(labResultCertificate(res({}), { running: true, cancelled: true, stoppedOf: 100000 }).qualifier, 'running');
});

test('Exact: complete vs partial (stopped or the engine time budget ran out)', () => {
  const done = res({ method: 'exact', samples: 1081, se: 0 });
  assert.equal(labResultCertificate(done, {}).label, 'Exact · 1,081 runouts');
  assert.equal(labResultCertificate(done, {}).qualifier, undefined);
  assert.equal(isPartialExact(done, true), true);
  const timed = res({ method: 'exact', samples: 900, se: 0, warnings: ['Time budget reached before the enumeration finished; the result is partial'] });
  assert.equal(labResultCertificate(timed, {}).qualifier, 'partial enumeration');
  assert.equal(isPartialExact(res({}), true), false);
});

test('Tier model is labelled as such', () => {
  const c = labResultCertificate(res({ method: 'tier-model', samples: 0, se: null }), {});
  assert.equal(c.label, 'Tier model');
  assert.equal(c.qualifier, 'no card removal');
});
