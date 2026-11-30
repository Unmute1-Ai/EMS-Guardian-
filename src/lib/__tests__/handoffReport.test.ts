// Unit tests for the advisory-labeled handoff report export. Run with `npm test`
// (tsx + node's built-in test runner — no new dependencies).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  serializeHandoffReport,
  buildHandoffReportFilename,
} from '../handoffReport';
import { ADVISORY_LABEL } from '../advisoryLabel';

const REPORT = '# SBAR HANDOFF\n\n**S:** 45M, chest pain, O2 94% RA.';
const META = { agency: 'EMS', generatedAt: new Date('2026-11-30T12:34:56Z') };

test('serializeHandoffReport opens with the advisory label verbatim', () => {
  const out = serializeHandoffReport(REPORT, META);
  assert.ok(out.startsWith(ADVISORY_LABEL), 'first line must be the advisory label');
  assert.ok(out.includes(ADVISORY_LABEL));
});

test('serializeHandoffReport includes agency and ISO timestamp', () => {
  const out = serializeHandoffReport(REPORT, META);
  assert.ok(out.includes('AGENCY: EMS'));
  assert.ok(out.includes('2026-11-30T12:34:56.000Z'));
});

test('serializeHandoffReport preserves the report body', () => {
  const out = serializeHandoffReport(REPORT, META);
  assert.ok(out.includes(REPORT));
});

test('serializeHandoffReport trims surrounding whitespace from the report', () => {
  const out = serializeHandoffReport(`  ${REPORT}  \n`, META);
  assert.ok(out.includes(REPORT + '\n'));
  assert.ok(!out.includes('  \n\n---'), 'should not keep trailing blank padding');
});

test('buildHandoffReportFilename matches prefix-date-time.md', () => {
  assert.equal(buildHandoffReportFilename(META.generatedAt), 'handoff-report-20261130-123456.md');
});
